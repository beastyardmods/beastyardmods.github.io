import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { env, viewer } from "./auth";
import { one, pool, tx } from "./db";
import { Problem } from "./errors";
import { rate } from "./http";

export const pagesKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const pagesRequest = z.object({
  state: pagesKey,
  challenge: pagesKey,
  mode: z.enum(["login", "password"]),
});
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const randomKey = () => randomBytes(32).toString("base64url");

export function pagesOrigin() {
  const raw = process.env.BEASTYARD_PAGES_ORIGIN;
  if (!raw) return null;
  const url = new URL(raw);
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (
    raw !== url.origin ||
    (url.protocol !== "https:" &&
      !(loopback && url.protocol === "http:" && process.env.BEASTYARD_PRODUCTION !== "1"))
  ) {
    throw new Error("BEASTYARD_PAGES_ORIGIN must be an HTTPS origin without a trailing slash.");
  }
  return url.origin;
}

export function requirePagesOrigin(request: Request, anonymous = false) {
  const allowed = pagesOrigin();
  if (!allowed) throw new Problem(404, "GitHub Pages access is disabled.");
  if ((!anonymous || request.headers.has("origin")) && request.headers.get("origin") !== allowed) {
    throw new Problem(403, "This request must come from the BEASTYARD frontend.");
  }
  return allowed;
}

export function pagesHeaders(request: Request) {
  const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
  const origin = pagesOrigin();
  if (origin && request.headers.get("origin") === origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  }
  return headers;
}

export async function authorizePages(request: Request, fields: z.infer<typeof pagesRequest>) {
  const origin = pagesOrigin();
  if (!origin) throw new Problem(404, "GitHub Pages access is disabled.");
  if (request.headers.get("origin") !== new URL(env("BETTER_AUTH_URL")).origin) {
    throw new Problem(403, "Open the sign-in window from BEASTYARD.");
  }
  const { session } = await viewer(request.headers);
  if (!session?.user.emailVerified)
    throw new Problem(401, "Sign in with a verified email to continue.");
  await rate("pages-authorize:" + session.session.id, 12);
  const code = randomKey();
  await pool.query(
    "INSERT INTO pages_grants(hash,session_id,challenge,expires_at) VALUES($1,$2,$3,now()+interval '90 seconds')",
    [hash(code), session.session.id, fields.challenge],
  );
  const callback = new URL("/auth-return/", origin);
  callback.hash = new URLSearchParams({ code, state: fields.state }).toString();
  return callback.href;
}

export async function exchangePagesCode(code: string, verifier: string) {
  return tx(async (conn) => {
    const grant = await one<{ session_id: string }>(
      `
      DELETE FROM pages_grants g USING session s
      WHERE g.hash=$1 AND g.challenge=$2 AND g.expires_at>now()
        AND s.id=g.session_id AND s.expires_at>now()
      RETURNING g.session_id`,
      [hash(code), hash(verifier)],
      conn,
    );
    if (!grant)
      throw new Problem(
        401,
        "This sign-in request expired or was already used. Start again from BEASTYARD.",
      );
    const token = randomKey();
    await conn.query(
      "INSERT INTO pages_grants(hash,session_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [hash(token), grant.session_id],
    );
    return token;
  });
}

export async function pagesViewer(request: Request) {
  const token = pagesKey.safeParse(
    /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1],
  );
  if (!token.success) throw new Problem(401, "Sign in to BEASTYARD to continue.");
  const user = await one<{
    sessionId: string;
    profileId: string | null;
    handle: string | null;
    name: string;
    role: string | null;
  }>(
    `
    SELECT s.id AS "sessionId", p.id AS "profileId", p.handle, coalesce(p.name,u.name) AS name,
           CASE WHEN p.sanction='banned' OR (p.sanction='suspended' AND (p.suspended_until IS NULL OR p.suspended_until>now()))
             THEN 'restricted' ELSE p.role::text END AS role
    FROM pages_grants g JOIN session s ON s.id=g.session_id JOIN "user" u ON u.id=s.user_id
    LEFT JOIN profiles p ON p.user_id=u.id AND p.deleted_at IS NULL
    WHERE g.hash=$1 AND g.challenge IS NULL AND g.expires_at>now() AND s.expires_at>now() AND u.email_verified`,
    [hash(token.data)],
  );
  if (!user) throw new Problem(401, "Your BEASTYARD session expired. Sign in again to continue.");
  return user;
}

export async function revokePagesSession(sessionId: string) {
  await pool.query("DELETE FROM session WHERE id=$1", [sessionId]);
}

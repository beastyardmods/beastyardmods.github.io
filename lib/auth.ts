import { createHmac } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { headers } from "next/headers.js";
import nodemailer from "nodemailer";
import { db, one } from "./db";
import * as schema from "./auth-schema";
import { Problem } from "./errors";
import { accountEmail, type AccountEmail } from "./mail";

export function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("Required setting is missing: " + name);
  return value;
}

export function mailTransport() {
  const address = new URL(env("SMTP_URL"));
  return nodemailer.createTransport({
    host: address.hostname,
    port: Number(address.port || (address.protocol === "smtps:" ? 465 : 587)),
    secure: address.protocol === "smtps:",
    requireTLS: process.env.BEASTYARD_PRODUCTION === "1" && address.protocol !== "smtps:",
    auth: address.username
      ? { user: decodeURIComponent(address.username), pass: decodeURIComponent(address.password) }
      : undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10000,
    socketTimeout: 15000,
  });
}

async function sendMail(to: string, kind: AccountEmail, url: string) {
  await mailTransport().sendMail({
    from: env("MAIL_FROM"),
    to: { name: "", address: to },
    ...(await accountEmail(kind, url)),
  });
}

function makeAuth() {
  const baseURL = env("BETTER_AUTH_URL");
  const isProduction = process.env.BEASTYARD_PRODUCTION === "1";
  if (isProduction && new URL(baseURL).protocol !== "https:")
    throw new Error("Production authentication requires HTTPS.");
  return betterAuth({
    appName: "BEASTYARD",
    baseURL,
    secret: env("BETTER_AUTH_SECRET"),
    database: drizzleAdapter(db, { provider: "pg", schema }),
    advanced: {
      useSecureCookies: isProduction || baseURL.startsWith("https:"),
      ipAddress: { ipAddressHeaders: process.env.TRUST_PROXY === "1" ? ["x-real-ip"] : [] },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => sendMail(user.email, "reset", url),
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: ({ user, url }) => sendMail(user.email, "verify", url),
    },
    session: { expiresIn: 7 * 86400, updateAge: 86400, cookieCache: { enabled: false } },
    // Sign-ins are not tied to an address or browser in the database.
    databaseHooks: {
      session: {
        create: {
          before: async (session) => ({ data: { ...session, ipAddress: null, userAgent: null } }),
        },
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 4 },
        "/send-verification-email": { window: 60, max: 4 },
      },
      customStorage: {
        async consume(key, { window, max }) {
          // The key holds the visitor's address, so only a keyed hash of it is stored.
          const hashed = createHmac("sha256", env("BETTER_AUTH_SECRET")).update(key).digest("hex");
          const milliseconds = window * 1000;
          const start = Math.floor(Date.now() / milliseconds) * milliseconds;
          const item = await one<{ hits: number }>(
            "INSERT INTO rate_limits(bucket,window_key,hits) VALUES($1,$2,1) ON CONFLICT(bucket,window_key) DO UPDATE SET hits=least(rate_limits.hits+1,$3::int+1) RETURNING hits",
            ["auth:" + hashed, start, max],
          );
          return {
            allowed: Boolean(item && item.hits <= max),
            retryAfter: Math.max(1, Math.ceil((start + milliseconds - Date.now()) / 1000)),
          };
        },
      },
    },
  });
}
let activeAuth: ReturnType<typeof makeAuth> | undefined;
export const auth = () => (activeAuth ??= makeAuth());
export type Profile = {
  id: string;
  user_id: string;
  handle: string;
  name: string;
  bio: string;
  website: string | null;
  role: "member" | "moderator" | "admin";
  sanction: string | null;
  suspended_until: Date | null;
  created_at: Date;
  avatar_upload_id: string | null;
};

export async function viewer(requestHeaders?: Headers) {
  const hdr = requestHeaders ?? new Headers(await headers());
  if (!hdr.has("cookie")) return { session: null, profile: null };
  const session = await auth().api.getSession({ headers: hdr });
  const profile = session
    ? ((await one<Profile>("SELECT * FROM profiles WHERE user_id=$1 AND deleted_at IS NULL", [
        session.user.id,
      ])) ?? null)
    : null;
  return { session, profile };
}

export function isStaff(profile: Profile | null) {
  return Boolean(profile && (profile.role === "moderator" || profile.role === "admin"));
}
export function activeProfile(profile: Profile) {
  return (
    profile.sanction !== "banned" &&
    (profile.sanction !== "suspended" ||
      Boolean(profile.suspended_until && profile.suspended_until <= new Date()))
  );
}
export async function verifiedSession(hdr: Headers) {
  const user = await viewer(hdr);
  if (!user.session?.user.emailVerified)
    throw new Problem(401, "Sign in with a verified email to continue.");
  return { session: user.session, profile: user.profile };
}
export async function actor(hdr: Headers) {
  const { profile } = await verifiedSession(hdr);
  if (!profile) throw new Problem(403, "Set up your Beastyard profile first.");
  if (!activeProfile(profile)) throw new Problem(403, "Your account cannot perform this action.");
  return profile;
}

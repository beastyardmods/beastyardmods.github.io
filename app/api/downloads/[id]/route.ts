import { randomUUID } from "node:crypto";
import { viewer, env } from "@/lib/auth";
import { invariant, responseError } from "@/lib/errors";
import { digest, rate } from "@/lib/http";
import { uuid } from "@/lib/model";
import { signedDownload } from "@/lib/storage";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { profile } = await viewer(request.headers);
    const cookie = request.headers
      .get("cookie")
      ?.match(/(?:^|;\s*)by_visitor=([a-f0-9-]{36})(?:;|$)/)?.[1];
    const ip = process.env.TRUST_PROXY === "1" ? request.headers.get("x-real-ip") : null;
    const visitor = profile ? "p:" + profile.id : "a:" + (ip || cookie || randomUUID());
    await rate("download:" + digest(visitor), 30);
    const record = !request.headers.has("purpose") && !request.headers.has("sec-purpose");
    const format = new URL(request.url).searchParams.get("format");
    invariant(
      format === null || format === "beastyard" || format === "thunderstore",
      "Unknown download format.",
      404,
    );
    const url = await signedDownload(
      uuid.parse((await params).id),
      record ? digest(visitor + ":" + new Date().toISOString().slice(0, 10)) : "",
      format ?? undefined,
    );
    const headers = new Headers({ Location: url, "Cache-Control": "no-store" });
    if (!cookie && !profile && !ip) {
      const secure = env("BETTER_AUTH_URL").startsWith("https:") ? "; Secure" : "";
      headers.set(
        "Set-Cookie",
        "by_visitor=" +
          visitor.slice(2) +
          "; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax" +
          secure,
      );
    }
    return new Response(null, { status: 302, headers });
  } catch (error) {
    return responseError(error);
  }
}

import { createHmac } from "node:crypto";
import { env } from "./auth";
import { one } from "./db";
import { Problem } from "./errors";

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin !== new URL(env("BETTER_AUTH_URL")).origin)
    throw new Problem(403, "This request must come from BEASTYARD.");
}

export async function jsonBody(request: Request, limit = 100_000): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    throw new Problem(415, "Expected a JSON request.");
  if (!request.body) throw new Problem(400, "The request is empty.");
  const reader = request.body.getReader();
  const parts: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Problem(413, "This request is too large.");
      }
      parts.push(Buffer.from(result.value));
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(400, "Invalid JSON.");
  } finally {
    reader.releaseLock();
  }
}

export function digest(value: string) {
  return createHmac("sha256", env("BETTER_AUTH_SECRET")).update(value).digest("hex");
}

export async function rate(bucket: string, maximum: number, seconds = 60) {
  const window = Math.floor(Date.now() / (seconds * 1000)) * seconds * 1000;
  const record = await one<{ hits: number }>(
    "INSERT INTO rate_limits(bucket,window_key,hits) VALUES($1,$2,1) ON CONFLICT(bucket,window_key) DO UPDATE SET hits=rate_limits.hits+1 RETURNING hits",
    [bucket, window],
  );
  if (!record || record.hits > maximum)
    throw new Problem(429, "Too many requests. Wait a moment before trying again.");
}

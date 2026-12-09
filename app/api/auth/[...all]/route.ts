import { auth } from "@/lib/auth";
import { Problem, responseError } from "@/lib/errors";
import { digest, rate } from "@/lib/http";

const constrained: Record<string, number> = {
  "sign-in/email": 12,
  "sign-up/email": 8,
  "request-password-reset": 6,
  "send-verification-email": 6,
};

export function GET(request: Request) {
  return auth().handler(request);
}
export async function POST(request: Request) {
  try {
    const path = new URL(request.url).pathname.slice("/api/auth/".length);
    const max = Object.hasOwn(constrained, path) ? constrained[path] : 60;
    const client = process.env.TRUST_PROXY === "1" ? request.headers.get("x-real-ip") : null;
    if (process.env.BEASTYARD_PRODUCTION === "1" && !client)
      throw new Problem(503, "Account endpoints require the configured reverse proxy.");
    await rate(
      "auth-gateway:" +
        (Object.hasOwn(constrained, path) ? path : "other") +
        ":" +
        digest(client ?? "local"),
      client ? max : max * 4,
    );
    return await auth().handler(request);
  } catch (error) {
    return responseError(error);
  }
}

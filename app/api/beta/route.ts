import { NextResponse } from "next/server";
import { z } from "zod";
import { betaCookie, betaPass, betaPasswordMatches } from "@/lib/beta";
import { Problem, responseError } from "@/lib/errors";
import { digest, jsonBody, rate, sameOrigin } from "@/lib/http";

const input = z.object({ password: z.string().max(200) });

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const ip = process.env.TRUST_PROXY === "1" ? request.headers.get("x-real-ip") : null;
    await rate("beta:" + digest(ip ?? "unknown"), 10, 600);
    const { password } = input.parse(await jsonBody(request, 1000));
    if (!betaPasswordMatches(password)) throw new Problem(401, "That password isn’t right.");
    const response = NextResponse.json({});
    response.cookies.set(betaCookie, betaPass(), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.BETTER_AUTH_URL?.startsWith("https:"),
      maxAge: 30 * 24 * 60 * 60,
    });
    return response;
  } catch (error) {
    return responseError(error);
  }
}

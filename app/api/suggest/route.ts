import { viewer } from "@/lib/auth";
import { suggestions } from "@/lib/catalog";
import { responseError } from "@/lib/errors";
export async function GET(request: Request) {
  try {
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 100);
    const profile = q ? null : (await viewer(request.headers)).profile;
    return Response.json(await suggestions(q, profile?.id), {
      headers: { "Cache-Control": q ? "public, max-age=20" : "private, no-store" },
    });
  } catch (error) {
    return responseError(error);
  }
}

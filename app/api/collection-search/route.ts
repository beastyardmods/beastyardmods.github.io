import { actor } from "@/lib/auth";
import { browse } from "@/lib/catalog";
import { responseError } from "@/lib/errors";
export async function GET(request: Request) {
  try {
    await actor(request.headers);
    const { result } = await browse({ q: new URL(request.url).searchParams.get("q") || undefined });
    return Response.json(
      result.map(({ id, data, creator }) => ({ id, title: data.title, creator })),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return responseError(error);
  }
}

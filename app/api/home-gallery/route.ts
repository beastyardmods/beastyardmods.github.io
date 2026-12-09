import { homeGallery } from "@/lib/catalog";
import { responseError } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await homeGallery(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return responseError(error);
  }
}

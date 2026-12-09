import { responseError } from "@/lib/errors";
import { jsonBody } from "@/lib/http";
import { authorizePages, pagesRequest } from "@/lib/pages-access";

export async function POST(request: Request) {
  try {
    const fields = pagesRequest.parse(await jsonBody(request, 2048));
    const href = await authorizePages(request, fields);
    return Response.json({ href }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return responseError(error);
  }
}

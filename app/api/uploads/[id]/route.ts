import { actor } from "@/lib/auth";
import { responseError } from "@/lib/errors";
import { sameOrigin } from "@/lib/http";
import { uuid } from "@/lib/model";
import { finishUpload, storeUpload, storeUploadPart } from "@/lib/storage";

type Context = { params: Promise<{ id: string }> };

async function context(request: Request, { params }: Context) {
  sameOrigin(request);
  const profile = await actor(request.headers);
  const uploadId = uuid.parse((await params).id);
  const query = new URL(request.url).searchParams;
  return { profile, uploadId, ticket: query.get("ticket"), part: query.get("part") };
}

export async function PUT(request: Request, route: Context) {
  try {
    const { profile, uploadId, ticket, part } = await context(request, route);
    if (part) await storeUploadPart(profile, uploadId, ticket, Number(part), request);
    else await storeUpload(profile, uploadId, ticket, request);
    return Response.json({ ok: true, uploadId });
  } catch (error) {
    return responseError(error);
  }
}

// Joins a large file once all its pieces have arrived.
export async function POST(request: Request, route: Context) {
  try {
    const { profile, uploadId, ticket } = await context(request, route);
    await finishUpload(profile, uploadId, ticket);
    return Response.json({ ok: true, uploadId });
  } catch (error) {
    return responseError(error);
  }
}

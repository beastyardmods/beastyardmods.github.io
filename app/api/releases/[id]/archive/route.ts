import { z } from "zod";
import { actor } from "@/lib/auth";
import { inspectDraftArchive, switchDraftArchive } from "@/lib/draft-archive";
import { responseError } from "@/lib/errors";
import { jsonBody, sameOrigin } from "@/lib/http";
import { uuid } from "@/lib/model";

const headers = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ id: string }> };
function archiveError(error: unknown) {
  const response = responseError(error);
  response.headers.set("Cache-Control", headers["Cache-Control"]);
  return response;
}

export async function GET(request: Request, { params }: Context) {
  try {
    const profile = await actor(request.headers);
    const uploadId = uuid
      .optional()
      .parse(new URL(request.url).searchParams.get("upload") ?? undefined);
    return Response.json(
      await inspectDraftArchive(profile, uuid.parse((await params).id), uploadId),
      { headers },
    );
  } catch (error) {
    return archiveError(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    sameOrigin(request);
    const profile = await actor(request.headers);
    const { uploadId } = z.object({ uploadId: uuid }).parse(await jsonBody(request));
    return Response.json(
      await switchDraftArchive(profile, uuid.parse((await params).id), uploadId),
      { headers },
    );
  } catch (error) {
    return archiveError(error);
  }
}

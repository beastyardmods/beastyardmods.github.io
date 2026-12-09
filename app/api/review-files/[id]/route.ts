import { Readable } from "node:stream";
import { actor, isStaff } from "@/lib/auth";
import { invariant, required, responseError } from "@/lib/errors";
import { uuid } from "@/lib/model";
import { getRelease } from "@/lib/releases";
import { quarantineObject } from "@/lib/storage";

// Sent through the app, not a storage link: the public proxy keeps quarantine unreachable.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const profile = await actor(request.headers);
    invariant(isStaff(profile), "Reviewer permission required.", 403);
    const r = required(await getRelease(uuid.parse((await params).id)));
    invariant(
      r.state === "review" && !r.hidden_at && r.object_key && r.object_version,
      "Review file unavailable.",
      404,
    );
    const file = await quarantineObject(r.object_key, r.object_version);
    return new Response(Readable.toWeb(file) as ReadableStream, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="review.zip"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return responseError(error);
  }
}

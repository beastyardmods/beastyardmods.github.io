import { z } from "zod";
import { actor } from "@/lib/auth";
import { one, rows } from "@/lib/db";
import { required, responseError } from "@/lib/errors";
import { uuid } from "@/lib/model";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const profile = await actor(request.headers);
    const id = uuid.parse((await params).id);
    const ids = z
      .array(uuid)
      .min(1)
      .max(8)
      .parse(new URL(request.url).searchParams.getAll("upload"));
    required(
      await one(
        `SELECT 1 FROM releases r JOIN packages p ON p.id=r.package_id
      JOIN teams t ON t.id=p.team_id JOIN team_members m ON m.team_id=t.id
      WHERE r.id=$1 AND m.profile_id=$2 AND t.archived_at IS NULL AND p.hidden_at IS NULL`,
        [id, profile.id],
      ),
    );
    const items = await rows(
      `SELECT id,caption,state,error FROM uploads WHERE release_id=$1 AND id=ANY($2::uuid[])
      AND kind='image' AND listing_status IS DISTINCT FROM 'retired'`,
      [id, ids],
    );
    return Response.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return responseError(error);
  }
}

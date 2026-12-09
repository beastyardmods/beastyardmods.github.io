import { activeProfile, isStaff, viewer } from "@/lib/auth";
import { one } from "@/lib/db";
import { required, responseError } from "@/lib/errors";
import { uuid } from "@/lib/model";
import { serveWebp } from "@/lib/serve-image";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = uuid.parse((await params).id);
    const { profile } = await viewer(request.headers);
    const account = required(profile && activeProfile(profile) ? profile : null);
    const snapshot = required(
      await one<{ key: string | null }>(
        `SELECT e.proposed_data->>'previewIconKey' AS key FROM listing_edits e
      JOIN packages p ON p.id=e.package_id WHERE e.id=$1 AND
      ($3 OR EXISTS(SELECT 1 FROM team_members WHERE team_id=p.team_id AND profile_id=$2))`,
        [id, account.id, isStaff(account)],
      ),
    );
    return await serveWebp(required(snapshot.key));
  } catch (error) {
    return responseError(error);
  }
}

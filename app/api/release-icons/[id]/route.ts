import { activeProfile, isStaff, viewer } from "@/lib/auth";
import { one } from "@/lib/db";
import { required, responseError } from "@/lib/errors";
import { uuid } from "@/lib/model";
import { getRelease } from "@/lib/releases";
import { serveWebp } from "@/lib/serve-image";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = uuid.parse((await params).id);
    const preview = new URL(req.url).searchParams.get("preview");
    if (preview === "selected" || preview === "import") {
      const { profile } = await viewer();
      const actor = required(profile && activeProfile(profile) ? profile : null);
      const release = required(await getRelease(id));
      if (!isStaff(actor))
        required(
          await one("SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2", [
            release.team_id,
            actor.id,
          ]),
        );
      const key =
        preview === "import" && release.archive_inspection?.status === "ready"
          ? release.archive_inspection.iconKey
          : preview === "selected"
            ? release.package_icon_key
            : null;
      return await serveWebp(required(key));
    }
    const item = required(
      await one<{ icon_key: string }>(
        "SELECT r.icon_key FROM releases r JOIN packages p ON p.id=r.package_id WHERE r.id=$1 AND r.state='published' AND p.hidden_at IS NULL AND r.icon_key IS NOT NULL",
        [id],
      ),
    );
    return await serveWebp(item.icon_key);
  } catch (error) {
    return responseError(error);
  }
}

import { activeProfile, viewer, isStaff } from "@/lib/auth";
import { one } from "@/lib/db";
import { required, responseError } from "@/lib/errors";
import { uuid } from "@/lib/model";
import { serveWebp } from "@/lib/serve-image";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = uuid.parse((await params).id);
    let image = await one<{ delivery_key: string }>(
      "SELECT u.delivery_key FROM release_gallery u JOIN releases r ON r.id=u.release_id JOIN packages p ON p.id=r.package_id WHERE u.id=$1 AND r.state='published' AND p.hidden_at IS NULL",
      [id],
    );
    if (!image && new URL(request.url).searchParams.get("public") !== "1") {
      const { profile } = await viewer(request.headers);
      if (profile && activeProfile(profile))
        image = await one<{ delivery_key: string }>(
          "SELECT u.delivery_key FROM uploads u JOIN releases r ON r.id=u.release_id JOIN packages p ON p.id=r.package_id WHERE u.id=$1 AND (u.kind='image' OR (u.kind='icon' AND u.listing_status IS NOT NULL)) AND u.state='processed' AND ($3 OR EXISTS(SELECT 1 FROM team_members WHERE team_id=p.team_id AND profile_id=$2))",
          [id, profile.id, isStaff(profile)],
        );
    }
    return await serveWebp(required(image).delivery_key);
  } catch (error) {
    return responseError(error);
  }
}

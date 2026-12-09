import { one } from "@/lib/db";
import { required, responseError } from "@/lib/errors";
import { serveWebp } from "@/lib/serve-image";
export async function GET(_req: Request, { params }: { params: Promise<{ handle: string }> }) {
  try {
    const item = required(
      await one<{ delivery_key: string }>(
        "SELECT u.delivery_key FROM profiles p JOIN uploads u ON u.id=p.avatar_upload_id WHERE p.handle=$1 AND p.deleted_at IS NULL AND u.kind='avatar' AND u.state='processed'",
        [(await params).handle],
      ),
    );
    return await serveWebp(item.delivery_key);
  } catch (error) {
    return responseError(error);
  }
}

import type { Profile } from "./auth";
import { one, tx, type Connection } from "./db";
import { invariant, required } from "./errors";
import type { DraftArchive } from "./package-formats";
import { assertActiveActor, canEdit, ownedRelease, type Release } from "./releases";

export async function draftArchive(
  release: Release,
  conn?: Connection,
): Promise<DraftArchive | null> {
  if (!release.object_key || !release.archive_inspection) return null;
  const upload = await one<{ id: string }>(
    `SELECT id FROM uploads WHERE release_id=$1 AND kind='zip' AND state='stored'
    AND object_key=$2 AND object_version=$3 AND sha256=$4`,
    [release.id, release.object_key, release.object_version, release.sha256],
    conn,
  );
  return upload
    ? {
        uploadId: upload.id,
        key: release.object_key,
        inspection: release.archive_inspection,
        format: release.zip_format,
      }
    : null;
}

export async function inspectDraftArchive(profile: Profile, id: string, expected?: string) {
  return tx(async (conn) => {
    const release = await ownedRelease(profile, id, conn, false);
    invariant(
      canEdit(release.state) && !release.hidden_at && !release.deprecated_at,
      "This release is locked.",
    );
    const archive = await draftArchive(release, conn);
    invariant(!expected || expected === archive?.uploadId, "The ZIP upload changed.");
    return archive;
  });
}

export async function switchDraftArchive(
  profile: Profile,
  id: string,
  expected: string,
): Promise<DraftArchive> {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const release = await ownedRelease(profile, id, conn);
    invariant(
      canEdit(release.state) && !release.hidden_at && !release.deprecated_at,
      "This release is locked.",
    );
    const current = required(await draftArchive(release, conn), "No inspected ZIP is available.");
    invariant(current.uploadId === expected, "The ZIP upload changed.");
    const candidate = current.inspection.thunderstoreCandidate;
    invariant(
      current.format === "mod" && current.inspection.status === "ready" && candidate?.manifest,
      "This ZIP has no Thunderstore import available.",
    );
    const inspection = { status: "ready" as const, ...candidate };
    await conn.query("UPDATE uploads SET zip_format='thunderstore' WHERE id=$1", [
      current.uploadId,
    ]);
    await conn.query(
      "UPDATE releases SET zip_format='thunderstore',archive_inspection=$2,validation=NULL,manifest=NULL,updated_at=now() WHERE id=$1",
      [id, inspection],
    );
    return { ...current, inspection, format: "thunderstore" };
  });
}

import { isStaff, type Profile } from "./auth";
import { one, tx, type Connection } from "./db";
import { invariant, Problem, required } from "./errors";
import {
  changedListingFields,
  galleryImageFields,
  listingDetails,
  listingPatch,
  type ListingDetails,
  type listingEditLabels,
} from "./listing-fields";
import {
  applyListingGallery,
  checkGalleryArtwork,
  checkListingGallery,
  listingIcon,
  releaseGallery,
} from "./listing-media";
import { releaseData, releaseGaps } from "./model";
import {
  assertActiveActor,
  audit,
  checkedDependencies,
  finishListingEdit,
  getRelease,
  isCurrentRelease,
  ownedRelease,
  refreshCatalog,
  replaceDependencies,
} from "./releases";

type ListingSnapshot = ListingDetails & { previewIconKey?: string | null };
export type ListingEdit = {
  id: string;
  package_id: string;
  release_id: string;
  author_id: string;
  base_revision: number;
  before_data: ListingSnapshot;
  proposed_data: ListingSnapshot;
  state: keyof typeof listingEditLabels;
  reason: string | null;
  created_at: Date;
  decided_at: Date | null;
};

export async function requestListingEdit(
  profile: Profile,
  id: string,
  revision: number,
  patch: unknown,
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const release = await ownedRelease(profile, id, conn);
    invariant(await isCurrentRelease(release, conn), "Edit the current public release.");
    invariant(
      release.revision === revision,
      "This listing changed. Reload it and review your edits.",
    );
    const original = releaseData.parse(release.data);
    const before = listingDetails.parse({
      ...original,
      gallery: await releaseGallery(id, conn),
      icon: release.icon_key ? "current" : null,
    });
    const input = listingPatch.parse(patch);
    const proposed = listingDetails.parse({ ...before, ...input });
    for (const field of galleryImageFields) {
      if (
        input.gallery &&
        !Object.hasOwn(input, field) &&
        !proposed.gallery?.some((image) => image.id === proposed[field])
      )
        proposed[field] = null;
    }
    checkGalleryArtwork(proposed.gallery ?? [], proposed);
    const fields = changedListingFields(before, proposed);
    invariant(fields.length, "Change at least one listing field before submitting.", 400);
    const previousGaps = releaseGaps(original, release.category);
    const gaps = releaseGaps({ ...original, ...proposed }, release.category).filter(
      (gap) => !previousGaps.includes(gap),
    );
    invariant(!gaps.length, "Provide " + gaps.join(", ") + ".", 400);
    invariant(
      !(await one(
        "SELECT 1 FROM listing_edits WHERE package_id=$1 AND state='pending'",
        [release.package_id],
        conn,
      )),
      "This package already has a listing edit awaiting review.",
    );
    if (fields.includes("gallery")) await checkListingGallery(conn, id, proposed.gallery ?? []);
    let proposedIcon = release.icon_key;
    if (fields.includes("icon")) {
      invariant(
        release.category !== "modpack" && proposed.icon !== "current",
        "Choose a valid listing icon.",
        400,
      );
      proposedIcon = proposed.icon
        ? (await listingIcon(conn, id, proposed.icon)).delivery_key
        : null;
    }
    if (fields.includes("dependencies"))
      await checkedDependencies(conn, release, proposed.dependencies);
    const edit = required(
      await one<{ id: string }>(
        `INSERT INTO listing_edits(package_id,release_id,author_id,base_revision,before_data,proposed_data)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
        [
          release.package_id,
          id,
          profile.id,
          revision,
          { ...before, previewIconKey: release.icon_key },
          { ...proposed, previewIconKey: proposedIcon },
        ],
        conn,
      ),
    );
    await audit(
      conn,
      profile.id,
      "listing_edit_requested",
      "release",
      id,
      "Creator requested a listing edit.",
      { edit: edit.id, fields },
    );
  });
}

export async function discardListingUpload(profile: Profile, releaseId: string, id: string) {
  await tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const release = await ownedRelease(profile, releaseId, conn);
    invariant(await isCurrentRelease(release, conn), "Edit the current public release.");
    invariant(
      !(await one(
        "SELECT 1 FROM listing_edits WHERE package_id=$1 AND state='pending'",
        [release.package_id],
        conn,
      )),
      "A listing edit is awaiting review.",
    );
    invariant(
      (
        await conn.query(
          `UPDATE uploads SET listing_status='retired',state=CASE WHEN state='processed' THEN state ELSE 'failed' END
      WHERE id=$1 AND release_id=$2 AND listing_status='staged'`,
          [id, releaseId],
        )
      ).rowCount,
      "Staged upload not found.",
      404,
    );
  });
}

async function lockListingEdit(conn: Connection, id: string) {
  return required(
    await one<ListingEdit>("SELECT * FROM listing_edits WHERE id=$1 FOR UPDATE", [id], conn),
  );
}

export async function withdrawListingEdit(profile: Profile, id: string) {
  await tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const item = required(
      await one<{ release_id: string }>(
        "SELECT release_id FROM listing_edits WHERE id=$1",
        [id],
        conn,
      ),
    );
    await ownedRelease(profile, item.release_id, conn);
    const edit = await lockListingEdit(conn, id);
    invariant(edit.state === "pending", "This listing edit is already closed.");
    await finishListingEdit(
      conn,
      edit,
      "withdrawn",
      profile.id,
      "Creator withdrew this listing edit.",
    );
  });
}

export async function reviewListingEdit(
  profile: Profile,
  id: string,
  decision: "approve" | "reject",
  reason: string,
) {
  invariant(isStaff(profile), "Review permission required.", 403);
  const applied = await tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const item = required(
      await one<{ release_id: string }>(
        "SELECT release_id FROM listing_edits WHERE id=$1",
        [id],
        conn,
      ),
    );
    const release = required(await getRelease(item.release_id, conn, true));
    const team = required(
      await one<{ archived_at: Date | null }>(
        "SELECT archived_at FROM teams WHERE id=$1 FOR SHARE",
        [release.team_id],
        conn,
      ),
    );
    const edit = await lockListingEdit(conn, id);
    invariant(edit.state === "pending", "This listing edit is already closed.");
    invariant(
      edit.author_id !== profile.id &&
        !(await one(
          "SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2",
          [release.team_id, profile.id],
          conn,
        )),
      "An independent moderator must review this edit.",
      403,
    );
    if (
      team.archived_at ||
      release.revision !== edit.base_revision ||
      !(await isCurrentRelease(release, conn))
    ) {
      await finishListingEdit(
        conn,
        edit,
        "superseded",
        null,
        "This listing edit no longer matches the current release.",
      );
      return false;
    }
    if (decision === "approve") {
      const author = await one(
        `SELECT 1 FROM team_members m JOIN profiles p ON p.id=m.profile_id
        WHERE m.team_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND (p.sanction IS NULL OR (p.sanction='suspended' AND p.suspended_until<=now()))`,
        [release.team_id, edit.author_id],
        conn,
      );
      if (!author) {
        await finishListingEdit(
          conn,
          edit,
          "superseded",
          null,
          "The requester can no longer edit this package.",
        );
        return false;
      }
      const approved = listingDetails.parse(edit.proposed_data);
      const fields = changedListingFields(listingDetails.parse(edit.before_data), approved);
      if (
        fields.includes("gallery") ||
        galleryImageFields.some((field) => fields.includes(field))
      ) {
        checkGalleryArtwork(approved.gallery ?? (await releaseGallery(release.id, conn)), approved);
      }
      if (fields.includes("dependencies"))
        await replaceDependencies(conn, release, approved.dependencies);
      if (fields.includes("gallery"))
        await applyListingGallery(conn, release.id, approved.gallery ?? []);
      if (fields.includes("icon")) {
        const upload = approved.icon;
        const key = upload ? (await listingIcon(conn, release.id, upload)).delivery_key : null;
        await conn.query(
          "UPDATE releases SET icon_key=$2,package_icon_key=$2,package_icon_source=CASE WHEN $2::text IS NOT NULL THEN 'upload' END WHERE id=$1",
          [release.id, key],
        );
        if (upload)
          await conn.query("UPDATE uploads SET listing_status='retired' WHERE id=$1", [upload]);
      }
      const details = Object.fromEntries(
        fields
          .filter((field) => field !== "gallery" && field !== "icon")
          .map((field) => [field, approved[field]]),
      );
      await conn.query(
        "UPDATE releases SET data=data || $2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1",
        [release.id, details],
      );
      await finishListingEdit(conn, edit, "approved", profile.id, reason);
      await refreshCatalog(conn, release.package_id);
    } else await finishListingEdit(conn, edit, "rejected", profile.id, reason);
    return true;
  });
  if (!applied) throw new Problem(409, "This listing edit was superseded.");
}

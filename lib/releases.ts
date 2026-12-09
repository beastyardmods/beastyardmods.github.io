import type { PoolClient } from "pg";
import type { Profile } from "./auth";
import { isStaff } from "./auth";
import { one, rows, tx, type Connection } from "./db";
import { invariant, Problem, required } from "./errors";
import {
  releaseData,
  releaseGaps,
  submissionDisclosure,
  type Category,
  type ReleaseData,
} from "./model";
import type { ExternalRequirement } from "./pack-solver";
import { resolvePack } from "./modpacks";
import type { ArchiveInspection, Manifest, ZipFormat } from "./package-formats";
import { z } from "zod";
import type { ListingImage } from "./listing-fields";
import {
  checkGalleryArtwork,
  checkListingGallery,
  releaseGallery,
  updateGalleryOrder,
} from "./listing-media";

export const editable = ["draft", "validation_failed", "changes_requested", "rejected"] as const;
export const submissionStates = ["submitted", "validating", "review", "approved"] as const;
export type Release = {
  id: string;
  package_id: string;
  created_by: string;
  team_id: string;
  namespace: string;
  slug: string;
  author: string;
  category: Category;
  state: string;
  version: string | null;
  revision: number;
  data: ReleaseData;
  validation: {
    errors?: string[];
    warnings?: string[];
    rootConflicts?: string[];
    scannedAt?: string;
    engine?: string;
    externalDependency?: ExternalRequirement;
  } | null;
  manifest: Manifest | null;
  review_note: string | null;
  reviewer_id: string | null;
  byte_size: string | null;
  object_key: string | null;
  object_version: string | null;
  sha256: string | null;
  delivery_key: string | null;
  icon_key: string | null;
  zip_format: ZipFormat;
  archive_inspection: ArchiveInspection | null;
  package_icon_key: string | null;
  delivered_byte_size: string | null;
  hidden_at: Date | null;
  deprecated_at: Date | null;
  archived_at: Date | null;
  published_at: Date | null;
};
const releaseQuery =
  "SELECT r.*,p.team_id,p.slug,p.category,p.hidden_at,p.deprecated_at,t.slug AS namespace,t.name AS author,t.archived_at FROM releases r JOIN packages p ON p.id=r.package_id JOIN teams t ON t.id=p.team_id WHERE r.id=$1";

export function getRelease(id: string, conn?: Connection, lock = false) {
  return one<Release>(releaseQuery + (lock ? " FOR UPDATE OF p,r" : ""), [id], conn);
}

export async function requireTeam(
  profile: Profile,
  teamId: string,
  conn: Connection,
  role?: "owner",
) {
  const item = await one<{ role: string }>(
    "SELECT m.role FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.team_id=$1 AND m.profile_id=$2 AND t.archived_at IS NULL FOR SHARE OF m,t",
    [teamId, profile.id],
    conn,
  );
  invariant(item && (!role || item.role === role), "You do not have access to that project.", 403);
}

export async function assertActiveActor(profile: Profile, conn: Connection) {
  const live = await one<Profile>(
    "SELECT * FROM profiles WHERE id=$1 AND deleted_at IS NULL AND user_id=$2 AND (sanction IS NULL OR (sanction='suspended' AND suspended_until<=now())) FOR SHARE",
    [profile.id, profile.user_id],
    conn,
  );
  invariant(
    live && live.role === profile.role,
    "Your permissions changed. Reload and try again.",
    403,
  );
}

export async function ownedRelease(profile: Profile, id: string, conn: Connection, lock = true) {
  const release = required(await getRelease(id, conn, lock));
  await requireTeam(profile, release.team_id, conn);
  return release;
}

export async function audit(
  conn: Connection,
  actor: string | null,
  action: string,
  kind: string,
  id: string,
  reason: string,
  data: object = {},
) {
  return one<{ id: string }>(
    "INSERT INTO audit_events(actor_id,action,target_kind,target_id,reason,data) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
    [actor, action, kind, id, reason, data],
    conn,
  );
}

export async function notify(
  conn: Connection,
  profile: string,
  key: string,
  title: string,
  href: string,
) {
  await conn.query(
    "INSERT INTO notifications(profile_id,event_key,title,href) SELECT id,$2,$3,$4 FROM profiles WHERE id=$1 AND deleted_at IS NULL ON CONFLICT DO NOTHING",
    [profile, key, title, href],
  );
}

export async function enqueue(conn: Connection, kind: string, payload: object) {
  await conn.query("INSERT INTO outbox(kind,payload) VALUES($1,$2)", [kind, payload]);
}

export function canEdit(state: string) {
  return (editable as readonly string[]).includes(state);
}

export async function isCurrentRelease(release: Release, conn?: Connection) {
  return (
    release.state === "published" &&
    !release.hidden_at &&
    !release.archived_at &&
    Boolean(
      await one(
        "SELECT 1 FROM catalog_search WHERE package_id=$1 AND release_id=$2",
        [release.package_id, release.id],
        conn,
      ),
    )
  );
}

type PendingListingEdit = { id: string; release_id: string; author_id: string };
export async function finishListingEdit(
  conn: Connection,
  edit: PendingListingEdit,
  state: "approved" | "rejected" | "withdrawn" | "superseded",
  actor: string | null,
  reason: string,
) {
  await conn.query(
    "UPDATE listing_edits SET state=$2,reviewer_id=$3,reason=$4,decided_at=now() WHERE id=$1",
    [edit.id, state, state === "approved" || state === "rejected" ? actor : null, reason],
  );
  await audit(conn, actor, "listing_edit_" + state, "release", edit.release_id, reason, {
    edit: edit.id,
  });
  if (state !== "withdrawn")
    await notify(
      conn,
      edit.author_id,
      "listing-edit:" + edit.id,
      "Listing edit " + state,
      "/studio/releases/" + edit.release_id + "?listingEdit=" + edit.id + "#listing-edits",
    );
}

export async function supersedeListingEdits(conn: Connection, packageId: string) {
  const stale = await one<PendingListingEdit>(
    `SELECT e.id,e.release_id,e.author_id FROM listing_edits e
    JOIN packages p ON p.id=e.package_id JOIN teams t ON t.id=p.team_id
    WHERE e.package_id=$1 AND e.state='pending' AND (p.hidden_at IS NOT NULL OR t.archived_at IS NOT NULL OR
      NOT EXISTS(SELECT 1 FROM catalog_search c WHERE c.package_id=e.package_id AND c.release_id=e.release_id))
    FOR UPDATE OF e`,
    [packageId],
    conn,
  );
  if (stale)
    await finishListingEdit(
      conn,
      stale,
      "superseded",
      null,
      "The release is no longer the current editable public listing.",
    );
}

export async function createDraft(
  profile: Profile,
  input: { team: string; slug: string; category: Category; title: string },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    await requireTeam(profile, input.team, conn);
    const project = required(
      await one<{ id: string }>(
        "INSERT INTO packages(team_id,created_by,slug,category) VALUES($1,$2,$3,$4) RETURNING id",
        [input.team, profile.id, input.slug, input.category],
        conn,
      ),
    );
    return required(
      await one<{ id: string }>(
        "INSERT INTO releases(package_id,created_by,data) VALUES($1,$2,$3) RETURNING id",
        [project.id, profile.id, releaseData.parse({ title: input.title })],
        conn,
      ),
    ).id;
  });
}

export async function newVersion(profile: Profile, releaseId: string) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const current = await ownedRelease(profile, releaseId, conn);
    invariant(current.state === "published", "Start a new version from a published release.");
    const open = await one<{ id: string }>(
      "SELECT id FROM releases WHERE package_id=$1 AND state NOT IN ('published','withdrawn','takedown') ORDER BY created_at DESC LIMIT 1",
      [current.package_id],
      conn,
    );
    if (open) return open.id;
    const indexed = await one<{ release_id: string }>(
      "SELECT release_id FROM catalog_search WHERE package_id=$1",
      [current.package_id],
      conn,
    );
    const source =
      indexed && indexed.release_id !== current.id
        ? required(await getRelease(indexed.release_id, conn))
        : current;
    const draft = required(
      await one<{ id: string }>(
        "INSERT INTO releases(package_id,created_by,data,package_icon_key,package_icon_source) VALUES($1,$2,$3,$4,CASE WHEN $4::text IS NOT NULL THEN 'upload' END) RETURNING id",
        [
          current.package_id,
          profile.id,
          { ...source.data, changelog: "", coverImageId: null, backgroundImageId: null },
          source.package_icon_key,
        ],
        conn,
      ),
    );
    const copies = await rows<{ id: string; new_id: string }>(
      `WITH copies AS MATERIALIZED (
      SELECT id,gen_random_uuid() AS new_id,caption,expected_size,delivery_key,row_number() OVER (ORDER BY gallery_position NULLS LAST,created_at,id)-1 AS position
      FROM release_gallery WHERE release_id=$3), inserted AS (
      INSERT INTO uploads(id,owner_id,release_id,kind,caption,expected_size,state,delivery_key,gallery_position)
      SELECT new_id,$1,$2,'image',caption,expected_size,'processed',delivery_key,position FROM copies RETURNING id)
      SELECT copies.id,copies.new_id FROM copies JOIN inserted ON inserted.id=copies.new_id`,
      [profile.id, draft.id, source.id],
      conn,
    );
    const coverImageId =
      copies.find((image) => image.id === source.data.coverImageId)?.new_id ?? null;
    const backgroundImageId =
      copies.find((image) => image.id === source.data.backgroundImageId)?.new_id ?? null;
    if (coverImageId || backgroundImageId)
      await conn.query("UPDATE releases SET data=data || $2::jsonb WHERE id=$1", [
        draft.id,
        { coverImageId, backgroundImageId },
      ]);
    return draft.id;
  });
}

export async function saveDraft(
  profile: Profile,
  input: {
    id: string;
    revision: number;
    data: ReleaseData;
    version?: string;
    importFrom?: string;
    importIcon?: boolean;
    gallery?: ListingImage[];
  },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const release = await ownedRelease(profile, input.id, conn);
    invariant(canEdit(release.state), "This version is locked for review.");
    invariant(
      release.revision === input.revision,
      "This draft changed elsewhere. Reload it before saving.",
    );
    if (input.importFrom || input.importIcon) {
      invariant(
        input.importFrom === release.object_key &&
          release.zip_format === "thunderstore" &&
          release.archive_inspection?.status === "ready",
        "The upload changed. Review the new import before applying.",
      );
    }
    const gallery = await releaseGallery(release.id, conn);
    checkGalleryArtwork(gallery, input.data);
    if (input.gallery) {
      await checkListingGallery(conn, release.id, input.gallery);
      await updateGalleryOrder(conn, [
        ...input.gallery,
        ...gallery.filter((image) => !input.gallery?.some((selected) => selected.id === image.id)),
      ]);
    }
    const importedIcon = input.importIcon
      ? required(release.archive_inspection?.iconKey, "The imported icon is unavailable.")
      : null;
    const next = required(
      await one<{ revision: number }>(
        "UPDATE releases SET data=$2,version=$3,revision=revision+1,updated_at=now(),package_icon_key=coalesce($4,package_icon_key),package_icon_source=CASE WHEN $4::text IS NOT NULL THEN 'import' ELSE package_icon_source END WHERE id=$1 RETURNING revision",
        [release.id, input.data, input.version ?? null, importedIcon],
        conn,
      ),
    );
    return next.revision;
  });
}

export async function submit(profile: Profile, id: string, revision: number, disclosure: unknown) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const r = await ownedRelease(profile, id, conn);
    invariant(
      canEdit(r.state) && !r.hidden_at && !r.deprecated_at,
      "This package cannot be submitted in its current state.",
    );
    invariant(
      r.revision === revision,
      "This draft changed elsewhere. Reload and review the details again.",
    );
    const data = releaseData.parse(r.data);
    checkGalleryArtwork(await releaseGallery(id, conn), data);
    invariant(
      submissionDisclosure.safeParse(data.disclosure).success,
      "Choose an AI disclosure before submitting.",
      400,
    );
    invariant(
      data.disclosure === disclosure,
      "Confirm the AI disclosure currently saved in this draft.",
    );
    const gaps = releaseGaps(data, r.category);
    invariant(!gaps.length, "Before submitting, provide " + gaps.join(", ") + ".", 400);
    invariant(r.version, "Enter a release version.", 400);
    invariant(
      r.category === "modpack" || (r.object_key && r.object_version && r.sha256),
      "Upload a ZIP before submitting.",
      400,
    );
    invariant(
      !(await one(
        "SELECT 1 FROM uploads WHERE release_id=$1 AND (state='streaming' OR (kind IN ('image','icon') AND state='stored'))",
        [id],
        conn,
      )),
      "Wait for the uploads to finish processing.",
    );
    invariant(
      !(await one(
        "SELECT 1 FROM releases WHERE package_id=$1 AND version=$2 AND state IN ('approved','published','withdrawn','takedown')",
        [r.package_id, r.version],
        conn,
      )),
      "That release version has already been used.",
    );
    await replaceDependencies(conn, r, data.dependencies);
    const event = required(
      await one<{ revision: number }>(
        "UPDATE releases SET state='submitted',revision=revision+1,updated_at=now(),validation=NULL,manifest=NULL,review_note=NULL WHERE id=$1 RETURNING revision",
        [id],
        conn,
      ),
    );
    await audit(conn, profile.id, "submitted", "release", id, "Creator submitted this version.", {
      disclosure: data.disclosure,
      distributionConfirmed: true,
    });
    await enqueue(conn, "validate", { id, revision: event.revision });
  });
}

export async function checkedDependencies(
  conn: Connection,
  r: Release,
  dependencies: ReleaseData["dependencies"],
) {
  const seen = new Set<string>();
  invariant(
    dependencies.length || r.category !== "modpack",
    "Add at least one modpack dependency.",
    400,
  );
  const checked = [];
  for (const dep of dependencies) {
    const normalized = dep.target.toLowerCase();
    invariant(!seen.has(normalized), "List each dependency once.", 400);
    seen.add(normalized);
    const [namespace, name] = dep.target.split("/");
    const external = namespace.startsWith("ts:");
    const target = external
      ? null
      : await one<{ id: string }>(
          "SELECT id FROM public_catalog WHERE namespace=$1 AND slug=$2",
          [namespace, name],
          conn,
        );
    invariant(external || target, "Published dependency was not found: " + dep.target, 400);
    invariant(target?.id !== r.package_id, "A release cannot depend on itself.", 400);
    checked.push([r.id, target?.id ?? null, external ? dep.target : null, dep.range, dep.optional]);
  }
  if (r.category === "modpack") {
    const pack = await resolvePack(dependencies, conn);
    if (!pack.ok) throw new Problem(400, pack.reason, pack.external);
  }
  return checked;
}

export async function replaceDependencies(
  conn: Connection,
  r: Release,
  dependencies: ReleaseData["dependencies"],
) {
  const checked = await checkedDependencies(conn, r, dependencies);
  await conn.query("DELETE FROM dependencies WHERE release_id=$1", [r.id]);
  for (const row of checked)
    await conn.query(
      "INSERT INTO dependencies(release_id,target_id,external_ref,constraint_text,optional) VALUES($1,$2,$3,$4,$5)",
      row,
    );
}

export async function refreshCatalog(conn: Connection, packageId: string) {
  const count = await conn.query(
    "INSERT INTO catalog_search(package_id,release_id,name,searchable) SELECT p.id,r.id,r.data->>'title', concat_ws(' ',r.data->>'title',p.slug,t.slug,t.name,r.data->>'summary',r.data->>'description',r.data->'tags') FROM packages p JOIN teams t ON t.id=p.team_id JOIN LATERAL (SELECT id,data FROM releases WHERE package_id=p.id AND state='published' ORDER BY published_at DESC,id DESC LIMIT 1) r ON true WHERE p.id=$1 AND p.hidden_at IS NULL ON CONFLICT(package_id) DO UPDATE SET release_id=excluded.release_id,name=excluded.name,searchable=excluded.searchable",
    [packageId],
  );
  if (!count.rowCount)
    await conn.query("DELETE FROM catalog_search WHERE package_id=$1", [packageId]);
  await supersedeListingEdits(conn, packageId);
}

export async function reviewRelease(
  profile: Profile,
  id: string,
  decision: "approve" | "reject" | "changes",
  reason: string,
) {
  invariant(isStaff(profile), "Review permission required.", 403);
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const r = required(await getRelease(id, conn, true));
    invariant(
      r.state === "review" && !r.hidden_at && !r.deprecated_at,
      "This release is no longer open for review.",
    );
    invariant(
      !(await one(
        "SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2",
        [r.team_id, profile.id],
        conn,
      )),
      "A collaborator cannot review their own package.",
      403,
    );
    const state = { approve: "approved", reject: "rejected", changes: "changes_requested" }[
      decision
    ];
    await conn.query(
      "UPDATE releases SET state=$2,reviewer_id=$3,review_note=$4,review_at=now(),updated_at=now(),revision=revision+1 WHERE id=$1",
      [id, state, profile.id, reason],
    );
    const event = await audit(conn, profile.id, state, "release", id, reason);
    await notify(
      conn,
      r.created_by,
      "review:" + event?.id,
      "Submission " + state.replaceAll("_", " "),
      "/studio/releases/" + id,
    );
    if (decision === "approve") await enqueue(conn, "publish", { id, revision: r.revision + 1 });
  });
}

export async function withdraw(profile: Profile, id: string, reason: string, staff: boolean) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const r = staff
      ? required(await getRelease(id, conn, true))
      : await ownedRelease(profile, id, conn);
    if (staff) invariant(isStaff(profile), "Moderation permission required.", 403);
    invariant(
      r.state !== "withdrawn" && r.state !== "takedown",
      "This release is already unavailable.",
    );
    const state = staff ? "takedown" : "withdrawn";
    await conn.query(
      "UPDATE releases SET state=$2,revision=revision+1,updated_at=now() WHERE id=$1",
      [id, state],
    );
    await refreshCatalog(conn, r.package_id);
    const event = await audit(conn, profile.id, state, "release", id, reason);
    if (staff)
      await notify(
        conn,
        r.created_by,
        "takedown:" + event?.id,
        "Release taken down",
        "/studio/releases/" + id,
      );
  });
}

export const evidenceInput = z.object({
  status: z.enum(["unverified", "community_tested", "verified", "needs_attention", "broken"]),
  game: z.string().trim().min(1).max(50),
  loader: z.string().trim().min(1).max(80),
  platform: z.string().trim().min(1).max(60),
  steps: z.string().trim().min(10).max(12000),
  result: z.string().trim().min(10).max(12000),
  date: z.iso.date(),
});

export async function recordEvidence(
  profile: Profile,
  id: string,
  evidence: z.infer<typeof evidenceInput>,
) {
  invariant(isStaff(profile), "Verification permission required.", 403);
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const r = required(await getRelease(id, conn, true));
    invariant(r.state === "published" && !r.hidden_at, "Evidence requires a public release.");
    invariant(
      !(await one(
        "SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2",
        [r.team_id, profile.id],
        conn,
      )),
      "A collaborator cannot verify their own package.",
      403,
    );
    const date = new Date(evidence.date + "T00:00:00Z");
    invariant(date <= new Date(), "The test date cannot be in the future.", 400);
    if (evidence.status === "verified" || evidence.status === "community_tested") {
      invariant(
        date.getTime() >= Date.now() - 180 * 86400000,
        "Use evidence from the past 180 days.",
        400,
      );
      invariant(
        ![evidence.game, evidence.loader, evidence.platform].some(
          (v) => v.toLowerCase() === "unknown",
        ),
        "Provide the exact test environment.",
        400,
      );
    }
    const previous = await one<{ status: string }>(
      "SELECT status FROM verification_evidence WHERE release_id=$1 ORDER BY recorded_at DESC,id DESC LIMIT 1",
      [id],
      conn,
    );
    if (
      previous &&
      ["needs_attention", "broken"].includes(previous.status) &&
      !["needs_attention", "broken"].includes(evidence.status)
    ) {
      invariant(
        evidence.steps.length >= 24,
        "Document how the issue was resolved and what you rechecked.",
        400,
      );
    }
    const record = required(
      await one<{ id: string }>(
        "INSERT INTO verification_evidence(release_id,reviewer_id,status,game_version,loader_version,platform,steps,result,tested_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
        [
          id,
          profile.id,
          evidence.status,
          evidence.game,
          evidence.loader,
          evidence.platform,
          evidence.steps,
          evidence.result,
          date,
        ],
        conn,
      ),
    );
    await audit(conn, profile.id, "verification_recorded", "release", id, evidence.result, {
      evidence: record.id,
      status: evidence.status,
    });
    await notify(
      conn,
      r.created_by,
      "evidence:" + record.id,
      "New verification evidence",
      "/mods/" + r.namespace + "/" + r.slug + "?tab=versions",
    );
  });
}

export async function resolveReleaseDeps(r: Release, conn: Connection) {
  return rows(
    "SELECT d.*,p.slug,t.slug AS namespace,p.deprecated_at, c.version AS latest, EXISTS(SELECT 1 FROM releases dr WHERE dr.package_id=d.target_id AND dr.state='published') AS available FROM dependencies d LEFT JOIN packages p ON p.id=d.target_id AND p.hidden_at IS NULL LEFT JOIN teams t ON t.id=p.team_id LEFT JOIN public_catalog c ON c.id=p.id WHERE d.release_id=$1 ORDER BY d.optional,d.external_ref,p.slug",
    [r.id],
    conn,
  );
}

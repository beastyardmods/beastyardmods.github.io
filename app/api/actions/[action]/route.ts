import { z } from "zod";
import { actor, isStaff, verifiedSession } from "@/lib/auth";
import { createProfile, createTeam, deleteAccount, editProfile, teamAction } from "@/lib/accounts";
import { one, pool, tx } from "@/lib/db";
import { collection, review, thread, threadAction, toggle } from "@/lib/community";
import { invariant, Problem, responseError } from "@/lib/errors";
import { jsonBody, rate, sameOrigin } from "@/lib/http";
import {
  discardListingUpload,
  requestListingEdit,
  reviewListingEdit,
  withdrawListingEdit,
} from "@/lib/listing-edits";
import { galleryImageFields, listingGallery, listingPatch } from "@/lib/listing-fields";
import {
  categories,
  label,
  listingBodyLimit,
  note,
  releaseData,
  reportCategories,
  safeUrl,
  slug,
  submissionDisclosure,
  text,
  uuid,
  version,
} from "@/lib/model";
import {
  appeal,
  appealDecision,
  packageAction,
  profileDecision,
  report,
  reportDecision,
  restoreReportContent,
} from "@/lib/moderation";
import {
  assertActiveActor,
  audit,
  canEdit,
  createDraft,
  evidenceInput,
  newVersion,
  ownedRelease,
  recordEvidence,
  reviewRelease,
  saveDraft,
  submit,
  withdraw,
} from "@/lib/releases";
import { newUpload } from "@/lib/storage";

const objectId = z.object({ id: uuid });
const withReason = objectId.extend({ reason: note });
const category = z.enum(
  Object.keys(categories) as [keyof typeof categories, ...(keyof typeof categories)[]],
);

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    sameOrigin(request);
    const { action } = await params;
    const carriesListing = action === "save" || action === "listing-edit";
    const payload = await jsonBody(request, carriesListing ? listingBodyLimit : undefined);
    const { session, profile: signedIn } = await verifiedSession(request.headers);
    await rate(
      "action:" + session.user.id + (action === "delete-account" ? ":delete" : ""),
      action === "delete-account" ? 4 : 160,
    );
    if (action === "profile-create") {
      invariant(!signedIn, "This account already has a profile.");
      const data = z.object({ handle: slug, name: label }).parse(payload);
      await createProfile(session.user.id, data.handle, data.name);
      return Response.json({ href: "/studio" });
    }
    if (action === "delete-account") {
      const data = z
        .object({ password: z.string().min(1).max(128), confirm: z.literal("DELETE") })
        .parse(payload);
      try {
        await deleteAccount(request.headers, session.user.id, signedIn, data.password);
      } catch (error) {
        if (error && typeof error === "object" && "statusCode" in error)
          throw new Problem(403, "Confirm the password for this account.");
        throw error;
      }
      return Response.json({ href: "/" });
    }
    if (action === "appeal") {
      invariant(signedIn, "Create a profile to submit an appeal.", 403);
      const data = z.object({ id: z.string().regex(/^\d{1,18}$/), body: note }).parse(payload);
      await appeal(signedIn, data.id, data.body);
      return Response.json({ ok: true });
    }
    const profile = await actor(request.headers);
    switch (action) {
      case "profile-edit": {
        const data = z
          .object({ name: label, bio: text(1200), website: z.union([safeUrl, z.literal("")]) })
          .parse(payload);
        await editProfile(profile, data);
        break;
      }
      case "team-create": {
        const data = z.object({ slug, name: label, bio: text(1200) }).parse(payload);
        await createTeam(profile, data.slug, data.name, data.bio);
        break;
      }
      case "team-action": {
        const data = objectId
          .extend({
            action: z.enum(["invite", "remove", "transfer", "archive", "accept", "decline"]),
            handle: text(40),
          })
          .parse(payload);
        await teamAction(profile, data.id, data.action, data.handle);
        break;
      }
      case "draft": {
        const data = z.object({ team: uuid, slug, category, title: label }).parse(payload);
        const id = await createDraft(profile, data);
        return Response.json({ href: "/studio/releases/" + id });
      }
      case "new-version": {
        const { id } = objectId.parse(payload);
        const draft = await newVersion(profile, id);
        return Response.json({ href: "/studio/releases/" + draft });
      }
      case "listing-edit": {
        const data = objectId
          .extend({ revision: z.int().nonnegative(), details: listingPatch })
          .strict()
          .parse(payload);
        await requestListingEdit(profile, data.id, data.revision, data.details);
        return Response.json({ href: "/studio/releases/" + data.id + "#listing-edits" });
      }
      case "listing-edit-withdraw": {
        await withdrawListingEdit(profile, objectId.parse(payload).id);
        break;
      }
      case "listing-upload-discard": {
        const data = objectId.extend({ releaseId: uuid }).parse(payload);
        await discardListingUpload(profile, data.releaseId, data.id);
        break;
      }
      case "listing-edit-decision": {
        const data = withReason.extend({ decision: z.enum(["approve", "reject"]) }).parse(payload);
        await reviewListingEdit(profile, data.id, data.decision, data.reason);
        break;
      }
      case "save": {
        const data = objectId
          .extend({
            revision: z.int().nonnegative(),
            data: releaseData,
            version: version.optional(),
            importFrom: z.string().max(80).optional(),
            importIcon: z.boolean().optional(),
            gallery: listingGallery.optional(),
          })
          .parse(payload);
        return Response.json({ revision: await saveDraft(profile, data) });
      }
      case "upload": {
        const data = z
          .object({
            id: uuid.optional(),
            kind: z.enum(["zip", "image", "avatar", "icon"]),
            size: z.int().positive(),
            caption: text(150),
            zipFormat: z.enum(["mod", "thunderstore"]).optional(),
            staged: z.boolean().optional(),
          })
          .parse(payload);
        const href = await newUpload(
          profile,
          data.id ?? null,
          data.kind,
          data.size,
          data.caption,
          data.zipFormat,
          data.staged,
        );
        return Response.json({ href });
      }
      case "retry-gallery-transfer":
      case "retry-upload-transfer": {
        const { id } = objectId.parse(payload);
        return await tx(async (conn) => {
          await assertActiveActor(profile, conn);
          const item = await one<{ state: string }>(
            "SELECT state FROM uploads WHERE id=$1 AND owner_id=$2 AND kind=ANY($3::text[]) FOR UPDATE",
            [
              id,
              profile.id,
              action === "retry-gallery-transfer" ? ["image"] : ["image", "icon", "zip"],
            ],
            conn,
          );
          invariant(item, "Upload not found.", 404);
          const received = item.state === "stored" || item.state === "processed";
          if (item.state === "ready" || item.state === "streaming") {
            await conn.query(
              "UPDATE uploads SET state='failed',error='Upload interrupted.' WHERE id=$1",
              [id],
            );
          }
          return Response.json({ href: received ? "/api/uploads/" + id : undefined });
        });
      }
      case "remove-package-icon": {
        const { id } = objectId.parse(payload);
        await tx(async (conn) => {
          await assertActiveActor(profile, conn);
          const release = await ownedRelease(profile, id, conn);
          invariant(
            canEdit(release.state) && !release.hidden_at && !release.deprecated_at,
            "This release is locked.",
          );
          await conn.query(
            "UPDATE uploads SET state='failed',error=NULL WHERE release_id=$1 AND kind='icon' AND state IN ('ready','streaming','stored')",
            [id],
          );
          await conn.query(
            "UPDATE releases SET package_icon_key=NULL,package_icon_source=NULL WHERE id=$1",
            [id],
          );
        });
        break;
      }
      case "remove-avatar": {
        await tx(async (conn) => {
          await conn.query(
            "UPDATE profiles SET avatar_upload_id=NULL WHERE id=$1 AND deleted_at IS NULL",
            [profile.id],
          );
          await conn.query(
            "UPDATE uploads SET state='failed',error='Avatar removed.' WHERE owner_id=$1 AND kind='avatar' AND state IN ('ready','streaming','stored')",
            [profile.id],
          );
        });
        break;
      }
      case "remove-image": {
        const { id } = objectId.parse(payload);
        await tx(async (conn) => {
          await assertActiveActor(profile, conn);
          const image = await one<{ release_id: string }>(
            "SELECT release_id FROM uploads WHERE id=$1 AND kind='image'",
            [id],
            conn,
          );
          invariant(image, "Image not found.", 404);
          const release = await ownedRelease(profile, image.release_id, conn);
          invariant(canEdit(release.state), "This release is locked.");
          await conn.query("DELETE FROM uploads WHERE id=$1", [id]);
          const cleared = galleryImageFields.filter((field) => release.data[field] === id);
          if (cleared.length)
            await conn.query("UPDATE releases SET data=data || $2::jsonb WHERE id=$1", [
              release.id,
              Object.fromEntries(cleared.map((field) => [field, null])),
            ]);
        });
        break;
      }
      case "submit": {
        const data = objectId
          .extend({
            revision: z.int().nonnegative(),
            disclosure: submissionDisclosure,
            confirmed: z.literal(true),
          })
          .parse(payload);
        await submit(profile, data.id, data.revision, data.disclosure);
        break;
      }
      case "decision": {
        const data = withReason
          .extend({ decision: z.enum(["approve", "reject", "changes"]) })
          .parse(payload);
        await reviewRelease(profile, data.id, data.decision, data.reason);
        break;
      }
      case "withdraw": {
        const data = withReason.extend({ staff: z.boolean().default(false) }).parse(payload);
        await withdraw(profile, data.id, data.reason, data.staff);
        break;
      }
      case "evidence": {
        const data = evidenceInput.extend({ id: uuid }).parse(payload);
        await recordEvidence(profile, data.id, data);
        break;
      }
      case "review": {
        const data = z
          .union([
            objectId.extend({ rating: z.int().min(1).max(5), body: note }),
            objectId.extend({ remove: z.literal(true) }),
          ])
          .parse(payload);
        await review(profile, data);
        break;
      }
      case "thread": {
        const data = objectId
          .extend({
            kind: z.enum(["issue", "discussion"]),
            title: label,
            body: note,
            diagnostics: text(2500),
          })
          .parse(payload);
        const id = await thread(profile, data);
        return Response.json({ href: "/threads/" + id });
      }
      case "thread-action": {
        const data = objectId
          .extend({
            body: note.optional(),
            status: z
              .enum(["open", "investigating", "fixed", "cannot_reproduce", "closed"])
              .optional(),
            confirm: z.boolean().optional(),
          })
          .parse(payload);
        invariant(
          [data.body, data.status, data.confirm].filter((x) => x !== undefined).length === 1,
          "Choose one thread action.",
          400,
        );
        await threadAction(profile, data);
        break;
      }
      case "toggle": {
        const data = objectId
          .extend({ kind: z.enum(["favorite", "follow", "helpful"]), on: z.boolean() })
          .parse(payload);
        await toggle(profile, data.kind, data.id, data.on);
        break;
      }
      case "collection": {
        const data = z
          .object({
            id: uuid.optional(),
            title: label,
            description: text(2000),
            public: z.boolean(),
            items: z.array(uuid).max(100),
            remove: z.boolean().optional(),
          })
          .parse(payload);
        const id = await collection(profile, data);
        return Response.json({ href: id ? "/collections/" + id : "/collections" });
      }
      case "report": {
        const data = objectId
          .extend({
            kind: z.enum(["package", "profile", "review", "thread", "comment"]),
            category: z.enum(reportCategories),
            evidence: note,
          })
          .parse(payload);
        await report(profile, data);
        break;
      }
      case "report-decision": {
        const data = withReason
          .extend({ decision: z.enum(["dismiss", "record", "hide"]) })
          .parse(payload);
        await reportDecision(profile, data.id, data.decision, data.reason);
        break;
      }
      case "report-restore": {
        const data = withReason.parse(payload);
        await restoreReportContent(profile, data.id, data.reason);
        break;
      }
      case "package-action": {
        const data = withReason
          .extend({
            action: z.enum(["feature", "unfeature", "deprecate", "maintain", "hide", "restore"]),
          })
          .parse(payload);
        await packageAction(profile, data.id, data.action, data.reason);
        break;
      }
      case "profile-decision": {
        const data = withReason
          .extend({
            action: z.enum(["member", "moderator", "admin", "suspended", "banned", "clear"]),
            until: z.union([z.iso.date(), z.literal("")]).optional(),
          })
          .parse(payload);
        await profileDecision(profile, data.id, data.action, data.reason, data.until);
        break;
      }
      case "appeal-decision": {
        const data = withReason.parse(payload);
        await appealDecision(profile, data.id, data.reason);
        break;
      }
      case "announcement": {
        const data = z.union([z.object({ title: label, body: note }), objectId]).parse(payload);
        invariant(isStaff(profile), "Moderator permission required.", 403);
        await tx(async (conn) => {
          await assertActiveActor(profile, conn);
          if ("id" in data) {
            await conn.query(
              "UPDATE announcements SET withdrawn_at=now() WHERE id=$1 AND withdrawn_at IS NULL",
              [data.id],
            );
            await audit(
              conn,
              profile.id,
              "announcement_withdrawn",
              "announcement",
              data.id,
              "Moderator withdrew the announcement.",
            );
          } else {
            const item = await one<{ id: string }>(
              "INSERT INTO announcements(author_id,title,body) VALUES($1,$2,$3) RETURNING id",
              [profile.id, data.title, data.body],
              conn,
            );
            if (item)
              await audit(
                conn,
                profile.id,
                "announcement_published",
                "announcement",
                item.id,
                "Moderator published the announcement.",
              );
          }
        });
        break;
      }
      case "read": {
        const { id } = z.object({ id: uuid.optional() }).parse(payload);
        await pool.query(
          "UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE profile_id=$1 AND ($2::uuid IS NULL OR id=$2)",
          [profile.id, id ?? null],
        );
        break;
      }
      case "preferences": {
        const { view } = z.object({ view: z.enum(["grid", "list"]) }).parse(payload);
        await pool.query(
          "INSERT INTO preferences(profile_id,browse_view) VALUES($1,$2) ON CONFLICT(profile_id) DO UPDATE SET browse_view=excluded.browse_view",
          [profile.id, view],
        );
        break;
      }
      case "search-history": {
        const { query } = z
          .object({ query: z.string().trim().min(1).max(100).optional() })
          .parse(payload);
        if (query) {
          await tx(async (conn) => {
            await conn.query(
              "INSERT INTO search_history(profile_id,query) VALUES($1,$2) ON CONFLICT(profile_id,query) DO UPDATE SET searched_at=now()",
              [profile.id, query],
            );
            await conn.query(
              "DELETE FROM search_history WHERE profile_id=$1 AND query IN (SELECT query FROM search_history WHERE profile_id=$1 ORDER BY searched_at DESC OFFSET 20)",
              [profile.id],
            );
          });
        } else await pool.query("DELETE FROM search_history WHERE profile_id=$1", [profile.id]);
        break;
      }
      default:
        throw new Problem(404, "This action is unavailable.");
    }
    return Response.json({ ok: true });
  } catch (error) {
    return responseError(error);
  }
}

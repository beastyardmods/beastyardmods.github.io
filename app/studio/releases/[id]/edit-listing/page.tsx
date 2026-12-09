import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { activeProfile } from "@/lib/auth";
import { one, rows } from "@/lib/db";
import type { ListingEdit } from "@/lib/listing-edits";
import { galleryImageFields, listingDetails } from "@/lib/listing-fields";
import { releaseGallery } from "@/lib/listing-media";
import { releasePreview } from "@/lib/listing-preview";
import { editorCookie, editorMode, uuid } from "@/lib/model";
import { creator } from "@/lib/page-auth";
import { getRelease, isCurrentRelease } from "@/lib/releases";
import { ListingEditor, type StagedArtwork } from "../../../../ui/listing-editor";
import { Heading } from "../../../../ui/present";

export default async function EditListing({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, profile] = await Promise.all([params, creator()]);
  if (!uuid.safeParse(id).success || !activeProfile(profile)) notFound();
  const release = await getRelease(id);
  if (!release) notFound();
  const [member, current] = await Promise.all([
    one("SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2", [
      release.team_id,
      profile.id,
    ]),
    isCurrentRelease(release),
  ]);
  if (!member || !current) notFound();
  const [last, gallery, staged, preview] = await Promise.all([
    one<ListingEdit>(
      "SELECT * FROM listing_edits WHERE release_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1",
      [id],
    ),
    releaseGallery(id),
    rows<StagedArtwork>(
      "SELECT id,kind,caption,state,error FROM uploads WHERE release_id=$1 AND listing_status='staged' AND state IN ('stored','processed','failed') ORDER BY created_at DESC,id DESC LIMIT 100",
      [id],
    ),
    releasePreview(release),
  ]);
  const previous =
    last?.state === "rejected" && last.base_revision === release.revision
      ? last.proposed_data
      : undefined;
  const details = listingDetails.parse({
    ...release.data,
    gallery,
    icon: release.icon_key ? "current" : null,
    ...previous,
  });
  const available = new Set(
    [
      ...gallery,
      ...staged.filter((item) => item.state === "processed" && item.kind === "image"),
    ].map((item) => item.id),
  );
  details.gallery = details.gallery?.filter((image) => available.has(image.id));
  for (const field of galleryImageFields) {
    if (!details.gallery?.some((image) => image.id === details[field])) details[field] = null;
  }
  if (
    details.icon &&
    details.icon !== "current" &&
    !staged.some(
      (item) => item.id === details.icon && item.kind === "icon" && item.state === "processed",
    )
  ) {
    details.icon = release.icon_key ? "current" : null;
  }
  const mode = editorMode((await cookies()).get(editorCookie)?.value);
  return (
    <div className="reading">
      <p>
        <Link href={"/studio/releases/" + id + "#listing-edits"}>Back to release</Link>
      </p>
      <Heading title="Edit listing" detail={release.data.title + " · v" + release.version} />
      {last?.state === "pending" ? (
        <p role="status">A listing edit is already awaiting review.</p>
      ) : (
        <>
          <p>
            A moderator checks changes before they go live. The ZIPs keep the README and details
            they were published with.
          </p>
          <ListingEditor
            id={id}
            revision={release.revision}
            category={release.category}
            details={details}
            currentIcon={Boolean(release.icon_key)}
            publishedGallery={gallery}
            staged={staged}
            previewBase={preview}
            initialMode={mode}
          />
        </>
      )}
    </div>
  );
}

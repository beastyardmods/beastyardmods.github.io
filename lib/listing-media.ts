import { one, rows, type Connection } from "./db";
import { invariant, required } from "./errors";
import type { CoverDetails, ListingImage } from "./listing-fields";

export function releaseGallery(id: string, conn?: Connection) {
  return rows<ListingImage>(
    "SELECT id,caption FROM release_gallery WHERE release_id=$1 ORDER BY gallery_position NULLS LAST,created_at,id",
    [id],
    conn,
  );
}

export function checkGalleryArtwork(
  gallery: ListingImage[],
  { coverImageId, backgroundImageId }: CoverDetails,
) {
  invariant(
    !coverImageId || gallery.some((image) => image.id === coverImageId),
    "Choose a cover from this release’s gallery.",
    400,
  );
  invariant(
    !backgroundImageId || gallery.some((image) => image.id === backgroundImageId),
    "Choose a background from this release’s gallery.",
    400,
  );
}

export async function updateGalleryOrder(conn: Connection, gallery: ListingImage[]) {
  for (const [position, image] of gallery.entries()) {
    await conn.query(
      "UPDATE uploads SET listing_status=NULL,gallery_position=$2,caption=$3 WHERE id=$1",
      [image.id, position, image.caption],
    );
  }
}

export async function checkListingGallery(conn: Connection, id: string, gallery: ListingImage[]) {
  const ids = gallery.map((image) => image.id);
  invariant(new Set(ids).size === ids.length, "Select each gallery image once.", 400);
  const available = await rows(
    "SELECT id FROM uploads WHERE release_id=$1 AND id=ANY($2::uuid[]) AND kind='image' AND state='processed' AND delivery_key IS NOT NULL AND listing_status IS DISTINCT FROM 'retired'",
    [id, ids],
    conn,
  );
  invariant(
    available.length === ids.length,
    "One or more gallery images are unavailable. Choose processed images from this release.",
    400,
  );
}

export async function applyListingGallery(conn: Connection, id: string, gallery: ListingImage[]) {
  await checkListingGallery(conn, id, gallery);
  await conn.query(
    `UPDATE uploads SET listing_status='retired',gallery_position=NULL WHERE release_id=$1 AND kind='image'
    AND state='processed' AND listing_status IS NULL AND NOT (id=ANY($2::uuid[]))`,
    [id, gallery.map((image) => image.id)],
  );
  await updateGalleryOrder(conn, gallery);
}

export async function listingIcon(conn: Connection, id: string, upload: string) {
  return required(
    await one<{ delivery_key: string }>(
      `SELECT delivery_key FROM uploads WHERE id=$1 AND release_id=$2 AND kind='icon'
    AND state='processed' AND listing_status='staged' AND delivery_key IS NOT NULL`,
      [upload, id],
      conn,
    ),
    "Choose a processed package icon from this release.",
  );
}

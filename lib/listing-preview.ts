import type { ListingPreviewData } from "@/app/ui/listing-preview";
import { one, rows } from "./db";
import type { ListingEdit } from "./listing-edits";
import { releaseGallery } from "./listing-media";
import { releaseData } from "./model";
import type { Release } from "./releases";

export async function releasePreview(
  release: Release,
  edit?: ListingEdit,
): Promise<ListingPreviewData> {
  const proposal = edit?.proposed_data;
  const [images, record, bundles] = await Promise.all([
    proposal?.gallery ?? releaseGallery(release.id),
    one<{
      trust: string;
      downloads: number | null;
      rating: number | null;
      review_count: number | null;
    }>(
      `SELECT t.trust,c.downloads,c.rating,c.review_count
      FROM release_trust t LEFT JOIN public_catalog c ON c.id=$2 WHERE t.id=$1`,
      [release.id, release.package_id],
    ),
    rows<{ format: string }>(
      `SELECT format FROM release_bundles WHERE release_id=$1 ORDER BY format`,
      [release.id],
    ),
  ]);
  const iconSrc =
    proposal && Object.hasOwn(proposal, "previewIconKey")
      ? proposal.previewIconKey
        ? "/api/listing-edits/" + edit!.id + "/icon"
        : null
      : proposal?.icon && proposal.icon !== "current"
        ? "/api/media/" + proposal.icon
        : proposal?.icon === null
          ? null
          : release.icon_key && release.state === "published" && !release.hidden_at
            ? "/api/release-icons/" + release.id
            : release.package_icon_key
              ? "/api/release-icons/" + release.id + "?preview=selected"
              : null;
  const updated = release.published_at
    ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(
        release.published_at,
      )
    : undefined;
  return {
    data: releaseData.parse({ ...release.data, ...proposal }),
    category: release.category,
    version: release.version,
    author: release.author,
    images,
    iconSrc,
    trust: record?.trust,
    updated,
    stats:
      record?.downloads != null
        ? { downloads: record.downloads, rating: record.rating, reviews: record.review_count ?? 0 }
        : undefined,
    otherDownloads: bundles.map((bundle) =>
      bundle.format === "beastyard"
        ? "Download BEASTYARD package"
        : "Download Thunderstore package",
    ),
    downloadLabel:
      release.delivery_key && !release.delivered_byte_size ? "Download ZIP" : undefined,
  };
}

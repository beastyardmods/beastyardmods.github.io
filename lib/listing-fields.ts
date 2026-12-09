import { z } from "zod";
import { releaseData, text, uuid, type ReleaseData } from "./model";

export const listingLabels = {
  title: "Package title",
  summary: "Summary",
  description: "README",
  tags: "Tags",
  installation: "Installation instructions",
  changelog: "Changelog",
  limitations: "Known limitations",
  source: "Website or source repository",
  video: "Video preview",
  mapModes: "Supported modes",
  playerCount: "Recommended player count",
  mapCredits: "Map credits",
  gameVersions: "Supported Gang Beasts builds",
  incompatibleVersions: "Incompatible Gang Beasts builds",
  loader: "Mod loader",
  otherLoader: "Other loader name",
  loaderVersion: "Loader version or range",
  cement: "Requires CementGB",
  platforms: "Supported platforms",
  local: "Local games",
  online: "Online multiplayer",
  allPlayers: "Every player must install",
  side: "Install on",
  dependencies: "Dependencies",
  warnings: "Content warnings",
  gallery: "Gallery",
  icon: "Package icon",
  coverImageId: "Cover image",
  backgroundImageId: "Background image",
  coverStyle: "Cover style",
  appearance: "Appearance",
} as const;
export const listingFields = z.enum(
  Object.keys(listingLabels) as [keyof typeof listingLabels, ...(keyof typeof listingLabels)[]],
);
export const listingPatch = z.partialRecord(listingFields, z.unknown());
export const listingGallery = z.array(z.object({ id: uuid, caption: text(150) })).max(8);
export const listingDetails = releaseData.omit({ disclosure: true }).extend({
  gallery: listingGallery.optional(),
  icon: z
    .union([uuid, z.literal("current")])
    .nullable()
    .optional(),
});
export type ListingDetails = z.infer<typeof listingDetails>;
export type ListingImage = NonNullable<ListingDetails["gallery"]>[number];
export const galleryImageFields = ["coverImageId", "backgroundImageId"] as const;
export type CoverDetails = Pick<ReleaseData, (typeof galleryImageFields)[number] | "coverStyle">;
export const galleryCover = (images: ListingImage[], selected?: string | null) =>
  images.find((image) => image.id === selected) ?? images[0];
export function galleryArtwork(images: ListingImage[], details: CoverDetails) {
  const cover = galleryCover(images, details.coverImageId);
  const background =
    details.coverStyle === "inline"
      ? undefined
      : (images.find((image) => image.id === details.backgroundImageId) ?? cover);
  return { cover, background };
}
export function clearGalleryImage(cover: CoverDetails, id: string): CoverDetails {
  return {
    ...cover,
    coverImageId: cover.coverImageId === id ? null : cover.coverImageId,
    backgroundImageId: cover.backgroundImageId === id ? null : cover.backgroundImageId,
  };
}
export const screenshotLabel = (caption: string, index: number) =>
  caption || "Screenshot " + (index + 1);
export const listingEditLabels = {
  pending: "Awaiting review",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  superseded: "Superseded",
} as const;

export function changedListingFields(before: ListingDetails, after: ListingDetails) {
  return listingFields.options.filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  );
}

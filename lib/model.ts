import { z } from "zod";
import semver from "semver";
import { releaseAppearance } from "./release-appearance";

export const categories = {
  map: "Maps",
  gameplay: "Gameplay",
  cosmetic: "Cosmetics",
  tool: "Tools",
  library: "Libraries",
  audio: "Audio",
  modpack: "Modpacks",
} as const;

export const announcementCookie = "by_dismissed";

export const trustLabels: Record<string, string> = {
  unverified: "Unverified",
  community_tested: "Community tested",
  verified: "Verified",
  needs_attention: "Needs attention",
  broken: "Broken",
  outdated: "Outdated",
  deprecated: "Deprecated",
};
export const stateLabels: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  validating: "Validating",
  validation_failed: "Validation failed",
  review: "Awaiting review",
  changes_requested: "Changes requested",
  rejected: "Rejected",
  approved: "Approved",
  published: "Published",
  withdrawn: "Withdrawn",
  takedown: "Taken down",
};
export const editorCookie = "beastyard-editor";
export type EditorMode = "visual" | "technical";
export const editorMode = (value?: string): EditorMode =>
  value === "technical" ? "technical" : "visual";
export const contactEmail = "beastyardmail@gmail.com";
export const disclosures: Record<string, string> = {
  none: "No AI assistance",
  assisted: "AI-assisted development",
  primarily_generated: "Primarily AI-generated implementation",
  entirely_generated: "Entirely AI-generated",
  undisclosed: "Disclosure not provided",
};
export const filters = {
  sorts: {
    relevance: "Relevance",
    downloads: "Most downloaded",
    new: "Recently uploaded",
    updated: "Recently updated",
    rated: "Highest rated",
    trending: "Trending",
    week: "Downloads this week",
    month: "Downloads this month",
    verified: "Recently verified",
    discussed: "Most discussed",
  },
  loaders: ["MelonLoader", "Other", "None", "Unknown"],
  platforms: ["Windows", "Linux / Proton", "macOS", "Unknown"],
};
export const reportCategories = [
  "Broken functionality",
  "Incompatibility",
  "Missing dependencies",
  "Misleading information",
  "Malicious behavior",
  "Stolen content",
  "Spam",
  "Harassment",
  "Other",
] as const;

export const zipLimit = 250 * 1024 * 1024;
// Cloudflare refuses requests over 100 MB, so bigger files are sent in pieces of this size.
export const uploadPartSize = 50 * 1024 * 1024;
export const imageLimit = 12 * 1024 * 1024;
// Room for a full listing in a 3-byte script. deploy/windows/Caddyfile has to allow the same.
export const listingBodyLimit = 384 * 1024;
export const uuid = z.uuid();
export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, "Use 3 to 40 letters, digits, or hyphens.");
export const label = z.string().trim().min(2).max(100);
export const note = z.string().trim().min(5).max(8000);
export const version = z
  .string()
  .max(50)
  .refine(
    (v) => semver.valid(v) === v && !v.includes("+"),
    "Enter a semantic version such as 1.2.0.",
  );
export const tri = z.enum(["yes", "no", "unknown"]);
export const text = (max: number) => z.string().trim().max(max).default("");
export const safeUrl = z.url({ protocol: /^https$/ }).max(500);
export const compatibleVideo = z
  .string()
  .max(500)
  .refine((v) => !v || Boolean(videoEmbed(v)), "Enter a YouTube or Vimeo video URL.");
export const submissionDisclosure = z.enum([
  "none",
  "assisted",
  "primarily_generated",
  "entirely_generated",
]);

export function videoEmbed(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (["www.youtube.com", "youtube.com", "youtu.be"].includes(url.hostname)) {
      const id = url.hostname === "youtu.be" ? url.pathname.slice(1) : url.searchParams.get("v");
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id))
        return "https://www.youtube-nocookie.com/embed/" + id;
    }
    if (
      ["vimeo.com", "www.vimeo.com"].includes(url.hostname) &&
      /^\/\d{5,14}$/.test(url.pathname)
    ) {
      return "https://player.vimeo.com/video" + url.pathname;
    }
  } catch {
    return null;
  }
  return null;
}

export const dependency = z.object({
  target: z
    .string()
    .max(100)
    .regex(/^(?:[a-z0-9-]+\/[a-z0-9-]+|ts:[a-zA-Z0-9_-]+\/[a-zA-Z0-9_]+)$/),
  range: z
    .string()
    .min(1)
    .max(100)
    .refine((v) => Boolean(semver.validRange(v)), "Enter a SemVer version or range."),
  optional: z.boolean().default(false),
});

export function thunderstorePackageUrl(target: string) {
  const reference = /^ts:([A-Za-z0-9_-]+)\/([A-Za-z0-9_]+)$/.exec(target);
  return reference
    ? "https://thunderstore.io/c/gang-beasts/p/" + reference[1] + "/" + reference[2] + "/"
    : null;
}

export function thunderstoreIconUrl(target: string, range: string) {
  const reference = /^ts:([A-Za-z0-9_-]+)\/([A-Za-z0-9_]+)$/.exec(target);
  const lowest = reference && semver.minVersion(range);
  return lowest
    ? "https://gcdn.thunderstore.io/live/repository/icons/" +
        reference[1] +
        "-" +
        reference[2] +
        "-" +
        lowest.version +
        ".png"
    : undefined;
}

export function versionNeeded(range: string) {
  if (semver.valid(range)) return range;
  // validRange rewrites ^ and ~ into plain bounds.
  const bounds = semver.validRange(range);
  if (bounds === "*") return "any";
  const match = /^>=(\S+)(?: <(\S+?)(?:-0)?)?$/.exec(bounds ?? "");
  if (!match) return range;
  return match[1] + " or newer" + (match[2] ? ", below " + match[2] : "");
}

export const coverStyles = { inline: "Inline", background: "Background", both: "Both" } as const;

export const releaseData = z.object({
  title: text(100),
  summary: text(300),
  description: text(24000),
  installation: text(16000),
  changelog: text(12000),
  limitations: text(8000),
  tags: z.array(z.string().trim().min(1).max(30)).max(12).default([]),
  gameVersions: z.array(z.string().trim().min(1).max(32)).max(25).default([]),
  incompatibleVersions: z.array(z.string().trim().min(1).max(32)).max(25).default([]),
  loader: z.enum(["MelonLoader", "Other", "None", "Unknown"]).default("Unknown"),
  otherLoader: text(80),
  loaderVersion: text(50),
  cement: tri.default("unknown"),
  platforms: z
    .array(z.enum(["Windows", "Linux / Proton", "macOS", "Unknown"]))
    .max(4)
    .default([]),
  local: tri.default("unknown"),
  online: tri.default("unknown"),
  allPlayers: tri.default("unknown"),
  side: z.enum(["unknown", "client", "host", "both"]).default("unknown"),
  disclosure: z.union([submissionDisclosure, z.literal("undisclosed")]).default("undisclosed"),
  warnings: text(500),
  mapModes: text(250),
  playerCount: text(50),
  mapCredits: text(1000),
  source: z.union([safeUrl, z.literal("")]).default(""),
  video: compatibleVideo.default(""),
  coverImageId: uuid.nullable().default(null),
  backgroundImageId: uuid.nullable().default(null),
  coverStyle: z.enum(["inline", "background", "both"]).default("inline"),
  appearance: releaseAppearance,
  dependencies: z.array(dependency).max(100).default([]),
});
export type ReleaseData = z.infer<typeof releaseData>;
export function dependencyText(dependencies: ReleaseData["dependencies"]) {
  return dependencies
    .map((dep) => dep.target + " " + dep.range + (dep.optional ? " optional" : ""))
    .join("\n");
}
export type Category = keyof typeof categories;

// Build filters match the exact text, so a range or a note would never be found.
export const isBuildNumber = (value: string) => /^\d+(\.\d+)*$/.test(value);

export function releaseGaps(data: ReleaseData, category: Category) {
  const fields = [
    ["title", "a title", 3],
    ["summary", "a short summary", 10],
    ["description", "a useful description", 30],
    ["installation", "installation steps", 10],
    ["changelog", "a changelog", 5],
    ["limitations", "known limitations", 4],
  ] as const;
  const gaps = fields
    .filter(([key, , min]) => data[key].length < min)
    .map(([, label]) => label as string);
  if (category === "map") {
    if (!data.mapModes) gaps.push("supported map modes");
    if (!data.playerCount) gaps.push("a recommended player count");
    if (!data.mapCredits) gaps.push("map credits");
  }
  if (data.loader === "Other" && !data.otherLoader) gaps.push("the loader name");
  if (data.loaderVersion && !semver.validRange(data.loaderVersion))
    gaps.push("a valid minimum loader version or range");
  if (data.cement === "yes" && data.loader !== "MelonLoader") gaps.push("MelonLoader for CementGB");
  if (data.gameVersions.some((v) => data.incompatibleVersions.includes(v)))
    gaps.push("non-overlapping compatible and incompatible game versions");
  const odd = [...data.gameVersions, ...data.incompatibleVersions].filter((v) => !isBuildNumber(v));
  if (odd.length)
    gaps.push("plain build numbers such as 1.27 instead of “" + odd.join("”, “") + "”");
  return gaps;
}

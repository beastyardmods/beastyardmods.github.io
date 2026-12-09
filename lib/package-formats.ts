import semver from "semver";
import { dependency, safeUrl, version, type ReleaseData } from "./model";

export type ZipFormat = "legacy" | "mod" | "thunderstore";
export type BundleFormat = "beastyard" | "thunderstore";
export type Manifest = {
  name: string;
  version_number: string;
  description: string;
  website_url: string;
  dependencies: string[];
};
export type ArchiveMetadata = {
  rootConflicts?: string[];
  manifest?: Manifest;
  readme?: string;
  changelog?: string;
  iconKey?: string;
};
export type ArchiveInspection = ArchiveMetadata & {
  status: "processing" | "ready" | "failed";
  error?: string;
  thunderstoreCandidate?: ArchiveMetadata;
};
export type DraftArchive = {
  uploadId: string;
  key: string;
  format: ZipFormat;
  inspection: ArchiveInspection;
};
export const importLabels = {
  title: "Package title",
  version: "Release version",
  summary: "Summary",
  source: "Website",
  dependencies: "Dependencies",
  description: "Description from README",
  changelog: "Changelog",
  icon: "Package icon",
} as const;
export type ImportField = keyof typeof importLabels;

// Install guides quote Thunderstore's Team-Package-version.zip, so follow that pattern.
// Display names keep the capitals that the lowercase slugs lose.
export function downloadName(
  release: { author: string; namespace: string; slug: string; version: string | null },
  title: string,
  format?: BundleFormat,
) {
  const part = (name: string, fallback: string) => {
    const plain = name
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .replace(/[\s-]+/g, "_")
      .replace(/[^A-Za-z0-9_]/g, "")
      .replace(/^_+|_+$/g, "");
    return plain || fallback.replaceAll("-", "_");
  };
  const parts = [
    // Thunderstore team names have no spaces.
    part(release.author.replace(/\s+/g, ""), release.namespace),
    part(title, release.slug),
    release.version,
    format,
  ];
  return parts.filter(Boolean).join("-") + ".zip";
}

export function parsePin(ref: string) {
  const match =
    /^([A-Za-z0-9_-]+)-([A-Za-z0-9_]+)-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9.-]+)?)$/.exec(
      ref,
    );
  if (!match || !version.safeParse(match[3]).success) return null;
  const input = { target: "ts:" + match[1] + "/" + match[2], range: match[3], optional: false };
  return dependency.safeParse(input).success ? input : null;
}

export function importSuggestions(inspection: ArchiveInspection) {
  const m = inspection.manifest;
  if (!m || inspection.status !== "ready") return {};
  return {
    title: m.name.replaceAll("_", " ").trim().slice(0, 100),
    version: m.version_number,
    summary: m.description,
    source: safeUrl.safeParse(m.website_url).success ? m.website_url : "",
    dependencies: [
      ...new Map(
        m.dependencies.flatMap((ref) => {
          const pin = parsePin(ref);
          return pin ? [[pin.target + " " + pin.range, pin.target + " " + pin.range] as const] : [];
        }),
      ).values(),
    ].join("\n"),
    description: (inspection.readme ?? "").slice(0, 24000).replace(/[\uD800-\uDBFF]$/, ""),
    changelog: (inspection.changelog ?? "").slice(0, 12000).replace(/[\uD800-\uDBFF]$/, ""),
    icon: inspection.iconKey ?? "",
  };
}

export function thunderstoreOptions(
  data: ReleaseData,
  releaseVersion: string | null,
  hasIcon: boolean,
  conflicts: string[],
) {
  const issues: string[] = [];
  const pins: string[] = [];
  if (!hasIcon) issues.push("Add a package icon.");
  if (!releaseVersion || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(releaseVersion))
    issues.push("Use a three-part release version such as 1.2.0.");
  if (!data.summary.trim() || Array.from(data.summary).length > 250)
    issues.push("Use a summary of 1 to 250 characters.");
  if (conflicts.length)
    issues.push("Move or rename conflicting root files: " + conflicts.join(", ") + ".");
  for (const item of data.dependencies.filter((dep) => !dep.optional)) {
    if (
      !item.target.startsWith("ts:") ||
      !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(item.range) ||
      semver.valid(item.range) !== item.range
    ) {
      issues.push("Use an exact Thunderstore version for " + item.target + ".");
    } else pins.push(item.target.slice(3).replace("/", "-") + "-" + item.range);
  }
  if (pins.length > 50) issues.push("Use at most 50 required Thunderstore dependencies.");
  return { issues, pins };
}

export function bundleMetadata(
  data: ReleaseData,
  identity: { slug: string; namespace: string; version: string; category: string },
  format: BundleFormat,
  pins: string[],
) {
  const {
    title,
    summary,
    description,
    installation,
    changelog,
    limitations,
    source,
    dependencies,
    coverImageId,
    backgroundImageId,
    coverStyle,
    appearance,
    ...details
  } = data;
  const readme =
    [
      "# " + title.replace(/\r?\n/g, " "),
      description,
      "## Installation\n\n" +
        (format === "beastyard"
          ? "The mod files are in the bundled folder named mod. Use its contents with the steps below.\n\n"
          : "") +
        installation,
      "## Known limitations\n\n" + limitations,
      dependencies.length
        ? "## Dependencies\n\n" +
          dependencies
            .map((dep) => "- " + dep.target + " " + dep.range + (dep.optional ? " (optional)" : ""))
            .join("\n")
        : "",
      changelog ? "## Changes\n\n" + changelog : "",
    ]
      .filter(Boolean)
      .join("\n\n") + "\n";
  const manifest =
    format === "thunderstore"
      ? {
          name: identity.slug.replaceAll("-", "_"),
          version_number: identity.version,
          description: summary,
          website_url: source,
          dependencies: pins,
        }
      : {
          format: "beastyard-package",
          formatVersion: 1,
          game: "gang-beasts",
          ...identity,
          title,
          summary,
          source,
          dependencies,
          limitations,
          ...details,
        };
  return { readme, manifest };
}

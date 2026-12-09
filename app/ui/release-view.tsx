import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import {
  categories,
  disclosures,
  thunderstoreIconUrl,
  versionNeeded,
  videoEmbed,
  type Category,
  type ReleaseData,
} from "@/lib/model";
import type { ListingImage } from "@/lib/listing-fields";
import { appearanceForTheme, appearanceThemes, releasePalette } from "@/lib/release-appearance";
import { Avatar } from "./avatar";
import { DependencyIcon } from "./dependency-icon";
import { Gallery } from "./forms";
import { Empty, Markdown, WarningIcon } from "./release-display";

const tri: Record<string, string> = {
  yes: "Yes",
  no: "No",
  unknown: "Unknown",
  client: "Client",
  host: "Host",
  both: "Host and client",
};

export function ReleaseView({
  background,
  appearance,
  children,
  assetHost = "",
}: {
  background?: ListingImage;
  appearance: ReleaseData["appearance"];
  children: ReactNode;
  assetHost?: string;
}) {
  const selected = appearanceThemes.map((theme) => ({
    theme,
    colors: appearanceForTheme(appearance, theme),
  }));
  const customized = selected.filter((item) => Object.values(item.colors).some(Boolean));
  const tinted = selected
    .filter((item) => item.colors.tint)
    .map((item) => item.theme)
    .join(" ");
  const colors = customized.length
    ? (Object.fromEntries(
        customized.flatMap(({ theme, colors }) => {
          const { artwork, ...palette } = releasePalette(appearance, theme, Boolean(background));
          return Object.entries({ ...palette, tint: colors.tint ?? "transparent" }).map(
            ([key, value]) => ["--release-" + theme + "-" + key, value],
          );
        }),
      ) as CSSProperties)
    : undefined;
  return (
    <div
      className="release-view"
      data-custom-appearance={customized.map((item) => item.theme).join(" ") || undefined}
      data-surface-tint={tinted || undefined}
      style={colors}
    >
      {tinted && <div className="release-tint" aria-hidden="true" />}
      {background && (
        <div className="release-backdrop" aria-hidden="true">
          <img src={assetHost + "/api/media/" + background.id} alt="" />
        </div>
      )}
      {children}
    </div>
  );
}

export function ReleaseHeading({
  data,
  version,
  author,
  authorHref,
  authorAvatar,
  updated,
  trust,
  iconSrc,
  fallback,
  children,
  assetHost = "",
}: {
  data: ReleaseData;
  version: string | null;
  author: string;
  authorHref?: string;
  // Left out by editor previews; null means the author has no picture.
  authorAvatar?: string | null;
  updated?: string;
  trust?: string;
  iconSrc?: string | null;
  fallback?: ListingImage;
  children: ReactNode;
  assetHost?: string;
}) {
  return (
    <header
      className={
        "page-heading package-heading" + (trust === "verified" ? " package-heading-verified" : "")
      }
    >
      {data.disclosure === "entirely_generated" && (
        <div className="ai-banner">
          <p>
            <WarningIcon />
            Entirely AI-generated
          </p>
          <p>The creator says this was made completely with AI.</p>
        </div>
      )}
      <div className="package-identity">
        <div className="package-heading-art">
          {iconSrc ? (
            <img className="package-icon" src={iconSrc} alt="" width={256} height={256} />
          ) : fallback ? (
            <img
              className="package-art-image"
              src={assetHost + "/api/media/" + fallback.id}
              alt=""
            />
          ) : (
            <span className="package-art-empty" aria-hidden="true" />
          )}
        </div>
        <div>
          <h1>{data.title || "Untitled package"}</h1>
          <p className="heading-detail">
            By {authorAvatar !== undefined && <Avatar src={authorAvatar} name={author} />}
            {authorHref ? (
              <Link className="link-meta" href={authorHref}>
                {author}
              </Link>
            ) : (
              author
            )}
            {version && " · v" + version}
            {updated && " · Updated " + updated}
          </p>
          {data.summary && <p className="package-summary">{data.summary}</p>}
          {(data.disclosure === "assisted" || data.disclosure === "primarily_generated") && (
            <p className="status ai-partial">{disclosures[data.disclosure]}</p>
          )}
        </div>
      </div>
      <div className="package-downloads">{children}</div>
    </header>
  );
}

export function ReleaseCategory({ category, href }: { category: Category; href?: string }) {
  return (
    <p>
      {href ? (
        <Link className="link-meta link-with-glyph" href={href}>
          <span className="action-glyph glyph-back" aria-hidden="true">
            ←
          </span>
          {categories[category]}
        </Link>
      ) : (
        categories[category]
      )}
    </p>
  );
}

export function ReleaseCompatibilitySummary({ data, href }: { data: ReleaseData; href?: string }) {
  return (
    <p className="small compatibility-line">
      {href ? (
        <a className="link-meta" href={href}>
          Compatibility
        </a>
      ) : (
        "Compatibility"
      )}{" "}
      ·{" "}
      {data.gameVersions.length
        ? "Gang Beasts " +
          data.gameVersions.slice(0, 3).join(", ") +
          (data.gameVersions.length > 3 ? " and more" : "")
        : "Game build unknown"}{" "}
      ·{" "}
      {data.loader === "Other"
        ? data.otherLoader
        : data.loader === "Unknown"
          ? "Loader unknown"
          : data.loader}
    </p>
  );
}

export function ReleaseCompatibility({
  data,
  id,
  installation,
}: {
  data: ReleaseData;
  id: string;
  installation: ReactNode;
}) {
  return (
    <div id={id} className="panel release-compatibility">
      <h2>Compatibility</h2>
      <p className="small">What the author says works with this version.</p>
      <dl className="fact-list">
        <dt>Gang Beasts builds</dt>
        <dd>{data.gameVersions.join(", ") || "Unknown"}</dd>
        {data.incompatibleVersions.length > 0 && (
          <>
            <dt>Known incompatible</dt>
            <dd>{data.incompatibleVersions.join(", ")}</dd>
          </>
        )}
        <dt>Loader</dt>
        <dd>
          {data.loader === "Other" ? data.otherLoader : data.loader}
          {data.loaderVersion && " " + data.loaderVersion}
        </dd>
        <dt>CementGB required</dt>
        <dd>{tri[data.cement]}</dd>
        <dt>Platforms</dt>
        <dd>{data.platforms.join(", ") || "Unknown"}</dd>
        <dt>Local games</dt>
        <dd>{tri[data.local]}</dd>
        <dt>Online multiplayer</dt>
        <dd>{tri[data.online]}</dd>
        {data.online !== "no" && (
          <>
            <dt>Installation side</dt>
            <dd>{tri[data.side]}</dd>
            <dt>All players need it</dt>
            <dd>{tri[data.allPlayers]}</dd>
          </>
        )}
        <dt>AI disclosure</dt>
        <dd>{disclosures[data.disclosure]}</dd>
      </dl>
      {installation}
    </div>
  );
}

export function ReleaseOverview({
  data,
  category,
  cover,
  screenshotsHref,
  showScreenshots,
  children,
  assetHost = "",
}: {
  data: ReleaseData;
  category: Category;
  cover?: ListingImage;
  screenshotsHref?: string;
  showScreenshots?: () => void;
  children?: ReactNode;
  assetHost?: string;
}) {
  const image = cover && (
    <img src={assetHost + "/api/media/" + cover.id} alt={cover.caption || "Cover screenshot"} />
  );
  const hasOverview = Boolean(
    data.description || data.source || data.warnings || category === "map",
  );
  return (
    <>
      {image && data.coverStyle !== "background" && (
        <figure className="package-cover">
          {screenshotsHref ? (
            <Link href={screenshotsHref}>{image}</Link>
          ) : (
            <button type="button" aria-label="View screenshots" onClick={showScreenshots}>
              {image}
            </button>
          )}
        </figure>
      )}
      {hasOverview && (
        <div className="panel release-reading release-document">
          <Markdown>{data.description}</Markdown>
          {data.source && (
            <p>
              <a className="link-with-glyph" href={data.source} rel="ugc noopener noreferrer">
                Source repository
                <span className="action-glyph glyph-external" aria-hidden="true">
                  ↗
                </span>
              </a>
            </p>
          )}
          {data.warnings && <p className="form-error">Content warning: {data.warnings}</p>}
          {category === "map" && (
            <dl className="fact-list release-map-facts">
              <dt>Supported modes</dt>
              <dd>{data.mapModes}</dd>
              <dt>Players</dt>
              <dd>{data.playerCount}</dd>
              <dt>Credits</dt>
              <dd>{data.mapCredits && <Markdown>{data.mapCredits}</Markdown>}</dd>
            </dl>
          )}
        </div>
      )}
      {children}
    </>
  );
}

export function ReleaseInstallation({ data }: { data: ReleaseData }) {
  return (
    <div className="panel release-reading release-document">
      <h2>Installation</h2>
      <Markdown>{data.installation}</Markdown>
      <p>
        <Link href="/guides">Gang Beasts setup guides</Link>
      </p>
      <h3>Known limitations</h3>
      <Markdown>{data.limitations}</Markdown>
    </div>
  );
}

export function ReleaseChangelog({ data, version }: { data: ReleaseData; version: string | null }) {
  return (
    <div className="panel release-reading release-document">
      <h2>{version ? "Changes in v" + version : "Changelog"}</h2>
      <Markdown>{data.changelog}</Markdown>
    </div>
  );
}

export function ReleaseScreenshots({
  data,
  images,
  preview = false,
  assetHost = "",
}: {
  data: ReleaseData;
  images: ListingImage[];
  preview?: boolean;
  assetHost?: string;
}) {
  const embed = data.video ? videoEmbed(data.video) : null;
  const youtubeId = embed?.startsWith("https://www.youtube-nocookie.com/embed/")
    ? embed.split("/").at(-1)
    : null;
  return (
    <div className="panel">
      <h2>Screenshots</h2>
      <Gallery items={images} assetHost={assetHost} />
      {embed && (
        <>
          <h3>Video preview</h3>
          {preview ? (
            <p className="muted">Video available on the public listing.</p>
          ) : (
            <>
              <iframe
                className="video"
                src={embed}
                loading="lazy"
                title={data.title + " video preview"}
                sandbox="allow-scripts allow-same-origin allow-presentation"
                referrerPolicy={youtubeId ? "strict-origin-when-cross-origin" : "no-referrer"}
                allowFullScreen
              />
              {youtubeId && (
                <p>
                  <a
                    className="link-with-glyph"
                    href={"https://www.youtube.com/watch?v=" + youtubeId}
                  >
                    Watch on YouTube
                    <span className="action-glyph glyph-external" aria-hidden="true">
                      ↗
                    </span>
                  </a>
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

type DependencyDetails = {
  href?: string;
  title?: string;
  author?: string;
  summary?: string;
  icon?: string;
  problem?: string;
};

export function DeclaredDependencies({
  data,
  display,
  children,
}: {
  data: ReleaseData;
  display?: (dep: ReleaseData["dependencies"][number]) => DependencyDetails;
  children?: ReactNode;
}) {
  if (!data.dependencies.length) return <Empty title="No declared dependencies" />;
  return (
    <div className="panel">
      <h2>Declared dependencies</h2>
      <ul className="dependency-list">
        {data.dependencies.map((dep, index) => {
          const external = dep.target.startsWith("ts:");
          const [owner, name] = dep.target.replace(/^ts:/, "").split("/");
          const info = display?.(dep) ?? {};
          const title = info.title ?? (external ? name.replaceAll("_", " ") : name);
          return (
            <li key={dep.target + "-" + index}>
              <DependencyIcon
                name={title}
                src={info.icon ?? thunderstoreIconUrl(dep.target, dep.range)}
              />
              <div>
                <p>
                  <strong>{info.href ? <Link href={info.href}>{title}</Link> : title}</strong>{" "}
                  <span className="muted">by {info.author ?? owner}</span>
                </p>
                {info.summary && <p>{info.summary}</p>}
                <p className="small">
                  Version <b>{versionNeeded(dep.range)}</b>
                  {external && " · from Thunderstore"}
                  {info.problem && <span className="form-error"> · {info.problem}</span>}
                </p>
              </div>
              <span className="small dependency-need">
                {dep.optional ? "Optional" : "Required"}
              </span>
            </li>
          );
        })}
      </ul>
      {children}
    </div>
  );
}

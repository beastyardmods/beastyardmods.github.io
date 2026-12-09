import Link from "next/link";
import type { ReactNode } from "react";
import { hrefMod } from "@/lib/catalog-links";
import type { CatalogCard } from "@/lib/pages-catalog";
import { categories } from "@/lib/model";
import { DownloadStat, RatingStat, Status, WarningIcon } from "./release-display";
export { ReportForm } from "./report-form";
export {
  DownloadStat,
  RatingStat,
  Status,
  Markdown,
  Empty,
  number,
  downloadCount,
} from "./release-display";

export function date(value: Date | string | null | undefined) {
  return value
    ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(value),
      )
    : "Unknown";
}
export function bytes(value: string | null) {
  if (!value) return "Unknown";
  const n = Number(value);
  return n >= 1024 * 1024
    ? (n / (1024 * 1024)).toFixed(1) + " MB"
    : Math.max(1, Math.round(n / 1024)) + " KB";
}

export function Heading({
  title,
  kicker,
  detail,
  children,
}: {
  title: string;
  kicker?: string;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      {kicker && <p className="kicker">{kicker}</p>}
      <div className="row apart wrap">
        <h1>{title}</h1>
        {children}
      </div>
      {detail && <p className="heading-detail">{detail}</p>}
    </div>
  );
}

export function Section({
  title,
  href,
  label,
  children,
}: {
  title: string;
  href?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head row apart">
        <h2>{title}</h2>
        {href && <Link href={href}>{label ?? "View all"}</Link>}
      </div>
      {children}
    </section>
  );
}
export function CategoryLinks({ active = "" }: { active?: string }) {
  return (
    <nav className="category-nav" aria-label="Package categories">
      <Link aria-current={!active ? "page" : undefined} href="/browse">
        All mods
      </Link>
      {Object.entries(categories).map(([key, name]) => (
        <Link
          key={key}
          href={key === "map" ? "/maps" : "/browse?category=" + key}
          aria-current={active === key ? "page" : undefined}
        >
          {name}
        </Link>
      ))}
    </nav>
  );
}
function PackageArt({
  releaseId,
  icon,
  image,
  assetHost,
}: {
  releaseId: string;
  icon: boolean;
  image?: string | null;
  assetHost: string;
}) {
  return icon ? (
    <img
      className="package-icon"
      src={assetHost + "/api/release-icons/" + releaseId}
      alt=""
      width={256}
      height={256}
      loading="lazy"
    />
  ) : (
    <img
      className="package-art-image"
      src={assetHost + "/api/media/" + image}
      alt=""
      loading="lazy"
    />
  );
}
export function ModCard({
  mod,
  layout = "grid",
  iconOnly = false,
  assetHost = "",
}: {
  mod: CatalogCard;
  layout?: "grid" | "list";
  iconOnly?: boolean;
  assetHost?: string;
}) {
  const href = hrefMod(mod);
  const image = iconOnly ? null : mod.image;
  return (
    <article className={"mod-card " + (layout === "list" ? "mod-row" : "")}>
      {(mod.icon || image) && (
        <div className="mod-art">
          <PackageArt
            releaseId={mod.release_id}
            icon={mod.icon}
            image={image}
            assetHost={assetHost}
          />
        </div>
      )}
      <div className="mod-card-content">
        <div className="row apart wrap">
          <p className="kicker">{categories[mod.category]}</p>
          <Status value={mod.trust} />
        </div>
        <h3>
          <Link href={href}>{mod.data.title}</Link>
        </h3>
        <p className="byline">
          By{" "}
          <Link
            className="link-meta"
            href={(mod.personal ? "/creators/" : "/teams/") + mod.namespace}
          >
            {mod.creator}
          </Link>
        </p>
        {mod.data.disclosure === "entirely_generated" && (
          <p className="ai-flag">
            <WarningIcon />
            Entirely AI-generated
          </p>
        )}
        <p className="mod-summary">{mod.data.summary}</p>
        <div className="mod-meta">
          <span>v{mod.version}</span>
          <DownloadStat count={mod.downloads} />
          {mod.review_count > 0 && mod.rating !== null && (
            <RatingStat rating={mod.rating} reviewCount={mod.review_count} />
          )}
        </div>
      </div>
    </article>
  );
}
export function ModList({
  mods,
  layout = "grid",
  iconOnly = false,
  assetHost = "",
}: {
  mods: CatalogCard[];
  layout?: "grid" | "list";
  iconOnly?: boolean;
  assetHost?: string;
}) {
  return (
    <div className={layout === "list" ? "mod-list" : "mod-grid"}>
      {mods.map((mod) => (
        <ModCard key={mod.id} mod={mod} layout={layout} iconOnly={iconOnly} assetHost={assetHost} />
      ))}
    </div>
  );
}

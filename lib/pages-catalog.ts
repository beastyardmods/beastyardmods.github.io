import { browse, homeGallery, selectMod, shelf, type Mod } from "./catalog";
import { one, rows } from "./db";
import { Problem } from "./errors";
import { releaseGallery } from "./listing-media";
import { releaseData } from "./model";
import { resolvePack } from "./modpacks";
import type { BundleFormat } from "./package-formats";

function card(mod: Mod) {
  const {
    id,
    slug,
    namespace,
    creator,
    personal,
    category,
    release_id,
    version,
    trust,
    featured_at,
    downloads,
    rating,
    review_count,
    image,
    icon,
  } = mod;
  return {
    id,
    slug,
    namespace,
    creator,
    personal,
    category,
    release_id,
    version,
    trust,
    featured_at,
    downloads,
    rating,
    review_count,
    image,
    icon,
    data: {
      title: mod.data.title,
      summary: mod.data.summary,
      disclosure: mod.data.disclosure,
    },
  };
}

export type CatalogCard = ReturnType<typeof card>;

export async function latestAnnouncement(): Promise<{ id: string; title: string } | null> {
  const latest = await one<{ id: string; title: string }>(
    "SELECT id,title FROM announcements WHERE withdrawn_at IS NULL ORDER BY published_at DESC LIMIT 1",
  );
  return latest ?? null;
}

export async function pagesHome() {
  const [featured, maps, verified, popular, updated, favorites, fresh, announcements, gallery] =
    await Promise.all([
      shelf("featured", 3),
      shelf("maps", 4),
      shelf("verified", 4),
      shelf("popular", 4),
      shelf("updated", 4),
      shelf("favorites", 4),
      shelf("new", 6),
      rows<{ id: string; title: string; published_at: Date }>(
        "SELECT id,title,published_at FROM announcements WHERE withdrawn_at IS NULL ORDER BY published_at DESC LIMIT 4",
      ),
      homeGallery(),
    ]);
  return {
    featured: featured.map(card),
    maps: maps.map(card),
    verified: verified.map(card),
    popular: popular.map(card),
    updated: updated.map(card),
    favorites: favorites.map(card),
    fresh: fresh.map(card),
    announcements,
    gallery,
  };
}

export async function pagesBrowse(params: URLSearchParams) {
  const { result, ...pagination } = await browse(Object.fromEntries(params));
  return { ...pagination, result: result.map(card) };
}

export async function pagesListing(params: URLSearchParams) {
  const namespace = params.get("namespace")?.slice(0, 40);
  const slug = params.get("slug")?.slice(0, 40);
  const version = params.get("version")?.slice(0, 40);
  const mod = await one<Mod>(selectMod + " WHERE c.namespace=$1 AND c.slug=$2", [namespace, slug]);
  if (!mod) throw new Problem(404, "This package is unavailable.");
  const entry = await one<{
    id: string;
    version: string;
    trust: string;
    published_at: Date;
    byte_size: string | null;
    data: unknown;
    icon: boolean;
    avatar: boolean;
    download: boolean;
    modFiles: boolean;
  }>(
    `SELECT r.id,r.version,v.trust,r.published_at,coalesce(r.delivered_byte_size,r.byte_size) AS byte_size,r.data,
      r.icon_key IS NOT NULL AS icon,r.delivery_key IS NOT NULL AS download,
      EXISTS(SELECT 1 FROM profiles p WHERE c.personal AND p.handle=c.namespace AND p.avatar_upload_id IS NOT NULL AND p.deleted_at IS NULL) AS avatar,r.delivered_byte_size IS NOT NULL AS "modFiles"
    FROM releases r JOIN release_trust v ON v.id=r.id JOIN public_catalog c ON c.id=r.package_id
    WHERE r.package_id=$1 AND r.state='published'
      AND (CASE WHEN $2::text IS NULL THEN r.id=c.release_id ELSE r.version=$2 END)`,
    [mod.id, version || null],
  );
  if (!entry) throw new Problem(404, "This release is unavailable.");
  const data = releaseData.parse(entry.data);
  const [images, bundles, versions, pack] = await Promise.all([
    releaseGallery(entry.id),
    rows<{ format: BundleFormat; byte_size: string }>(
      "SELECT format,byte_size FROM release_bundles WHERE release_id=$1 ORDER BY format",
      [entry.id],
    ),
    rows<{
      id: string;
      version: string;
      trust: string;
      published_at: Date;
      byte_size: string | null;
      download: boolean;
    }>(
      `
      SELECT r.id,r.version,v.trust,r.published_at,coalesce(r.delivered_byte_size,r.byte_size) AS byte_size,r.delivery_key IS NOT NULL AS download
      FROM releases r JOIN release_trust v ON v.id=r.id JOIN packages p ON p.id=r.package_id
      WHERE r.package_id=$1 AND r.state='published' AND p.hidden_at IS NULL ORDER BY r.published_at DESC,r.id LIMIT 100`,
      [mod.id],
    ),
    mod.category === "modpack" && !mod.deprecated_at ? resolvePack(data.dependencies) : null,
  ]);
  return {
    mod: card(mod),
    entry: { ...entry, data },
    images,
    bundles,
    versions,
    exportable: pack?.ok === true,
  };
}

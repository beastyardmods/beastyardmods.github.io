import { one, rows, type Connection } from "./db";
import { categories, filters, type Category, type ReleaseData } from "./model";
import { pick } from "./catalog-links";

export type Query = Record<string, string | string[] | undefined>;
export type Mod = {
  id: string;
  slug: string;
  team_id: string;
  namespace: string;
  creator: string;
  personal: boolean;
  category: Category;
  release_id: string;
  version: string;
  data: ReleaseData;
  trust: string;
  featured_at: Date | null;
  deprecated_at: Date | null;
  published_at: Date;
  first_published: Date;
  downloads: number;
  weekly: number;
  monthly: number;
  rating: number | null;
  review_count: number;
  favorite_count: number;
  discussion_count: number;
  byte_size: string | null;
  image: string | null;
  icon: boolean;
};

const imageId =
  "(SELECT u.id FROM release_gallery u WHERE u.release_id=c.release_id ORDER BY ((u.id::text=c.data->>'coverImageId') IS TRUE) DESC,u.gallery_position NULLS LAST,u.created_at,u.id LIMIT 1)";
const images =
  imageId +
  " AS image, EXISTS(SELECT 1 FROM releases icon WHERE icon.id=c.release_id AND icon.icon_key IS NOT NULL) AS icon";
export const selectMod = "SELECT c.*," + images + " FROM public_catalog c";
export { hrefMod, pick } from "./catalog-links";
const sortSql: Record<string, string> = {
  relevance: "match DESC, quality DESC",
  downloads: "c.downloads DESC",
  new: "c.first_published DESC",
  updated: "c.published_at DESC",
  rated: "rating_score DESC,c.review_count DESC",
  trending: "c.weekly::float / greatest(1,c.monthly) * ln(1+c.weekly) DESC, quality DESC",
  week: "c.weekly DESC",
  month: "c.monthly DESC",
  verified: "(CASE WHEN c.trust='verified' THEN c.recorded_at END) DESC NULLS LAST",
  discussed: "c.discussion_count DESC",
};
const rating = "((coalesce(c.rating,3)*c.review_count+15.0)/(c.review_count+5))";
const quality =
  "((CASE c.trust WHEN 'verified' THEN 3 WHEN 'community_tested' THEN 1.5 WHEN 'needs_attention' THEN -3 WHEN 'broken' THEN -10 WHEN 'deprecated' THEN -12 WHEN 'outdated' THEN -1 ELSE 0 END) + ln(1+c.weekly)*0.5 + ln(1+c.favorite_count)*0.25 + " +
  rating +
  " + (CASE WHEN c.published_at > now()-interval '90 days' THEN 0.5 ELSE 0 END))";

export async function browse(params: Query, conn?: Connection) {
  const args: unknown[] = [];
  const clauses: string[] = [];
  const arg = (value: unknown) => "$" + args.push(value);
  const q = pick(params.q).trim().slice(0, 100);
  const words = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 10) ?? [];
  let rank = "0";
  if (q) {
    const value = arg(q);
    const pattern = arg("%" + q.replace(/[\\%_]/g, "\\$&") + "%");
    const vector = words.length
      ? "to_tsquery('simple'," + arg(words.map((w) => w + ":*").join(" & ")) + ")"
      : "plainto_tsquery('simple'," + value + ")";
    clauses.push(
      "(s.document @@ " +
        vector +
        " OR s.searchable ILIKE " +
        pattern +
        " OR s.name % " +
        value +
        " OR " +
        value +
        " <% s.searchable)",
    );
    rank =
      "(CASE WHEN lower(s.name)=lower(" +
      value +
      ") THEN 6 WHEN s.name ILIKE " +
      pattern +
      " THEN 3 ELSE 0 END + ts_rank_cd(s.document," +
      vector +
      ") + greatest(similarity(s.name," +
      value +
      "),word_similarity(" +
      value +
      ",s.searchable)))";
  }
  const category = pick(params.category);
  if (Object.hasOwn(categories, category)) clauses.push("c.category=" + arg(category));
  if (pick(params.verified) === "1") clauses.push("c.trust='verified'");
  const game = pick(params.game).trim().slice(0, 32);
  if (game) {
    const value = arg(game);
    clauses.push("(c.data->'gameVersions') ? " + value);
    if (pick(params.verified) === "1") {
      clauses.push(
        "(SELECT evidence.game_version FROM verification_evidence evidence WHERE evidence.release_id=c.release_id ORDER BY evidence.recorded_at DESC,evidence.id DESC LIMIT 1)=" +
          value,
      );
    }
  }
  for (const [key, field, allowed] of [
    ["loader", "loader", filters.loaders],
    ["online", "online", ["yes", "no", "unknown"]],
    ["side", "side", ["client", "host", "both", "unknown"]],
    [
      "disclosure",
      "disclosure",
      ["none", "assisted", "primarily_generated", "entirely_generated", "undisclosed"],
    ],
  ] as const) {
    const value = pick(params[key]);
    if ((allowed as readonly string[]).includes(value)) {
      clauses.push("(c.data->>'" + field + "')=" + arg(value));
      if (key === "side") clauses.push("(c.data->>'online') IS DISTINCT FROM 'no'");
    }
  }
  if (pick(params.hideAi) === "1")
    clauses.push(
      "coalesce(c.data->>'disclosure','undisclosed') NOT IN ('primarily_generated','entirely_generated')",
    );
  const platform = pick(params.platform);
  if (filters.platforms.includes(platform))
    clauses.push("(c.data->'platforms') ? " + arg(platform));
  if (pick(params.maintenance) === "maintained")
    clauses.push("c.trust NOT IN ('outdated','deprecated','broken')");
  if (pick(params.maintenance) === "deprecated") clauses.push("c.deprecated_at IS NOT NULL");
  if (pick(params.maintenance) === "outdated") clauses.push("c.trust='outdated'");
  if (pick(params.warnings) === "hide") clauses.push("coalesce(c.data->>'warnings','')=''");
  if (pick(params.warnings) === "show") clauses.push("coalesce(c.data->>'warnings','')<>''");
  const dep = pick(params.dependency).trim().slice(0, 100);
  if (dep)
    clauses.push(
      "EXISTS(SELECT 1 FROM jsonb_array_elements(c.data->'dependencies') dep WHERE dep->>'target'=" +
        arg(dep) +
        " AND dep->>'optional'='false')",
    );
  for (const [key, field] of [
    ["released", "first_published"],
    ["updated", "published_at"],
  ] as const) {
    const days = Number(pick(params[key]));
    if ([7, 30, 90, 365].includes(days))
      clauses.push("c." + field + ">=now()-make_interval(days=>" + arg(days) + "::integer)");
  }
  const view: "list" | "grid" = pick(params.view) === "list" ? "list" : "grid";
  const index = Math.max(1, Math.min(100000, Math.floor(Number(pick(params.page)) || 1)));
  const pageSize = 18;
  const key = pick(params.sort) || "relevance";
  const order = Object.hasOwn(sortSql, key) ? sortSql[key] : sortSql.relevance;
  const from =
    " FROM public_catalog c JOIN catalog_search s ON s.package_id=c.id" +
    (clauses.length ? " WHERE " + clauses.join(" AND ") : "");
  const countArgs = [...args];
  const limit = arg(pageSize);
  const withOffset = arg((index - 1) * pageSize);
  const [result, total] = await Promise.all([
    rows<Mod>(
      "SELECT c.*," +
        images +
        "," +
        rank +
        " AS match," +
        quality +
        " AS quality," +
        rating +
        " AS rating_score" +
        from +
        " ORDER BY " +
        order +
        ",c.published_at DESC,c.id LIMIT " +
        limit +
        " OFFSET " +
        withOffset,
      args,
      conn,
    ),
    one<{ count: number }>("SELECT count(*)::int AS count" + from, countArgs, conn),
  ]);
  return { result, total: total?.count ?? 0, index, pageSize, view, q };
}

const shelves = {
  featured:
    "WHERE c.featured_at IS NOT NULL AND c.category<>'map' AND c.deprecated_at IS NULL ORDER BY c.featured_at DESC",
  maps: "WHERE c.category='map' AND c.deprecated_at IS NULL ORDER BY c.featured_at DESC NULLS LAST,c.published_at DESC",
  verified: "WHERE c.trust='verified' ORDER BY c.recorded_at DESC",
  popular: "WHERE c.weekly>0 ORDER BY c.weekly DESC,c.published_at DESC",
  updated: "WHERE c.published_at>c.first_published ORDER BY c.published_at DESC",
  favorites:
    "WHERE c.review_count>=3 AND c.favorite_count>0 ORDER BY " +
    rating +
    " DESC,c.favorite_count DESC",
  new: "ORDER BY c.first_published DESC",
} as const;
export async function shelf(key: keyof typeof shelves, limit: number) {
  return rows<Mod>(selectMod + " " + shelves[key] + " LIMIT $1", [limit]);
}

export async function homeGallery(conn?: Connection) {
  const images = await rows<{ id: string }>(
    `SELECT g.id FROM public_catalog c
    JOIN release_gallery g ON g.release_id=c.release_id
    WHERE g.delivery_key IS NOT NULL
    ORDER BY random() LIMIT 24`,
    [],
    conn,
  );
  return images.map((image) => image.id);
}

export async function suggestions(q: string, user?: string) {
  if (!q)
    return user
      ? rows<{ title: string; href: string }>(
          "SELECT query AS title,'/browse?q=' || replace(query,' ','%20') AS href FROM search_history WHERE profile_id=$1 ORDER BY searched_at DESC LIMIT 6",
          [user],
        ).then((items) =>
          items.map((item) => ({ ...item, href: "/browse?q=" + encodeURIComponent(item.title) })),
        )
      : [];
  const results = await rows<{ title: string; href: string }>(
    "SELECT s.name AS title, '/mods/' || t.slug || '/' || p.slug AS href FROM catalog_search s JOIN packages p ON p.id=s.package_id JOIN teams t ON t.id=p.team_id JOIN releases r ON r.id=s.release_id WHERE p.hidden_at IS NULL AND r.state='published' AND (s.name ILIKE $2 OR s.name % $1) ORDER BY (lower(s.name)=lower($1)) DESC,(s.name ILIKE $3) DESC,similarity(s.name,$1) DESC,s.name LIMIT 6",
    [q, "%" + q.replace(/[\\%_]/g, "\\$&") + "%", q.replace(/[\\%_]/g, "\\$&") + "%"],
  );
  return results;
}

import { viewer } from "@/lib/auth";
import { browse, pick, type Query } from "@/lib/catalog";
import { one } from "@/lib/db";
import { BrowseView } from "./browse-view";

export async function BrowsePage({ query, maps = false }: { query: Query; maps?: boolean }) {
  const { profile } = await viewer();
  const saved = profile
    ? await one<{ browse_view: string }>(
        "SELECT browse_view FROM preferences WHERE profile_id=$1",
        [profile.id],
      )
    : null;
  const params: Query = {
    ...query,
    view: pick(query.view) || saved?.browse_view,
    category: maps ? "map" : query.category,
  };
  const result = await browse(params);
  return <BrowseView result={result} params={params} profile={Boolean(profile)} maps={maps} />;
}

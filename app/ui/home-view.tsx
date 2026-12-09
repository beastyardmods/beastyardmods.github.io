import Link from "next/link";
import type { pagesHome } from "@/lib/pages-catalog";
import { SiteSearch } from "./forms";
import { CategoryLinks, date, Empty, ModList, Section } from "./present";
import { HomeGallery } from "./home-gallery";

export function HomeView({
  content,
  profile = false,
  assetHost = "",
}: {
  content: Awaited<ReturnType<typeof pagesHome>>;
  profile?: boolean;
  assetHost?: string;
}) {
  const { featured, maps, verified, popular, updated, favorites, fresh, announcements, gallery } =
    content;
  const curatedMaps = maps.filter((map) => map.featured_at);
  // A mod appears in one row only: the first that has it, except that featured maps go with maps.
  const placed = new Set(curatedMaps.map((map) => map.id));
  const unplaced = (mods: typeof featured) => {
    const rest = mods.filter((mod) => !placed.has(mod.id));
    for (const mod of rest) placed.add(mod.id);
    return rest;
  };
  const rows = {
    featured: unplaced(featured),
    maps: curatedMaps.length ? curatedMaps : unplaced(maps),
    verified: unplaced(verified),
    popular: unplaced(popular),
    updated: unplaced(updated),
    favorites: unplaced(favorites),
    fresh: unplaced(fresh),
  };
  return (
    <div className="home">
      <section className="hero">
        <div className="hero-copy">
          <h1>
            Gang Beasts mods, with <span>quality.</span>
          </h1>
          <p>Easily find and download maps and mods specifically catered towards Gang Beasts.</p>
          <SiteSearch signedIn={profile} large assetHost={assetHost} />
        </div>
        <HomeGallery images={gallery} assetHost={assetHost} />
      </section>
      <CategoryLinks />
      {rows.featured.length > 0 && (
        <Section title="Featured mods" href="/browse">
          <ModList mods={rows.featured} iconOnly assetHost={assetHost} />
        </Section>
      )}
      {rows.maps.length > 0 && (
        <Section
          title={curatedMaps.length ? "Featured maps" : "Custom maps"}
          href="/maps"
          label="Browse maps"
        >
          <ModList mods={rows.maps} iconOnly assetHost={assetHost} />
        </Section>
      )}
      {rows.verified.length > 0 && (
        <Section title="Recently verified" href="/browse?verified=1&sort=verified">
          <ModList mods={rows.verified} layout="list" iconOnly assetHost={assetHost} />
        </Section>
      )}
      {rows.popular.length > 0 && (
        <Section title="Popular this week" href="/browse?sort=week">
          <ModList mods={rows.popular} layout="list" iconOnly assetHost={assetHost} />
        </Section>
      )}
      {rows.updated.length > 0 && (
        <Section title="Recently updated" href="/browse?sort=updated">
          <ModList mods={rows.updated} layout="list" iconOnly assetHost={assetHost} />
        </Section>
      )}
      {rows.favorites.length > 0 && (
        <Section title="Community favorites" href="/browse?sort=rated">
          <ModList mods={rows.favorites} iconOnly assetHost={assetHost} />
        </Section>
      )}
      {rows.fresh.length > 0 && (
        <Section title="New releases" href="/browse?sort=new">
          <ModList mods={rows.fresh} layout="list" iconOnly assetHost={assetHost} />
        </Section>
      )}
      {fresh.length === 0 && (
        <div className="home-start">
          <Empty title="The yard is open for submissions">
            <p>Approved mods and maps will appear here. Have a release ready?</p>
            <Link className="button primary" href="/studio">
              Submit a mod
            </Link>
          </Empty>
          <div className="start-guide">
            <h2>Set up Gang Beasts mods</h2>
            <p>
              How to get MelonLoader and CementGB working, and what to check before adding a map.
            </p>
            <Link href="/guides">Read the setup guide</Link>
          </div>
        </div>
      )}
      {announcements.length > 0 && (
        <Section title="Announcements" href="/announcements">
          <ul className="plain-list">
            {announcements.map((item) => (
              <li key={item.id}>
                <Link href={"/announcements/" + item.id}>{item.title}</Link>
                <time>{date(item.published_at)}</time>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

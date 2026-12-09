import Link from "next/link";
import type { FormEvent } from "react";
import type { browse, Query } from "@/lib/catalog";
import type { CatalogCard } from "@/lib/pages-catalog";
import { pick } from "@/lib/catalog-links";
import { categories, disclosures, filters } from "@/lib/model";
import { ActionForm, SiteSearch } from "./forms";
import { CategoryLinks, Empty, Heading, ModList, number } from "./present";

const tri = { yes: "Yes", no: "No", unknown: "Unknown" };
const days = { "7": "Past 7 days", "30": "Past 30 days", "90": "Past 90 days", "365": "Past year" };
function Options({ values }: { values: Record<string, string> | string[] }) {
  const items = Array.isArray(values) ? values.map((v) => [v, v]) : Object.entries(values);
  return items.map(([id, label]) => (
    <option key={id} value={id}>
      {label}
    </option>
  ));
}
export function BrowseView({
  result,
  params,
  profile = false,
  maps = false,
  assetHost = "",
  onFilter,
}: {
  result: Omit<Awaited<ReturnType<typeof browse>>, "result"> & { result: CatalogCard[] };
  params: Query;
  profile?: boolean;
  maps?: boolean;
  assetHost?: string;
  onFilter?: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const path = maps ? "/maps" : "/browse";
  const category = pick(params.category);
  const link = (patch: Record<string, string>) => {
    const values = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, ...patch }))
      if (pick(value)) values.set(key, pick(value));
    const qs = values.toString();
    return path + (qs ? "?" + qs : "");
  };
  const advanced = [
    "game",
    "loader",
    "platform",
    "online",
    "side",
    "maintenance",
    "disclosure",
    "released",
    "updated",
    "dependency",
    "warnings",
  ];
  return (
    <>
      <Heading title={maps ? "Custom maps" : "Browse mods"} />
      <SiteSearch
        key={result.q}
        initial={result.q}
        path={path}
        signedIn={profile}
        assetHost={assetHost}
      />
      <CategoryLinks active={category} />
      <div className="browse-shell">
        <form className="filters panel" action={path} onSubmit={onFilter}>
          <h2>Filters</h2>
          <input type="hidden" name="q" value={result.q} />
          <input type="hidden" name="view" value={result.view} />
          {maps ? (
            <input type="hidden" name="category" value="map" />
          ) : (
            <label>
              Category
              <select name="category" defaultValue={category}>
                <option value="">All categories</option>
                <Options values={categories} />
              </select>
            </label>
          )}
          <label>
            Sort by
            <select name="sort" defaultValue={pick(params.sort) || "relevance"}>
              <Options values={filters.sorts} />
            </select>
          </label>
          <label className="check prominent">
            <input
              type="checkbox"
              name="verified"
              value="1"
              defaultChecked={pick(params.verified) === "1"}
            />
            Verified only
          </label>
          <label className="check prominent">
            <input
              type="checkbox"
              name="hideAi"
              value="1"
              defaultChecked={pick(params.hideAi) === "1"}
            />
            Hide AI-generated
          </label>
          <details open={advanced.some((key) => Boolean(pick(params[key]))) || undefined}>
            <summary>Compatibility and more</summary>
            <div className="filter-stack">
              <label>
                Game version
                <input
                  name="game"
                  maxLength={32}
                  defaultValue={pick(params.game)}
                  placeholder="Exact build"
                />
              </label>
              <label>
                Loader
                <select name="loader" defaultValue={pick(params.loader)}>
                  <option value="">Any loader</option>
                  <Options values={filters.loaders} />
                </select>
              </label>
              <label>
                Platform
                <select name="platform" defaultValue={pick(params.platform)}>
                  <option value="">Any platform</option>
                  <Options values={filters.platforms} />
                </select>
              </label>
              <label>
                Online multiplayer
                <select name="online" defaultValue={pick(params.online)}>
                  <option value="">Any status</option>
                  <Options values={tri} />
                </select>
              </label>
              <label>
                Installation side
                <select name="side" defaultValue={pick(params.side)}>
                  <option value="">Any side</option>
                  <Options
                    values={{ client: "Client", host: "Host", both: "Both", unknown: "Unknown" }}
                  />
                </select>
              </label>
              <label>
                Maintenance
                <select name="maintenance" defaultValue={pick(params.maintenance)}>
                  <option value="">All packages</option>
                  <Options
                    values={{
                      maintained: "Current",
                      outdated: "Outdated",
                      deprecated: "Deprecated",
                    }}
                  />
                </select>
              </label>
              <label>
                AI disclosure
                <select name="disclosure" defaultValue={pick(params.disclosure)}>
                  <option value="">Any disclosure</option>
                  <Options values={disclosures} />
                </select>
              </label>
              <label>
                Release date
                <select name="released" defaultValue={pick(params.released)}>
                  <option value="">Any date</option>
                  <Options values={days} />
                </select>
              </label>
              <label>
                Updated
                <select name="updated" defaultValue={pick(params.updated)}>
                  <option value="">Any date</option>
                  <Options values={days} />
                </select>
              </label>
              <label>
                Required dependency
                <input
                  name="dependency"
                  maxLength={100}
                  defaultValue={pick(params.dependency)}
                  placeholder="team/package"
                />
              </label>
              <label>
                Content warnings
                <select name="warnings" defaultValue={pick(params.warnings)}>
                  <option value="">Show all</option>
                  <option value="hide">Hide packages with warnings</option>
                  <option value="show">Only packages with warnings</option>
                </select>
              </label>
            </div>
          </details>
          <div className="row wrap">
            <button className="button primary">Apply filters</button>
            <Link href={path}>Clear</Link>
          </div>
        </form>
        <section className="browse-results" aria-label="Results">
          <div className="results-bar row apart wrap">
            <p>
              {number(result.total)} {result.total === 1 ? "package" : "packages"}
              {result.q && (
                <>
                  {" "}
                  matching <strong>“{result.q}”</strong>
                </>
              )}
            </p>
            <nav className="view-toggle" aria-label="Result layout">
              <Link
                aria-current={result.view === "grid" ? "page" : undefined}
                href={link({ view: "grid", page: "" })}
              >
                Grid
              </Link>
              <Link
                aria-current={result.view === "list" ? "page" : undefined}
                href={link({ view: "list", page: "" })}
              >
                List
              </Link>
            </nav>
          </div>
          {result.result.length ? (
            <ModList mods={result.result} layout={result.view} assetHost={assetHost} />
          ) : (
            <Empty title={result.total ? "No results on this page" : "No packages match"}>
              <p>Try a shorter search or clear some filters.</p>
              {result.index > 1 && <Link href={link({ page: "" })}>Back to the first page</Link>}
            </Empty>
          )}
          {result.total > result.pageSize && (
            <nav aria-label="Results pages" className="pagination row">
              {result.index > 1 && (
                <Link href={link({ page: String(result.index - 1) })}>Previous</Link>
              )}
              <span>
                Page {result.index} of {Math.ceil(result.total / result.pageSize)}
              </span>
              {result.index * result.pageSize < result.total && (
                <Link href={link({ page: String(result.index + 1) })}>Next</Link>
              )}
            </nav>
          )}
          {profile && (
            <ActionForm
              action="preferences"
              label={"Save " + result.view + " as default"}
              fields={{ view: result.view }}
              variant="quiet"
              className="inline-action save-view"
            >
              {null}
            </ActionForm>
          )}
        </section>
      </div>
    </>
  );
}

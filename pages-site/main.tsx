import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import About from "../app/about/page";
import Contact from "../app/contact/page";
import Guides from "../app/guides/page";
import Privacy from "../app/privacy/page";
import Rules from "../app/rules/page";
import Ranking from "../app/ranking/page";
import { AnnouncementBanner } from "../app/ui/announcement-banner";
import { BrowseView } from "../app/ui/browse-view";
import { HomeView } from "../app/ui/home-view";
import { Dropdown } from "../app/ui/overlays";
import { bytes, date, DownloadStat, Empty, RatingStat, Status } from "../app/ui/present";
import {
  DeclaredDependencies,
  ReleaseCategory,
  ReleaseChangelog,
  ReleaseCompatibility,
  ReleaseCompatibilitySummary,
  ReleaseHeading,
  ReleaseInstallation,
  ReleaseOverview,
  ReleaseScreenshots,
  ReleaseView,
} from "../app/ui/release-view";
import { hrefMod } from "../lib/catalog-links";
import { galleryArtwork } from "../lib/listing-fields";
import { announcementCookie, thunderstorePackageUrl } from "../lib/model";
import type {
  latestAnnouncement,
  pagesBrowse,
  pagesHome,
  pagesListing,
} from "../lib/pages-catalog";
import Link, { backend, navigate, useCurrentUrl } from "./navigation";
import { api, ApiError } from "./api";
import { relayPopup, useSession } from "./session";
import "../app/style.css";

type Home = Awaited<ReturnType<typeof pagesHome>>;
type Browse = Awaited<ReturnType<typeof pagesBrowse>>;
type Listing = Awaited<ReturnType<typeof pagesListing>>;
type Session = ReturnType<typeof useSession>;
const releaseTabs = {
  overview: "Overview",
  installation: "Installation",
  dependencies: "Dependencies",
  versions: "Versions",
  changelog: "Changelog",
  screenshots: "Screenshots",
} as const;

function Remote<T>({ path, children }: { path: string; children: (data: T) => ReactNode }) {
  const [attempt, tryAgain] = useState(0);
  const [result, setResult] = useState<{
    path: string;
    attempt: number;
    data?: T;
    error?: Error;
  }>();
  useEffect(() => {
    const request = new AbortController();
    api<T>(path, { signal: request.signal })
      .then((data) => setResult({ path, attempt, data }))
      .catch((error) => {
        if (!request.signal.aborted) setResult({ path, attempt, error });
      });
    return () => request.abort();
  }, [path, attempt]);
  if (result?.path !== path || result.attempt !== attempt) return <p role="status">Loading…</p>;
  if (result.error) {
    const missing = result.error instanceof ApiError && result.error.status === 404;
    return (
      <Empty title={missing ? "Page unavailable" : "Could not reach BEASTYARD"}>
        <p role="alert">
          {missing
            ? result.error.message
            : "The Windows host may be offline. Try again in a moment."}
        </p>
        {missing ? (
          <Link href="/browse">Browse mods</Link>
        ) : (
          <button className="button quiet" onClick={() => tryAgain((value) => value + 1)}>
            Try again
          </button>
        )}
      </Empty>
    );
  }
  return children(result.data!);
}

function Catalog({ url }: { url: URL }) {
  const maps = url.pathname === "/maps/";
  const path = maps ? "/maps/" : "/browse/";
  const params = new URLSearchParams(url.search);
  if (maps) params.set("category", "map");
  return (
    <Remote<Browse> path={"browse?" + params}>
      {(result) => (
        <BrowseView
          key={params.toString()}
          result={result}
          params={Object.fromEntries(params)}
          maps={maps}
          assetHost={backend}
          onFilter={(event) => {
            event.preventDefault();
            const values = new URLSearchParams();
            new FormData(event.currentTarget).forEach((value, name) => {
              if (typeof value === "string" && value) values.set(name, value);
            });
            navigate(path + (values.size ? "?" + values : ""));
          }}
        />
      )}
    </Remote>
  );
}

function Favorite({ id, session }: { id: string; session: Session }) {
  const token = session.account?.token;
  const { expire } = session;
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    api<{ on: boolean }>("favorite?id=" + id, { token, signal: request.signal })
      .then((item) => setOn(item.on))
      .catch((failure) => {
        if (request.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) expire();
        else setError("Could not load your favorite.");
      });
    return () => request.abort();
  }, [token, id, expire]);
  if (!token || !session.account?.user.handle || session.account.user.role === "restricted")
    return null;
  return (
    <>
      <button
        className="button quiet"
        aria-pressed={on ?? undefined}
        disabled={busy || on === null}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            setOn((await api<{ on: boolean }>("favorite", { token, body: { id, on: !on } })).on);
          } catch (failure) {
            if (failure instanceof ApiError && failure.status === 401) expire();
            else
              setError(
                failure instanceof ApiError ? failure.message : "Could not save your favorite.",
              );
          } finally {
            setBusy(false);
          }
        }}
      >
        {on ? "Remove favorite" : "Favorite"}
      </button>
      {error && (
        <span role="alert" className="form-error">
          {error}
        </span>
      )}
    </>
  );
}

function Package({
  listing,
  tab,
  version,
  session,
}: {
  listing: Listing;
  tab: string;
  version: string;
  session: Session;
}) {
  const { mod, entry, images, bundles, versions, exportable } = listing;
  const { data } = entry;
  const { cover, background } = galleryArtwork(images, data);
  const base = hrefMod(mod);
  const tabUrl = (section: string, showVersion = version) => {
    const values = new URLSearchParams();
    if (section !== "overview") values.set("tab", section);
    if (showVersion) values.set("version", showVersion);
    return base + (values.size ? "?" + values : "");
  };
  const install = (
    <Link href={tabUrl("installation")} className="button quiet">
      Read installation instructions
    </Link>
  );
  const download = backend + "/api/downloads/" + entry.id;
  return (
    <ReleaseView appearance={data.appearance} background={background} assetHost={backend}>
      <ReleaseCategory
        category={mod.category}
        href={mod.category === "map" ? "/maps" : "/browse"}
      />
      <ReleaseHeading
        data={data}
        version={entry.version}
        author={mod.creator}
        authorHref={(mod.personal ? "/creators/" : "/teams/") + mod.namespace}
        authorAvatar={entry.avatar ? backend + "/api/avatars/" + mod.namespace : null}
        updated={date(entry.published_at)}
        trust={entry.trust}
        iconSrc={entry.icon ? backend + "/api/release-icons/" + entry.id : null}
        fallback={cover}
        assetHost={backend}
      >
        {entry.download && (
          <a className="button primary" href={download}>
            <span className="action-glyph glyph-download" aria-hidden="true" />
            {entry.modFiles ? "Download mod files" : "Download ZIP"} · {bytes(entry.byte_size)}
          </a>
        )}
        {exportable && (
          <a className="button primary" href={backend + "/api/packs/" + entry.id}>
            <span className="action-glyph glyph-download" aria-hidden="true" />
            Export modpack
          </a>
        )}
        {bundles.length > 0 && (
          <Dropdown label="Other downloads" className="other-downloads">
            <ul>
              {bundles.map((bundle) => (
                <li key={bundle.format}>
                  <a href={download + "?format=" + bundle.format}>
                    Download {bundle.format === "beastyard" ? "BEASTYARD" : "Thunderstore"} package
                  </a>{" "}
                  · {bytes(bundle.byte_size)}
                </li>
              ))}
            </ul>
          </Dropdown>
        )}
      </ReleaseHeading>
      <div className="row wrap detail-meta">
        <Status value={entry.trust} />
        <DownloadStat count={mod.downloads} />
        <a className="link-meta" href={backend + tabUrl("reviews")}>
          {mod.rating !== null && mod.review_count > 0 ? (
            <RatingStat rating={mod.rating} reviewCount={mod.review_count} />
          ) : (
            "No ratings"
          )}
        </a>
        <Favorite
          key={mod.id + "-" + (session.account?.user.handle ?? "")}
          id={mod.id}
          session={session}
        />
      </div>
      <ReleaseCompatibilitySummary data={data} href="#compatibility" />
      {entry.id !== mod.release_id && (
        <p className="small">
          Viewing a previous release. <Link href={tabUrl(tab, "")}>See current release</Link>
        </p>
      )}
      <nav aria-label="Package sections" className="subnav">
        {Object.entries(releaseTabs).map(([name, label]) => (
          <Link key={name} href={tabUrl(name)} aria-current={tab === name ? "page" : undefined}>
            {label}
          </Link>
        ))}
        <a href={backend + tabUrl("issues")}>Issues</a>
        <a href={backend + tabUrl("discussion")}>Discussion</a>
      </nav>
      <div className="split">
        <section className="detail-main">
          {tab === "overview" && (
            <ReleaseOverview
              data={data}
              category={mod.category}
              cover={cover}
              screenshotsHref={tabUrl("screenshots")}
              assetHost={backend}
            />
          )}
          {tab === "installation" && <ReleaseInstallation data={data} />}
          {tab === "dependencies" && (
            <DeclaredDependencies
              data={data}
              display={(dep) => ({
                href: thunderstorePackageUrl(dep.target) ?? "/mods/" + dep.target,
              })}
            />
          )}
          {tab === "versions" && (
            <div className="panel">
              <h2>Release history</h2>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Version</th>
                      <th>Published</th>
                      <th>Size</th>
                      <th>Status</th>
                      <th>Download</th>
                    </tr>
                  </thead>
                  <tbody>
                    {versions.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <Link href={tabUrl("overview", item.version)}>v{item.version}</Link>
                        </td>
                        <td>{date(item.published_at)}</td>
                        <td>{bytes(item.byte_size)}</td>
                        <td>
                          <Status value={item.trust} />
                        </td>
                        <td>
                          {item.download ? (
                            <a href={backend + "/api/downloads/" + item.id}>Download</a>
                          ) : (
                            <Link href={tabUrl("overview", item.version)}>View release</Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {tab === "changelog" && <ReleaseChangelog data={data} version={entry.version} />}
          {tab === "screenshots" && (
            <ReleaseScreenshots data={data} images={images} assetHost={backend} />
          )}
        </section>
        <aside className="stack">
          <ReleaseCompatibility data={data} id="compatibility" installation={install} />
        </aside>
      </div>
    </ReleaseView>
  );
}

function ListingPage({ url, session }: { url: URL; session: Session }) {
  const { searchParams } = url;
  const namespace = searchParams.get("namespace") ?? "";
  const slug = searchParams.get("slug") ?? "";
  const version = searchParams.get("version") ?? "";
  const selection = searchParams.get("tab") ?? "";
  const tab = Object.hasOwn(releaseTabs, selection) ? selection : "overview";
  if (!namespace || !slug)
    return (
      <Empty title="Choose a mod">
        <Link href="/browse">Browse mods</Link>
      </Empty>
    );
  return (
    <Remote<Listing> path={"listing?" + new URLSearchParams({ namespace, slug, version })}>
      {(listing) => <Package listing={listing} tab={tab} version={version} session={session} />}
    </Remote>
  );
}

function Account({ session }: { session: Session }) {
  const host = new URL(backend).host;
  const identity = session.account?.user;
  if (identity)
    return (
      <Dropdown label={identity.handle ?? identity.name} className="account-menu pages-account">
        <Link href="/studio">{identity.handle ? "Creator Studio" : "Set up your profile"}</Link>
        <Link href="/collections">Collections</Link>
        <Link href="/notifications">Notifications</Link>
        {(identity.role === "admin" || identity.role === "moderator") && (
          <Link href="/moderation">Moderation</Link>
        )}
        <Link href="/settings">Account settings</Link>
        <button
          className="button quiet"
          disabled={session.busy}
          onClick={() => void session.connect("password")}
        >
          Change password ↗
        </button>
        <button
          className="button quiet"
          disabled={session.busy}
          onClick={() => void session.signOut()}
        >
          Sign out
        </button>
      </Dropdown>
    );
  return (
    <Dropdown label="Sign in" className="account-menu pages-account">
      <p className="small">
        Sign in on <strong>{host}</strong>. This tab stays open.
      </p>
      <button
        className="button primary"
        disabled={session.busy}
        onClick={() => void session.connect("login")}
      >
        Open sign-in window ↗
      </button>
      <button
        className="button quiet"
        disabled={session.busy}
        onClick={() => void session.connect("login", true)}
      >
        Use this tab instead
      </button>
    </Dropdown>
  );
}

function readCookie(name: string) {
  return document.cookie
    .split("; ")
    .find((item) => item.startsWith(name + "="))
    ?.slice(name.length + 1);
}

function News() {
  const [news, setNews] = useState<Awaited<ReturnType<typeof latestAnnouncement>>>(null);
  useEffect(() => {
    const request = new AbortController();
    api<{ latest: typeof news }>("announcement", { signal: request.signal })
      .then(({ latest }) => {
        if (latest && readCookie(announcementCookie) !== latest.id) setNews(latest);
      })
      // The page itself reports an unreachable host.
      .catch(() => {});
    return () => request.abort();
  }, []);
  return news && <AnnouncementBanner {...news} />;
}

function App() {
  const url = useCurrentUrl();
  const session = useSession();
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("beastyard.theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("beastyard.theme", theme);
    } catch {
      /* Apply the theme for this visit. */
    }
  }, [theme]);
  const path = url.pathname;
  return (
    <>
      <a href="#content" className="skip-link">
        Skip to content
      </a>
      <header className="site-header">
        <div className="frame header-inner">
          <Link href="/" className="wordmark" aria-label="BEASTYARD home">
            <img src="/logo.svg" alt="" width="46" height="46" />
            BEAST<span>YARD</span>
          </Link>
          <nav aria-label="Main navigation" className="top-nav">
            <Link href="/browse" aria-current={path === "/browse/" ? "page" : undefined}>
              Mods
            </Link>
            <Link href="/maps" aria-current={path === "/maps/" ? "page" : undefined}>
              Maps
            </Link>
            <Link href="/guides" aria-current={path === "/guides/" ? "page" : undefined}>
              Guides
            </Link>
          </nav>
          <div className="header-account">
            <Account session={session} />
          </div>
        </div>
      </header>
      <News />
      <main id="content" tabIndex={-1} className="frame main-frame">
        {session.error ? (
          <p className="form-error" role="alert">
            {session.error}
          </p>
        ) : (
          session.status && (
            <p className="small" role="status">
              {session.status}
            </p>
          )
        )}
        {path === "/" ? (
          <Remote<Home> path="home">
            {(content) => <HomeView content={content} assetHost={backend} />}
          </Remote>
        ) : path === "/browse/" || path === "/maps/" ? (
          <Catalog url={url} />
        ) : path === "/mod/" ? (
          <ListingPage url={url} session={session} />
        ) : path === "/guides/" ? (
          <Guides />
        ) : path === "/ranking/" ? (
          <Ranking />
        ) : path === "/about/" ? (
          <About />
        ) : path === "/contact/" ? (
          <Contact />
        ) : path === "/rules/" ? (
          <Rules />
        ) : path === "/privacy/" ? (
          <Privacy />
        ) : path === "/auth-return/" ? (
          <p role="status">Returning to BEASTYARD…</p>
        ) : (
          <Empty title="Page unavailable">
            <Link href="/browse">Browse mods</Link>
          </Empty>
        )}
      </main>
      <footer className="site-footer">
        <div className="frame footer-inner">
          <div>
            <Link href="/" className="wordmark footer-mark">
              BEAST<span>YARD</span>
            </Link>
            <p>Independent Gang Beasts modding community.</p>
          </div>
          <nav aria-label="Footer">
            <Link href="/about">About</Link>
            <Link href="/contact">Contact</Link>
            <Link href="/rules">Rules</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/ranking">Catalog ranking</Link>
            <Link href="/guides">Installation</Link>
            <a href="https://thunderstore.io/c/gang-beasts/">Thunderstore catalog</a>
          </nav>
          <button
            className="button quiet theme-button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? "Light theme" : "Dark theme"}
          </button>
        </div>
      </footer>
    </>
  );
}

if (!relayPopup()) createRoot(document.getElementById("root")!).render(<App />);

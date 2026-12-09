import Link from "next/link";
import { notFound } from "next/navigation";
import semver from "semver";
import { activeProfile, isStaff, viewer } from "@/lib/auth";
import { hrefMod, pick, selectMod, type Mod, type Query } from "@/lib/catalog";
import { one, rows } from "@/lib/db";
import { releaseData, thunderstorePackageUrl, trustLabels } from "@/lib/model";
import { resolvePack } from "@/lib/modpacks";
import type { Resolution } from "@/lib/pack-solver";
import type { BundleFormat } from "@/lib/package-formats";
import { getRelease } from "@/lib/releases";
import { Avatar } from "../../../ui/avatar";
import { ActionButton, ActionForm } from "../../../ui/forms";
import {
  bytes,
  date,
  DownloadStat,
  Empty,
  Markdown,
  RatingStat,
  ReportForm,
  Section,
  Status,
} from "../../../ui/present";
import { DiscussionList, IssueList, type ThreadSummary } from "../../../ui/thread-list";
import { Dropdown } from "../../../ui/overlays";
import { galleryArtwork } from "@/lib/listing-fields";
import { releaseGallery } from "@/lib/listing-media";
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
} from "../../../ui/release-view";

const tabs = {
  overview: "Overview",
  installation: "Installation",
  dependencies: "Dependencies",
  versions: "Versions",
  changelog: "Changelog",
  screenshots: "Screenshots",
  reviews: "Reviews",
  issues: "Issues",
  discussion: "Discussion",
} as const;
type Version = {
  id: string;
  version: string;
  state: string;
  trust: string;
  published_at: Date;
  byte_size: string | null;
  data: { changelog: string };
};
type Evidence = {
  id: string;
  handle: string;
  name: string;
  status: string;
  game_version: string;
  loader_version: string;
  platform: string;
  steps: string;
  result: string;
  tested_at: Date;
};
type Review = {
  id: string;
  profile_id: string;
  name: string;
  handle: string;
  avatar: boolean;
  rating: number;
  body: string;
  updated_at: Date;
  helpful: number;
  voted: boolean;
};

export default async function PackagePage({
  params,
  searchParams,
}: {
  params: Promise<{ namespace: string; slug: string }>;
  searchParams: Promise<Query>;
}) {
  const [{ namespace, slug }, query, { profile }] = await Promise.all([
    params,
    searchParams,
    viewer(),
  ]);
  const mod = await one<Mod>(selectMod + " WHERE c.namespace=$1 AND c.slug=$2", [namespace, slug]);
  if (!mod) notFound();
  const tab = Object.hasOwn(tabs, pick(query.tab))
    ? (pick(query.tab) as keyof typeof tabs)
    : "overview";
  const version = pick(query.version);
  const [versions, member, favorite] = await Promise.all([
    rows<Version>(
      "SELECT r.id,r.version,r.state,r.published_at,coalesce(r.delivered_byte_size,r.byte_size) AS byte_size,r.data,v.trust FROM releases r JOIN release_trust v ON v.id=r.id WHERE r.package_id=$1 AND r.published_at IS NOT NULL ORDER BY r.published_at DESC,r.id",
      [mod.id],
    ),
    profile
      ? one("SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2", [
          mod.team_id,
          profile.id,
        ])
      : null,
    profile
      ? one("SELECT 1 FROM favorites WHERE package_id=$1 AND profile_id=$2", [mod.id, profile.id])
      : null,
  ]);
  const entry = version
    ? versions.find((v) => v.version === version && v.state === "published")
    : versions.find((v) => v.id === mod.release_id);
  if (!entry) notFound();
  const release = await getRelease(entry.id);
  if (!release || release.hidden_at || release.state !== "published") notFound();
  const d = releaseData.parse(release.data);
  const [images, evidence, bundles, pictured] = await Promise.all([
    releaseGallery(entry.id),
    rows<Evidence>(
      "SELECT e.*,p.handle,p.name FROM verification_evidence e JOIN profiles p ON p.id=e.reviewer_id WHERE release_id=$1 ORDER BY recorded_at DESC,e.id DESC LIMIT 25",
      [entry.id],
    ),
    rows<{ format: BundleFormat; byte_size: string }>(
      "SELECT format,byte_size FROM release_bundles WHERE release_id=$1 ORDER BY format",
      [entry.id],
    ),
    // Only a personal namespace has a profile picture.
    mod.personal
      ? one(
          "SELECT 1 FROM profiles WHERE handle=$1 AND avatar_upload_id IS NOT NULL AND deleted_at IS NULL",
          [namespace],
        )
      : null,
  ]);
  const canWrite = profile && activeProfile(profile);
  const staff = Boolean(canWrite && isStaff(profile));
  const base = hrefMod(mod);
  const tabUrl = (key: string, showVersion = version) => {
    const values = new URLSearchParams();
    if (key !== "overview") values.set("tab", key);
    if (showVersion) values.set("version", showVersion);
    return base + (values.size ? "?" + values.toString() : "");
  };
  const pack = mod.category === "modpack" ? await resolvePack(d.dependencies) : null;
  const authorHref = (mod.personal ? "/creators/" : "/teams/") + namespace;
  const { cover, background } = galleryArtwork(images, d);
  return (
    <ReleaseView background={background} appearance={d.appearance}>
      <ReleaseCategory
        category={mod.category}
        href={mod.category === "map" ? "/maps" : "/browse"}
      />
      <ReleaseHeading
        data={d}
        version={entry.version}
        author={mod.creator}
        authorHref={authorHref}
        authorAvatar={pictured ? "/api/avatars/" + namespace : null}
        updated={date(entry.published_at)}
        trust={entry.trust}
        iconSrc={release.icon_key ? "/api/release-icons/" + entry.id : null}
        fallback={cover}
      >
        {mod.category === "modpack"
          ? pack?.ok &&
            !mod.deprecated_at && (
              <a className="button primary" href={"/api/packs/" + entry.id}>
                <span className="action-glyph glyph-download" aria-hidden="true" />
                Export modpack
              </a>
            )
          : release.delivery_key && (
              <a className="button primary" href={"/api/downloads/" + entry.id}>
                <span className="action-glyph glyph-download" aria-hidden="true" />
                <span>
                  {release.delivered_byte_size ? "Download mod files" : "Download ZIP"} ·{" "}
                  {bytes(entry.byte_size)}
                </span>
              </a>
            )}
        {(bundles.length > 0 || canWrite) && (
          <div className="download-extras">
            {bundles.length > 0 && (
              <Dropdown className="other-downloads" label="Other downloads">
                <ul>
                  {bundles.map((bundle) => (
                    <li key={bundle.format}>
                      <a href={"/api/downloads/" + entry.id + "?format=" + bundle.format}>
                        Download {bundle.format === "beastyard" ? "BEASTYARD" : "Thunderstore"}{" "}
                        package
                      </a>{" "}
                      · {bytes(bundle.byte_size)}
                    </li>
                  ))}
                </ul>
              </Dropdown>
            )}
            {canWrite && <ReportForm id={mod.id} kind="package" />}
          </div>
        )}
      </ReleaseHeading>
      <div className="row wrap detail-meta">
        <Status value={entry.trust} />
        <DownloadStat count={mod.downloads} />
        <Link className="link-meta" href={tabUrl("reviews")}>
          {mod.review_count > 0 && mod.rating !== null ? (
            <RatingStat rating={mod.rating} reviewCount={mod.review_count} />
          ) : (
            "No ratings"
          )}
        </Link>
        {canWrite && (
          <ActionButton
            action="toggle"
            fields={{ id: mod.id, kind: "favorite", on: !favorite }}
            label={favorite ? "Remove favorite" : "Favorite"}
          />
        )}
      </div>
      <ReleaseCompatibilitySummary data={d} href="#compatibility" />
      {version && entry.id !== mod.release_id && (
        <p className="small">
          Viewing a previous release. <Link href={tabUrl(tab, "")}>See current release</Link>
        </p>
      )}
      <nav className="subnav" aria-label="Package sections">
        {Object.entries(tabs).map(([key, label]) => (
          <Link key={key} href={tabUrl(key)} aria-current={key === tab ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <div className="split">
        <section className="detail-main">
          {tab === "overview" && (
            <ReleaseOverview
              data={d}
              category={mod.category}
              cover={cover}
              screenshotsHref={tabUrl("screenshots")}
            >
              {pack && !pack.ok && (
                <div className="panel">
                  <h2>Dependency resolution</h2>
                  <DependencyProblem result={pack} />
                </div>
              )}
              {evidence.length > 0 && <EvidenceList items={evidence} />}
            </ReleaseOverview>
          )}
          {tab === "installation" && <ReleaseInstallation data={d} />}
          {tab === "dependencies" && <Dependencies data={d} pack={pack} />}
          {tab === "versions" && (
            <>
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
                      {versions.map((v) => (
                        <tr key={v.id}>
                          <td>
                            {v.state === "published" ? (
                              <Link href={tabUrl("overview", v.version)}>v{v.version}</Link>
                            ) : (
                              "v" + v.version
                            )}
                          </td>
                          <td>{date(v.published_at)}</td>
                          <td>{bytes(v.byte_size)}</td>
                          <td>
                            {v.state === "published"
                              ? trustLabels[v.trust]
                              : v.state === "takedown"
                                ? "Taken down"
                                : "Withdrawn"}
                          </td>
                          <td>
                            {v.state === "published" &&
                              (mod.category === "modpack" ? (
                                <Link href={tabUrl("overview", v.version)}>View pack</Link>
                              ) : (
                                <a href={"/api/downloads/" + v.id}>Download</a>
                              ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <EvidenceList items={evidence} />
            </>
          )}
          {tab === "changelog" && <ReleaseChangelog data={d} version={entry.version} />}
          {tab === "screenshots" && <ReleaseScreenshots data={d} images={images} />}
          {tab === "reviews" && (
            <Reviews id={mod.id} profile={canWrite ? profile.id : null} member={Boolean(member)} />
          )}
          {(tab === "issues" || tab === "discussion") && (
            <Threads
              id={mod.id}
              kind={tab === "issues" ? "issue" : "discussion"}
              write={Boolean(canWrite)}
            />
          )}
        </section>
        <aside className="stack">
          <ReleaseCompatibility
            data={d}
            id="compatibility"
            installation={
              <Link className="button quiet" href={tabUrl("installation")}>
                Read installation instructions
              </Link>
            }
          />
          {staff && !member && (
            <div className="panel">
              <h2>Test evidence</h2>
              <ActionForm action="evidence" fields={{ id: entry.id }} label="Record evidence">
                <label>
                  Finding
                  <select name="status">
                    {Object.entries(trustLabels)
                      .filter(([key]) => !["outdated", "deprecated"].includes(key))
                      .map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Exact Gang Beasts build
                  <input name="game" maxLength={50} required />
                </label>
                <label>
                  Loader and version
                  <input name="loader" maxLength={80} required />
                </label>
                <label>
                  Operating system and setup
                  <input name="platform" maxLength={60} required />
                </label>
                <label>
                  Test date
                  <input name="date" type="date" required />
                </label>
                <label>
                  Test steps or supporting evidence
                  <textarea name="steps" required minLength={10} maxLength={12000} rows={3} />
                </label>
                <label>
                  Result
                  <textarea name="result" required minLength={10} maxLength={12000} rows={3} />
                </label>
              </ActionForm>
            </div>
          )}
        </aside>
      </div>
    </ReleaseView>
  );
}

function EvidenceList({ items }: { items: Evidence[] }) {
  if (!items.length)
    return <p className="muted">Nobody has recorded a test of this release yet.</p>;
  return (
    <section className="panel release-reading release-evidence">
      <h2>Functional test evidence</h2>
      <ul className="release-evidence-list">
        {items.map((item) => (
          <li key={item.id}>
            <div className="row wrap">
              <Status value={item.status} />
              <span>{date(item.tested_at)}</span>
            </div>
            <p>
              Recorded by <Link href={"/creators/" + item.handle}>{item.name}</Link> · Gang Beasts{" "}
              {item.game_version} · {item.loader_version} · {item.platform}
            </p>
            <details>
              <summary>Test steps and result</summary>
              <Markdown>{item.steps}</Markdown>
              <Markdown>{item.result}</Markdown>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Dependencies({
  data,
  pack,
}: {
  data: ReturnType<typeof releaseData.parse>;
  pack: Awaited<ReturnType<typeof resolvePack>> | null;
}) {
  if (!data.dependencies.length) return <Empty title="No declared dependencies" />;
  const native = data.dependencies
    .filter((dep) => !dep.target.startsWith("ts:"))
    .map((dep) => dep.target);
  const found = await rows<{
    target: string;
    title: string;
    creator: string;
    summary: string;
    release_id: string;
    has_icon: boolean;
    versions: string[];
    deprecated_at: Date | null;
  }>(
    "SELECT c.namespace||'/'||c.slug AS target,c.data->>'title' AS title,c.data->>'summary' AS summary,c.creator,c.release_id,bool_or(r.id=c.release_id AND r.icon_key IS NOT NULL) AS has_icon,c.deprecated_at,array_agg(r.version) AS versions FROM public_catalog c JOIN releases r ON r.package_id=c.id AND r.state='published' WHERE (c.namespace||'/'||c.slug)=ANY($1::text[]) GROUP BY c.id,c.slug,c.namespace,c.creator,c.release_id,c.data,c.deprecated_at",
    [native],
  );
  const traversal = pack ?? (await resolvePack(data.dependencies));
  return (
    <DeclaredDependencies
      data={data}
      display={(dep) => {
        if (dep.target.startsWith("ts:"))
          return { href: thunderstorePackageUrl(dep.target) ?? undefined };
        const mod = found.find((m) => m.target === dep.target);
        if (!mod) return { problem: "Unavailable" };
        return {
          href: "/mods/" + dep.target,
          title: mod.title,
          author: mod.creator,
          summary: mod.summary,
          icon: mod.has_icon ? "/api/release-icons/" + mod.release_id : undefined,
          problem: mod.deprecated_at
            ? "Deprecated"
            : !mod.versions.some((v) => semver.satisfies(v, dep.range))
              ? "No matching version"
              : undefined,
        };
      }}
    >
      {(pack || traversal.ok || !traversal.external) && (
        <>
          <h3>Resolved required versions</h3>
          {traversal.ok ? (
            <ul>
              {traversal.releases.map((item) => (
                <li key={item.target}>
                  <Link
                    href={"/mods/" + item.target + "?version=" + encodeURIComponent(item.version)}
                  >
                    {item.target} {item.version}
                  </Link>
                  {item.dependencies.some((dep) => !dep.optional) && (
                    <ul>
                      {item.dependencies
                        .filter((dep) => !dep.optional)
                        .map((dep) => (
                          <li key={dep.target}>
                            {dep.target} <code>{dep.range}</code>
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <DependencyProblem result={traversal} />
          )}
        </>
      )}
    </DeclaredDependencies>
  );
}

function DependencyProblem({ result }: { result: Extract<Resolution, { ok: false }> }) {
  const external = result.external && thunderstorePackageUrl(result.external.target);
  return (
    <p className="form-error">
      {result.reason}
      {external && (
        <>
          {" "}
          <a href={external}>View package on Thunderstore</a>.
        </>
      )}
    </p>
  );
}

async function Reviews({
  id,
  profile,
  member,
}: {
  id: string;
  profile: string | null;
  member: boolean;
}) {
  const entries = await rows<Review>(
    "SELECT r.*,p.name,p.handle,p.avatar_upload_id IS NOT NULL AS avatar,(SELECT count(*)::int FROM review_votes v WHERE v.review_id=r.id) AS helpful,EXISTS(SELECT 1 FROM review_votes v WHERE v.review_id=r.id AND v.profile_id=$2) AS voted FROM reviews r JOIN profiles p ON p.id=r.profile_id WHERE r.package_id=$1 AND r.hidden_at IS NULL ORDER BY r.updated_at DESC LIMIT 100",
    [id, profile],
  );
  const own = entries.find((r) => r.profile_id === profile);
  return (
    <>
      <h2>Reviews</h2>
      {entries.length ? (
        entries.map((item) => (
          <article className="panel" key={item.id}>
            <h3>
              {item.rating} / 5 ·{" "}
              <Avatar src={item.avatar ? "/api/avatars/" + item.handle : null} name={item.name} />
              <Link href={"/creators/" + item.handle}>{item.name}</Link>
            </h3>
            <p className="small">{date(item.updated_at)}</p>
            <Markdown>{item.body}</Markdown>
            <p className="small">{item.helpful} helpful votes</p>
            {profile && item.profile_id !== profile && (
              <div className="row">
                <ActionButton
                  action="toggle"
                  fields={{ id: item.id, kind: "helpful", on: !item.voted }}
                  label={item.voted ? "Undo helpful vote" : "Mark helpful"}
                />
                <ReportForm kind="review" id={item.id} />
              </div>
            )}
          </article>
        ))
      ) : (
        <p className="muted">No player reviews yet.</p>
      )}
      {profile && !member ? (
        <Section title={own ? "Edit your review" : "Write a review"}>
          <div className="panel">
            <ActionForm
              action="review"
              fields={{ id }}
              numbers={["rating"]}
              label={own ? "Save review" : "Post review"}
            >
              <label>
                Rating
                <select name="rating" defaultValue={own?.rating ?? 5}>
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {n} / 5
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Review
                <textarea
                  name="body"
                  minLength={5}
                  maxLength={8000}
                  defaultValue={own?.body ?? ""}
                  required
                  rows={4}
                />
              </label>
            </ActionForm>
            {own && (
              <ActionButton
                action="review"
                fields={{ id, remove: true }}
                label="Delete your review"
                variant="danger"
                confirm="Delete your review?"
              />
            )}
          </div>
        </Section>
      ) : (
        !profile && (
          <p>
            <Link href="/login">Sign in to review</Link>
          </p>
        )
      )}
    </>
  );
}

async function Threads({
  id,
  kind,
  write,
}: {
  id: string;
  kind: "issue" | "discussion";
  write: boolean;
}) {
  const entries = await rows<ThreadSummary>(
    "SELECT t.*,p.name,p.handle,p.avatar_upload_id IS NOT NULL AS avatar,(SELECT count(*)::int FROM comments c WHERE c.thread_id=t.id AND c.hidden_at IS NULL) AS replies,(SELECT count(*)::int FROM confirmations f WHERE f.thread_id=t.id) AS confirmations FROM threads t JOIN profiles p ON p.id=t.profile_id WHERE t.package_id=$1 AND t.kind=$2 AND t.hidden_at IS NULL ORDER BY t.created_at DESC LIMIT 100",
    [id, kind],
  );
  return (
    <>
      <h2>{kind === "issue" ? "Issues" : "Discussion"}</h2>
      <p className="muted">
        {kind === "issue"
          ? "Bugs and crashes. Check that yours isn’t listed before reporting it."
          : "Questions, ideas and anything else about this mod."}
      </p>
      {!entries.length ? (
        <p>{kind === "issue" ? "No issues reported yet." : "No discussions yet."}</p>
      ) : kind === "issue" ? (
        <IssueList items={entries} />
      ) : (
        <DiscussionList items={entries} />
      )}
      {write ? (
        <Section title={kind === "issue" ? "Open an issue" : "Start a discussion"}>
          <div className="panel">
            <ActionForm
              action="thread"
              fields={{ id, kind }}
              label={kind === "issue" ? "Post issue" : "Post discussion"}
            >
              <label>
                Title
                <input
                  name="title"
                  minLength={2}
                  maxLength={100}
                  required
                  placeholder={kind === "issue" ? "What’s broken?" : "What’s on your mind?"}
                />
              </label>
              <label>
                Message
                <textarea
                  name="body"
                  minLength={5}
                  maxLength={8000}
                  rows={5}
                  required
                  placeholder={
                    kind === "issue" ? "What happens, and how to make it happen again." : undefined
                  }
                />
              </label>
              {kind === "issue" && (
                <label>
                  Diagnostics
                  <textarea
                    name="diagnostics"
                    maxLength={2500}
                    rows={3}
                    placeholder="Game and loader builds, OS, and relevant log lines. Remove private information."
                  />
                </label>
              )}
            </ActionForm>
          </div>
        </Section>
      ) : (
        <Link href="/login">Sign in to post</Link>
      )}
    </>
  );
}

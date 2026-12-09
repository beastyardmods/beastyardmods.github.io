import Link from "next/link";
import { pick, type Query } from "@/lib/catalog";
import { one, rows } from "@/lib/db";
import type { ListingEdit } from "@/lib/listing-edits";
import { listingEditLabels } from "@/lib/listing-fields";
import { releasePreview } from "@/lib/listing-preview";
import { getRelease } from "@/lib/releases";
import { stateLabels, uuid } from "@/lib/model";
import { moderator } from "@/lib/page-auth";
import { ActionButton, ActionForm } from "../ui/forms";
import { ListingChanges } from "../ui/listing-changes";
import { ListingPreviewButton } from "../ui/listing-preview";
import { date, Empty, Heading, Markdown, Section } from "../ui/present";

const queues = {
  submissions: "Submissions",
  "listing-edits": "Listing edits",
  reports: "Reports",
  appeals: "Appeals",
  packages: "Packages",
  people: "People",
  announcements: "Announcements",
  audit: "Audit log",
} as const;

export default async function Moderation({ searchParams }: { searchParams: Promise<Query> }) {
  const [profile, query] = await Promise.all([moderator(), searchParams]);
  const queue = Object.hasOwn(queues, pick(query.queue))
    ? (pick(query.queue) as keyof typeof queues)
    : "submissions";
  return (
    <>
      <Heading
        title="Moderation"
        detail="Review submissions, community reports, and changes to public listings."
      />
      <nav className="subnav" aria-label="Moderation queues">
        {Object.entries(queues).map(([key, name]) => (
          <Link
            key={key}
            href={"/moderation?queue=" + key}
            aria-current={key === queue ? "page" : undefined}
          >
            {name}
          </Link>
        ))}
      </nav>
      {queue === "submissions" && <Submissions />}
      {queue === "listing-edits" && (
        <ListingEdits reviewer={profile.id} editId={pick(query.edit)} />
      )}
      {queue === "reports" && <Reports />}
      {queue === "appeals" && <Appeals reviewer={profile.id} />}
      {queue === "packages" && <Packages />}
      {queue === "people" && (
        <People admin={profile.role === "admin"} self={profile.id} query={pick(query.q)} />
      )}
      {queue === "announcements" && <Announcements />}
      {queue === "audit" && <Audit page={Number(pick(query.page))} />}
    </>
  );
}

function Thumb({ src, name }: { src: string | null; name: string }) {
  return src ? (
    <img className="package-icon" src={src} alt="" />
  ) : (
    <span className="package-icon avatar-initial" aria-hidden="true">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

// Staff may see the chosen icon before a release is public.
const iconSrc = (release: string | null) =>
  release && "/api/release-icons/" + release + "?preview=selected";

const stateTone: Record<string, string> = {
  review: "status-needs_attention",
  validation_failed: "status-broken",
  rejected: "status-broken",
  approved: "form-success",
};

async function ListingEdits({ reviewer, editId }: { reviewer: string; editId: string }) {
  const pending = await rows<{
    id: string;
    title: string;
    version: string;
    handle: string;
    created_at: Date;
    icon: string | null;
  }>(
    `SELECT e.id,e.before_data->>'title' AS title,r.version,p.handle,e.created_at,CASE WHEN r.package_icon_key IS NOT NULL THEN r.id END AS icon FROM listing_edits e
     JOIN releases r ON r.id=e.release_id JOIN profiles p ON p.id=e.author_id
     WHERE e.state='pending' ORDER BY e.created_at,e.id LIMIT 100`,
  );
  const detail = uuid.safeParse(editId).success
    ? await one<ListingEdit & { version: string; handle: string; team_member: boolean }>(
        `SELECT e.*,r.version,p.handle,EXISTS(SELECT 1 FROM team_members m WHERE m.team_id=pk.team_id AND m.profile_id=$2) AS team_member
     FROM listing_edits e JOIN releases r ON r.id=e.release_id JOIN packages pk ON pk.id=e.package_id
     JOIN profiles p ON p.id=e.author_id WHERE e.id=$1`,
        [editId, reviewer],
      )
    : undefined;
  const queueHref = "/moderation?queue=listing-edits";
  if (detail) {
    const release = await getRelease(detail.release_id);
    const preview = release ? await releasePreview(release, detail) : null;
    return (
      <article className="panel">
        <p>
          <Link href={queueHref}>Back to listing edits</Link>
        </p>
        <h2>
          {detail.before_data.title} · v{detail.version}
        </h2>
        <p>
          {detail.handle} · {date(detail.created_at)} · {listingEditLabels[detail.state]}
        </p>
        {preview && <ListingPreviewButton listing={preview} />}
        <ListingChanges before={detail.before_data} proposed={detail.proposed_data} />
        {detail.reason && <p>{detail.reason}</p>}
        {detail.state === "pending" &&
          (detail.author_id === reviewer || detail.team_member ? (
            <p>Someone outside this team has to review this edit.</p>
          ) : (
            <ActionForm
              action="listing-edit-decision"
              fields={{ id: detail.id }}
              label="Record listing decision"
            >
              <label>
                Decision
                <select name="decision">
                  <option value="approve">Approve listing edit</option>
                  <option value="reject">Reject listing edit</option>
                </select>
              </label>
              <label>
                Reason
                <textarea name="reason" rows={3} minLength={5} maxLength={8000} required />
              </label>
            </ActionForm>
          ))}
      </article>
    );
  }
  return pending.length ? (
    <ul className="queue-list">
      {pending.map((item) => (
        <li key={item.id}>
          <Thumb src={iconSrc(item.icon)} name={item.title} />
          <div>
            <Link className="queue-title" href={queueHref + "&edit=" + item.id}>
              {item.title} · v{item.version}
            </Link>
            <span className="small">
              Edited by {item.handle} · {date(item.created_at)}
            </span>
          </div>
          <span className="button quiet" aria-hidden="true">
            Review
          </span>
        </li>
      ))}
    </ul>
  ) : (
    <Empty title="No listing edits awaiting review" />
  );
}

async function Submissions() {
  const items = await rows<{
    id: string;
    title: string;
    version: string;
    state: string;
    updated_at: Date;
    creator: string;
    errors: number;
    icon: string | null;
  }>(
    "SELECT r.id,r.data->>'title' AS title,r.version,r.state,r.updated_at,t.name AS creator,coalesce(jsonb_array_length(r.validation->'errors'),0) AS errors,CASE WHEN r.package_icon_key IS NOT NULL THEN r.id END AS icon FROM releases r JOIN packages p ON p.id=r.package_id JOIN teams t ON t.id=p.team_id WHERE r.state IN ('submitted','validating','review','approved','validation_failed','changes_requested','rejected') ORDER BY CASE WHEN r.state='review' THEN 0 WHEN r.state IN ('validating','approved') THEN 1 ELSE 2 END,r.updated_at DESC LIMIT 100",
  );
  return items.length ? (
    <ul className="queue-list">
      {items.map((item) => (
        <li key={item.id}>
          <Thumb src={iconSrc(item.icon)} name={item.title || "Untitled"} />
          <div>
            <Link className="queue-title" href={"/studio/releases/" + item.id}>
              {item.title || "Untitled"}
            </Link>
            <span className="small">
              by {item.creator} · v{item.version} · {date(item.updated_at)}
            </span>
          </div>
          <span className={"status " + (stateTone[item.state] ?? "")}>
            {stateLabels[item.state]}
            {item.errors > 0 && " · " + item.errors + " errors"}
          </span>
          <span className="button quiet" aria-hidden="true">
            Open
          </span>
        </li>
      ))}
    </ul>
  ) : (
    <Empty title="No submissions in the queue" />
  );
}
async function Reports() {
  const items = await rows<{
    id: string;
    reporter: string;
    target_kind: string;
    target_id: string;
    category: string;
    evidence: string;
    outcome: string | null;
    created_at: Date;
    target_href: string | null;
    history: number;
  }>(
    "SELECT r.*,rp.handle AS reporter,(SELECT count(*)::int FROM reports h WHERE h.target_id=r.target_id AND h.target_kind=r.target_kind AND h.resolved_at IS NOT NULL) AS history,CASE r.target_kind WHEN 'package' THEN (SELECT '/mods/'||t.slug||'/'||p.slug FROM packages p JOIN teams t ON t.id=p.team_id WHERE p.id=r.target_id) WHEN 'profile' THEN (SELECT '/creators/'||p.handle FROM profiles p WHERE p.id=r.target_id) WHEN 'thread' THEN '/threads/'||r.target_id WHEN 'comment' THEN (SELECT '/threads/'||c.thread_id FROM comments c WHERE c.id=r.target_id) WHEN 'review' THEN (SELECT '/mods/'||t.slug||'/'||p.slug||'?tab=reviews' FROM reviews rv JOIN packages p ON p.id=rv.package_id JOIN teams t ON t.id=p.team_id WHERE rv.id=r.target_id) END AS target_href FROM reports r JOIN profiles rp ON rp.id=r.reporter_id ORDER BY r.resolved_at NULLS FIRST,r.created_at DESC LIMIT 100",
  );
  return items.length ? (
    <div className="stack">
      {items.map((item) => (
        <article className="panel" key={item.id}>
          <h2>{item.category}</h2>
          <p className="small">
            {item.target_kind} · Report by {item.reporter} · {date(item.created_at)} ·{" "}
            {item.history} prior outcomes
          </p>
          {item.target_href && (
            <p>
              <Link className="button quiet" href={item.target_href}>
                Open reported content
              </Link>
            </p>
          )}
          <Markdown>{item.evidence}</Markdown>
          {item.outcome ? (
            <>
              <p>
                <strong>Outcome:</strong> {item.outcome}
              </p>
              {item.outcome.startsWith("hide: ") && !item.outcome.includes(" · Restored: ") && (
                <ActionForm
                  action="report-restore"
                  fields={{ id: item.id }}
                  label="Restore content"
                  variant="quiet"
                >
                  <label>
                    Restoration reason
                    <textarea name="reason" minLength={5} maxLength={8000} rows={2} required />
                  </label>
                </ActionForm>
              )}
            </>
          ) : (
            <ActionForm action="report-decision" fields={{ id: item.id }} label="Resolve report">
              <label>
                Decision
                <select name="decision">
                  <option value="record">Record issue and resolve</option>
                  <option value="dismiss">Dismiss</option>
                  {item.target_kind !== "profile" && <option value="hide">Hide content</option>}
                </select>
              </label>
              <label>
                Reason
                <textarea name="reason" required minLength={5} maxLength={8000} rows={3} />
              </label>
            </ActionForm>
          )}
        </article>
      ))}
    </div>
  ) : (
    <Empty title="No reports" />
  );
}
async function Appeals({ reviewer }: { reviewer: string }) {
  const items = await rows<{
    id: string;
    author: string;
    body: string;
    outcome: string | null;
    action: string;
    reason: string;
    actor_id: string | null;
    created_at: Date;
  }>(
    "SELECT ap.*,p.handle AS author,a.action,a.reason,a.actor_id FROM appeals ap JOIN audit_events a ON a.id=ap.action_id JOIN profiles p ON p.id=ap.author_id ORDER BY ap.resolved_at NULLS FIRST,ap.created_at DESC LIMIT 100",
  );
  return items.length ? (
    <div className="stack">
      {items.map((item) => (
        <article key={item.id} className="panel">
          <h2>{item.action.replaceAll("_", " ")}</h2>
          <p className="small">
            {item.author} · {date(item.created_at)}
          </p>
          <p>{item.reason}</p>
          <Markdown>{item.body}</Markdown>
          {item.outcome ? (
            <p>
              <strong>Outcome:</strong> {item.outcome}
            </p>
          ) : item.actor_id === reviewer ? (
            <p className="muted">A different moderator has to decide this appeal.</p>
          ) : (
            <ActionForm
              action="appeal-decision"
              fields={{ id: item.id }}
              label="Record appeal decision"
            >
              <label>
                Outcome and remedy
                <textarea name="reason" required minLength={5} maxLength={8000} rows={3} />
              </label>
            </ActionForm>
          )}
        </article>
      ))}
    </div>
  ) : (
    <Empty title="No appeals" />
  );
}
async function Packages() {
  const items = await rows<{
    id: string;
    title: string;
    url: string;
    featured_at: Date | null;
    deprecated_at: Date | null;
    hidden_at: Date | null;
    creator: string;
    icon: string | null;
  }>(
    "SELECT p.id,t.name AS creator,r.icon,coalesce(r.data->>'title',p.slug) AS title,'/mods/'||t.slug||'/'||p.slug AS url,p.featured_at,p.deprecated_at,p.hidden_at FROM packages p JOIN teams t ON t.id=p.team_id LEFT JOIN LATERAL (SELECT data,CASE WHEN package_icon_key IS NOT NULL THEN id END AS icon FROM releases WHERE package_id=p.id AND published_at IS NOT NULL ORDER BY published_at DESC LIMIT 1) r ON true WHERE r.data IS NOT NULL ORDER BY p.created_at DESC LIMIT 100",
  );
  return items.length ? (
    <div className="stack">
      {items.map((item) => (
        <details className="panel queue-details" key={item.id}>
          <summary>
            <Thumb src={iconSrc(item.icon)} name={item.title} />
            <div>
              <strong>{item.title}</strong>
              <span className="small">by {item.creator}</span>
            </div>
            {item.hidden_at && <span className="status status-broken">Hidden</span>}
            {item.deprecated_at && <span className="status status-deprecated">Deprecated</span>}
            {item.featured_at && <span className="status form-success">Featured</span>}
            <span className="button quiet">Manage</span>
          </summary>
          {!item.hidden_at && (
            <p>
              <Link className="button quiet" href={item.url}>
                Public listing
              </Link>
            </p>
          )}
          <ActionForm
            action="package-action"
            label="Apply package decision"
            fields={{ id: item.id }}
          >
            <label>
              Action
              <select name="action">
                <option value={item.featured_at ? "unfeature" : "feature"}>
                  {item.featured_at ? "Remove from featured" : "Feature package"}
                </option>
                <option value={item.deprecated_at ? "maintain" : "deprecate"}>
                  {item.deprecated_at ? "Mark maintained" : "Deprecate"}
                </option>
                <option value={item.hidden_at ? "restore" : "hide"}>
                  {item.hidden_at ? "Restore public listing" : "Take down public listing"}
                </option>
              </select>
            </label>
            <label>
              Reason
              <textarea name="reason" required minLength={5} maxLength={8000} rows={3} />
            </label>
          </ActionForm>
        </details>
      ))}
    </div>
  ) : (
    <Empty title="No packages have been published" />
  );
}
async function People({ admin, self, query }: { admin: boolean; self: string; query: string }) {
  const items = await rows<{
    id: string;
    name: string;
    handle: string;
    role: string;
    sanction: string | null;
    reports: number;
    avatar: boolean;
  }>(
    "SELECT p.id,p.name,p.handle,p.role,p.sanction,EXISTS(SELECT 1 FROM uploads u WHERE u.id=p.avatar_upload_id AND u.state='processed') AS avatar,(SELECT count(*)::int FROM reports r WHERE r.target_kind='profile' AND r.target_id=p.id AND resolved_at IS NOT NULL) AS reports FROM profiles p WHERE p.deleted_at IS NULL AND p.id<>$1 AND ($2='' OR strpos(lower(p.name),lower($2))>0 OR strpos(p.handle,lower($2))>0) ORDER BY p.created_at DESC LIMIT 100",
    [self, query.trim().slice(0, 100)],
  );
  return (
    <>
      <form action="/moderation" className="row wrap search-people">
        <input type="hidden" name="queue" value="people" />
        <label>
          Find a profile
          <input name="q" defaultValue={query} maxLength={100} />
        </label>
        <button className="button primary">Search profiles</button>
      </form>
      {items.length ? (
        <div className="stack">
          {items.map((item) => (
            <details className="panel queue-details" key={item.id}>
              <summary>
                <Thumb src={item.avatar ? "/api/avatars/" + item.handle : null} name={item.name} />
                <div>
                  <strong>{item.name}</strong>
                  <span className="small">{item.handle}</span>
                </div>
                <span className={"status " + (item.sanction ? "status-broken" : "")}>
                  {item.sanction || item.role}
                </span>
                <span className="button quiet">Manage</span>
              </summary>
              <p className="small">{item.reports} resolved profile reports</p>
              {(admin || item.role === "member") && (
                <ActionForm
                  action="profile-decision"
                  label="Apply account decision"
                  fields={{ id: item.id }}
                >
                  <label>
                    Action
                    <select name="action">
                      <option value="suspended">Suspend</option>
                      <option value="banned">Ban</option>
                      <option value="clear">Clear sanction</option>
                      {admin && (
                        <>
                          <option value="member">Set member role</option>
                          <option value="moderator">Set moderator role</option>
                          <option value="admin">Set admin role</option>
                        </>
                      )}
                    </select>
                  </label>
                  <label>
                    Suspension ends
                    <input name="until" type="date" />
                  </label>
                  <label>
                    Reason
                    <textarea name="reason" required minLength={5} maxLength={8000} rows={3} />
                  </label>
                </ActionForm>
              )}
            </details>
          ))}
        </div>
      ) : (
        <Empty title="No profiles match" />
      )}
    </>
  );
}
async function Announcements() {
  const active = await rows<{ id: string; title: string; published_at: Date }>(
    "SELECT id,title,published_at FROM announcements WHERE withdrawn_at IS NULL ORDER BY published_at DESC LIMIT 100",
  );
  return (
    <div className="split">
      <div className="panel">
        <h2>New announcement</h2>
        <p className="muted small">
          The newest one shows in a banner at the top of every page until a visitor dismisses it.
        </p>
        <ActionForm action="announcement" label="Publish announcement" reset>
          <label>
            Title
            <input name="title" minLength={2} maxLength={100} required />
          </label>
          <label>
            Announcement
            <textarea name="body" minLength={5} maxLength={8000} rows={6} required />
          </label>
        </ActionForm>
      </div>
      <div>
        <Section title="Published">
          {active.length ? (
            active.map((item) => (
              <div className="panel" key={item.id}>
                <h3>
                  <Link href={"/announcements/" + item.id}>{item.title}</Link>
                </h3>
                <p>{date(item.published_at)}</p>
                <ActionButton
                  action="announcement"
                  fields={{ id: item.id }}
                  label="Withdraw announcement"
                  confirm="Withdraw this announcement?"
                />
              </div>
            ))
          ) : (
            <p className="muted">No published announcements.</p>
          )}
        </Section>
      </div>
    </div>
  );
}
async function Audit({ page }: { page: number }) {
  const index = Number.isFinite(page) ? Math.max(1, Math.min(10000, Math.floor(page) || 1)) : 1;
  const items = await rows<{
    id: string;
    action: string;
    target_kind: string;
    target_id: string;
    handle: string | null;
    reason: string;
    created_at: Date;
  }>(
    "SELECT a.*,p.handle FROM audit_events a LEFT JOIN profiles p ON p.id=a.actor_id ORDER BY a.id DESC LIMIT 51 OFFSET $1",
    [(index - 1) * 50],
  );
  return (
    <>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {items.slice(0, 50).map((item) => (
              <tr key={item.id}>
                <td>{date(item.created_at)}</td>
                <td>{item.handle ?? "System / operator"}</td>
                <td>{item.action.replaceAll("_", " ")}</td>
                <td>
                  {item.target_kind}
                  <br />
                  <code>{item.target_id}</code>
                </td>
                <td>{item.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav className="row pagination" aria-label="Audit log pages">
        {index > 1 && <Link href={"/moderation?queue=audit&page=" + (index - 1)}>Previous</Link>}
        <span>Page {index}</span>
        {items.length > 50 && (
          <Link href={"/moderation?queue=audit&page=" + (index + 1)}>Next</Link>
        )}
      </nav>
    </>
  );
}

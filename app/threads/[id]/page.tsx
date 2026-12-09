import Link from "next/link";
import { notFound } from "next/navigation";
import { activeProfile, isStaff, viewer } from "@/lib/auth";
import { one, rows } from "@/lib/db";
import { uuid } from "@/lib/model";
import { Avatar } from "../../ui/avatar";
import { ActionButton, ActionForm } from "../../ui/forms";
import { date, Heading, Markdown, ReportForm, Section } from "../../ui/present";
import { IssueStatus } from "../../ui/thread-list";
export default async function Thread({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const { profile } = await viewer();
  const th = await one<{
    title: string;
    body: string;
    created_at: Date;
    name: string;
    handle: string;
    avatar: boolean;
    diagnostics: string;
    status: string;
    kind: string;
    profile_id: string;
    href: string;
    mod_title: string;
    team_id: string;
    confirmed: boolean;
    confirmations: number;
  }>(
    "SELECT th.*,p.name,p.handle,p.avatar_upload_id IS NOT NULL AS avatar,'/mods/'||c.namespace||'/'||c.slug AS href,c.data->>'title' AS mod_title,c.team_id,EXISTS(SELECT 1 FROM confirmations WHERE thread_id=th.id AND profile_id=$2) AS confirmed,(SELECT count(*)::int FROM confirmations WHERE thread_id=th.id) AS confirmations FROM threads th JOIN profiles p ON th.profile_id=p.id JOIN public_catalog c ON c.id=th.package_id WHERE th.id=$1 AND th.hidden_at IS NULL",
    [id, profile?.id ?? null],
  );
  if (!th) notFound();
  const [comments, member] = await Promise.all([
    rows<{
      id: string;
      body: string;
      name: string;
      handle: string;
      avatar: boolean;
      created_at: Date;
    }>(
      "SELECT c.*,p.name,p.handle,p.avatar_upload_id IS NOT NULL AS avatar FROM comments c JOIN profiles p ON p.id=c.profile_id WHERE c.thread_id=$1 AND c.hidden_at IS NULL ORDER BY c.created_at LIMIT 200",
      [id],
    ),
    profile
      ? one("SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2", [
          th.team_id,
          profile.id,
        ])
      : null,
  ]);
  const write = profile && activeProfile(profile);
  const issue = th.kind === "issue";
  const closed = th.status === "closed";
  const picture = (item: { avatar: boolean; handle: string; name: string }) => (
    <Avatar src={item.avatar ? "/api/avatars/" + item.handle : null} name={item.name} />
  );
  const byline = (item: { name: string; handle: string; created_at: Date }) => (
    <>
      <Link href={"/creators/" + item.handle}>{item.name}</Link> · {date(item.created_at)}
    </>
  );
  const back = (
    <p>
      <Link
        className="link-meta link-with-glyph"
        href={th.href + "?tab=" + (issue ? "issues" : "discussion")}
      >
        <span className="action-glyph glyph-back" aria-hidden="true">
          ←
        </span>
        {th.mod_title + (issue ? " issues" : " discussions")}
      </Link>
    </p>
  );
  const statusForm = write && (member || isStaff(profile)) && (
    <ActionForm action="thread-action" fields={{ id }} label="Save status" variant="quiet">
      <label>
        Status
        <select name="status" defaultValue={th.status}>
          <option value="open">Open</option>
          {issue && (
            <>
              <option value="investigating">Investigating</option>
              <option value="fixed">Fixed</option>
              <option value="cannot_reproduce">Cannot reproduce</option>
            </>
          )}
          <option value="closed">Closed</option>
        </select>
      </label>
    </ActionForm>
  );
  const replyForm = write && !closed && (
    <div className="panel">
      <ActionForm action="thread-action" fields={{ id }} label="Post reply" reset>
        <label>
          Reply
          <textarea name="body" required minLength={5} maxLength={8000} rows={4} />
        </label>
      </ActionForm>
    </div>
  );
  if (!issue)
    return (
      <article className="reading">
        {back}
        <Heading title={th.title} kicker="Discussion" detail={closed && "Closed"} />
        <div className="panel opening-post">
          <div className="row">
            {picture(th)}
            <p className="small">{byline(th)}</p>
            {write && <ReportForm id={id} kind="thread" />}
          </div>
          <Markdown>{th.body}</Markdown>
        </div>
        <Section
          title={
            comments.length === 0
              ? "No replies yet"
              : comments.length === 1
                ? "1 reply"
                : comments.length + " replies"
          }
        >
          <ol className="conversation">
            {comments.map((item) => (
              <li key={item.id}>
                {picture(item)}
                <div className="panel">
                  <div className="row">
                    <p className="small">{byline(item)}</p>
                    {write && <ReportForm id={item.id} kind="comment" />}
                  </div>
                  <Markdown>{item.body}</Markdown>
                </div>
              </li>
            ))}
          </ol>
        </Section>
        {replyForm}
        {statusForm && <div className="panel">{statusForm}</div>}
      </article>
    );

  return (
    <article className="issue-page">
      {back}
      <Heading
        title={th.title}
        kicker="Issue"
        detail={
          <>
            Reported by {picture(th)}
            {byline(th)}
          </>
        }
      >
        {write && <ReportForm id={id} kind="thread" />}
      </Heading>
      <div className="split">
        <div>
          <div className="panel">
            <h2>What happens</h2>
            <Markdown>{th.body}</Markdown>
          </div>
          {th.diagnostics && (
            <div className="panel">
              <h2>Diagnostics</h2>
              <pre>{th.diagnostics}</pre>
            </div>
          )}
          <Section title="Replies">
            {comments.length ? (
              comments.map((item) => (
                <div className="issue-reply" key={item.id}>
                  <div className="row">
                    <p className="small">
                      {picture(item)}
                      {byline(item)}
                    </p>
                    {write && <ReportForm id={item.id} kind="comment" />}
                  </div>
                  <Markdown>{item.body}</Markdown>
                </div>
              ))
            ) : (
              <p className="muted">No replies yet.</p>
            )}
          </Section>
          {replyForm}
        </div>
        <aside className="panel issue-facts">
          <IssueStatus value={th.status} />
          <p>
            {th.confirmations === 0
              ? "No one else has confirmed this yet."
              : th.confirmations === 1
                ? "1 other player has this too."
                : th.confirmations + " other players have this too."}
          </p>
          {write && profile.id !== th.profile_id && (
            <ActionButton
              action="thread-action"
              fields={{ id, confirm: !th.confirmed }}
              label={th.confirmed ? "Remove confirmation" : "I have this issue too"}
            />
          )}
          {statusForm}
        </aside>
      </div>
    </article>
  );
}

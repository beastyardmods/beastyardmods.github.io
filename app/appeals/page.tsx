import { rows } from "@/lib/db";
import { appealable } from "@/lib/moderation";
import { creator } from "@/lib/page-auth";
import { ActionForm } from "../ui/forms";
import { date, Empty, Heading, Markdown } from "../ui/present";

export default async function MyAppeals() {
  const profile = await creator();
  const items = await rows<{
    id: string;
    action: string;
    reason: string;
    created_at: Date;
    body: string | null;
    outcome: string | null;
  }>(
    "SELECT a.id,a.action,a.reason,a.created_at,ap.body,ap.outcome FROM audit_events a LEFT JOIN appeals ap ON ap.action_id=a.id AND ap.author_id=$1 WHERE ap.id IS NOT NULL OR (" +
      appealable +
      ") ORDER BY a.id DESC LIMIT 100",
    [profile.id],
  );
  return (
    <div className="reading">
      <Heading title="Moderation and appeals" />
      {items.length ? (
        items.map((item) => (
          <article className="panel" key={item.id}>
            <h2>{item.action.replaceAll("_", " ")}</h2>
            <p className="small">{date(item.created_at)}</p>
            <p>{item.reason}</p>
            {item.body ? (
              <>
                <h3>Your appeal</h3>
                <Markdown>{item.body}</Markdown>
                <p className="muted">{item.outcome || "Awaiting a decision."}</p>
              </>
            ) : (
              <ActionForm action="appeal" label="Submit appeal" fields={{ id: item.id }} reset>
                <label>
                  What should the moderator reconsider?
                  <textarea name="body" rows={4} minLength={5} maxLength={8000} required />
                </label>
              </ActionForm>
            )}
          </article>
        ))
      ) : (
        <Empty title="No moderation decisions to appeal" />
      )}
    </div>
  );
}

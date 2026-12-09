import Link from "next/link";
import { Avatar } from "./avatar";
import { date } from "./present";

export type ThreadSummary = {
  id: string;
  title: string;
  body: string;
  status: string;
  created_at: Date;
  name: string;
  handle: string;
  avatar: boolean;
  replies: number;
  confirmations: number;
};

const issueStates: Record<string, [label: string, tone: string]> = {
  open: ["Open", "status-needs_attention"],
  investigating: ["Investigating", "status-needs_attention"],
  fixed: ["Fixed", "status-community_tested"],
  cannot_reproduce: ["Can’t reproduce", ""],
  closed: ["Closed", ""],
};

export function IssueStatus({ value }: { value: string }) {
  const [label, tone] = issueStates[value] ?? [value, ""];
  return <span className={"status " + tone}>{label}</span>;
}

const count = (value: number, one: string, many: string) =>
  value + " " + (value === 1 ? one : many);

// A preview line, so markdown punctuation and link addresses are dropped.
const excerpt = (body: string) =>
  body.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#*`>~]+/g, "");

export function IssueList({ items }: { items: ThreadSummary[] }) {
  return (
    <ul className="panel issue-list">
      {items.map((item) => (
        <li key={item.id}>
          <IssueStatus value={item.status} />
          <div>
            <Link className="queue-title" href={"/threads/" + item.id}>
              {item.title}
            </Link>
            <span className="small">
              Reported by {item.name} · {date(item.created_at)}
            </span>
          </div>
          <span className="small">
            {item.confirmations > 0 &&
              count(item.confirmations, "other has this", "others have this") + " · "}
            {count(item.replies, "reply", "replies")}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DiscussionList({ items }: { items: ThreadSummary[] }) {
  return (
    <ul className="queue-list discussion-list">
      {items.map((item) => (
        <li key={item.id}>
          <Avatar src={item.avatar ? "/api/avatars/" + item.handle : null} name={item.name} />
          <div>
            <Link className="queue-title" href={"/threads/" + item.id}>
              {item.title}
            </Link>
            <p>{excerpt(item.body)}</p>
            <span className="small">
              {item.name} · {date(item.created_at)} · {count(item.replies, "reply", "replies")}
              {item.status === "closed" && " · Closed"}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

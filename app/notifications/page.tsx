import Link from "next/link";
import { rows } from "@/lib/db";
import { creator } from "@/lib/page-auth";
import { ActionButton } from "../ui/forms";
import { date, Empty, Heading } from "../ui/present";

export default async function Notifications() {
  const profile = await creator();
  const items = await rows<{
    id: string;
    title: string;
    href: string;
    read_at: Date | null;
    created_at: Date;
  }>(
    "SELECT id,title,href,read_at,created_at FROM notifications WHERE profile_id=$1 ORDER BY created_at DESC LIMIT 100",
    [profile.id],
  );
  return (
    <div className="reading">
      <Heading title="Notifications">
        {items.some((item) => !item.read_at) && (
          <ActionButton action="read" label="Mark all read" />
        )}
      </Heading>
      {items.length ? (
        <ul className="plain-list">
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <Link href={item.href}>{item.title}</Link>
                <br />
                <time>{date(item.created_at)}</time>
              </div>
              {item.read_at ? (
                <span className="small">Read</span>
              ) : (
                <ActionButton action="read" fields={{ id: item.id }} label="Mark read" />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty title="No notifications yet" />
      )}
    </div>
  );
}

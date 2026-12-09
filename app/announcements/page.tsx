import Link from "next/link";
import { rows } from "@/lib/db";
import { date, Empty, Heading } from "../ui/present";
export default async function Announcements() {
  const items = await rows<{ id: string; title: string; published_at: Date }>(
    "SELECT id,title,published_at FROM announcements WHERE withdrawn_at IS NULL ORDER BY published_at DESC LIMIT 100",
  );
  return (
    <>
      <Heading title="Announcements" />
      {items.length ? (
        <ul className="plain-list">
          {items.map((item) => (
            <li key={item.id}>
              <Link href={"/announcements/" + item.id}>{item.title}</Link>
              <time>{date(item.published_at)}</time>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title="No announcements yet" />
      )}
    </>
  );
}

import Link from "next/link";
import { rows } from "@/lib/db";
import { creator } from "@/lib/page-auth";
import { CollectionEditor } from "../ui/collections";
import { Empty, Heading, Section } from "../ui/present";

export default async function Collections() {
  const profile = await creator();
  const items = await rows<{ id: string; title: string; public: boolean; items: number }>(
    "SELECT c.id,c.title,c.public,(SELECT count(*)::int FROM collection_items i WHERE i.collection_id=c.id) AS items FROM collections c WHERE c.owner_id=$1 ORDER BY c.updated_at DESC LIMIT 100",
    [profile.id],
  );
  return (
    <>
      <Heading title="Your collections" />
      <div className="split">
        <div>
          <Section title="Saved collections">
            {items.length ? (
              <ul className="plain-list">
                {items.map((item) => (
                  <li key={item.id}>
                    <Link href={"/collections/" + item.id}>{item.title}</Link>
                    <span className="small">
                      {item.items} packages · {item.public ? "Public" : "Private"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title="No collections yet" />
            )}
          </Section>
        </div>
        <div className="panel">
          <h2>New collection</h2>
          <CollectionEditor />
        </div>
      </div>
    </>
  );
}

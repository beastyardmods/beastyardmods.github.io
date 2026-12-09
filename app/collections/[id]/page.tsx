import Link from "next/link";
import { notFound } from "next/navigation";
import { activeProfile, viewer } from "@/lib/auth";
import { selectMod, type Mod } from "@/lib/catalog";
import { one, rows } from "@/lib/db";
import { uuid } from "@/lib/model";
import { CollectionEditor } from "../../ui/collections";
import { ActionButton } from "../../ui/forms";
import { Empty, Heading, Markdown, ModList, Section } from "../../ui/present";

export default async function Collection({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const { profile } = await viewer();
  const item = await one<{
    id: string;
    title: string;
    description: string;
    public: boolean;
    name: string;
    handle: string;
    owner_id: string;
  }>(
    "SELECT c.*,p.name,p.handle FROM collections c JOIN profiles p ON p.id=c.owner_id WHERE c.id=$1 AND (c.public OR c.owner_id=$2)",
    [id, profile?.id ?? null],
  );
  if (!item) notFound();
  const packages = await rows<Mod>(
    selectMod +
      " JOIN collection_items i ON i.package_id=c.id WHERE i.collection_id=$1 ORDER BY i.position",
    [id],
  );
  return (
    <>
      <Heading
        title={item.title}
        kicker="Collection"
        detail={
          <>
            By <Link href={"/creators/" + item.handle}>{item.name}</Link> ·{" "}
            {item.public ? "Public" : "Private"}
          </>
        }
      />
      <Markdown>{item.description}</Markdown>
      <Section title="Packages">
        {packages.length ? (
          <ModList mods={packages} layout="list" />
        ) : (
          <Empty title="No available packages in this collection" />
        )}
      </Section>
      {profile?.id === item.owner_id && activeProfile(profile) && (
        <div className="panel">
          <h2>Edit collection</h2>
          <CollectionEditor
            initial={{ id, title: item.title, description: item.description, public: item.public }}
            selected={packages.map((p) => ({ id: p.id, title: p.data.title, creator: p.creator }))}
          />
          <ActionButton
            action="collection"
            label="Delete collection"
            variant="danger"
            confirm="Delete this collection?"
            fields={{
              id,
              title: item.title,
              description: item.description,
              public: item.public,
              items: [],
              remove: true,
            }}
          />
        </div>
      )}
    </>
  );
}

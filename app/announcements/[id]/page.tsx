import { notFound } from "next/navigation";
import { one } from "@/lib/db";
import { uuid } from "@/lib/model";
import { date, Heading, Markdown } from "../../ui/present";
export default async function Announcement({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const item = await one<{ title: string; body: string; published_at: Date }>(
    "SELECT title,body,published_at FROM announcements WHERE id=$1 AND withdrawn_at IS NULL",
    [id],
  );
  if (!item) notFound();
  return (
    <article className="reading">
      <Heading title={item.title} kicker="Announcement" detail={date(item.published_at)} />
      <Markdown>{item.body}</Markdown>
    </article>
  );
}

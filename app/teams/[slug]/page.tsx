import { CreatorPage } from "../../ui/creator-page";
export default async function Team({ params }: { params: Promise<{ slug: string }> }) {
  return <CreatorPage slug={(await params).slug} personal={false} />;
}

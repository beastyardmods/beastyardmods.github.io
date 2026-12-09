import { CreatorPage } from "../../ui/creator-page";
export default async function Creator({ params }: { params: Promise<{ handle: string }> }) {
  return <CreatorPage slug={(await params).handle} personal />;
}

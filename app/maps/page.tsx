import type { Query } from "@/lib/catalog";
import { BrowsePage } from "../ui/browse";
export const metadata = { title: "Custom maps" };
export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  return <BrowsePage query={await searchParams} maps />;
}

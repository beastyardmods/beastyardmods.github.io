import type { Query } from "@/lib/catalog";
import { BrowsePage } from "../ui/browse";
export const metadata = { title: "Browse mods" };
export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  return <BrowsePage query={await searchParams} />;
}

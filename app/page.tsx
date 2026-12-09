import { viewer } from "@/lib/auth";
import { pagesHome } from "@/lib/pages-catalog";
import { HomeView } from "./ui/home-view";

export default async function Home() {
  const [content, { profile }] = await Promise.all([pagesHome(), viewer()]);
  return <HomeView content={content} profile={Boolean(profile)} />;
}

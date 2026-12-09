import { z } from "zod";
import { dependency, version } from "./model";

const pin = z.object({
  package: dependency.shape.target.refine(
    (key) => !key.startsWith("ts:"),
    "Use a native BEASTYARD package.",
  ),
  version,
});
const format = z.object({
  format: z.literal("beastyard-modpack"),
  formatVersion: z.literal(1),
  game: z.literal("gang-beasts"),
  dependencies: z.array(pin).min(1).max(100),
});

export function readPackFile(text: string) {
  if (text.length > 150_000) throw new Error("Use a BEASTYARD JSON export smaller than 150 KB.");
  const result = format.safeParse(JSON.parse(text));
  if (!result.success)
    throw new Error(result.error.issues[0]?.message ?? "Invalid modpack manifest.");
  const deps = new Map<string, string>();
  for (const item of result.data.dependencies) {
    if (deps.has(item.package) && deps.get(item.package) !== item.version)
      throw new Error("The manifest pins two versions of " + item.package + ".");
    deps.set(item.package, item.version);
  }
  return Array.from(deps, ([target, range]) => ({ target, range, optional: false }));
}

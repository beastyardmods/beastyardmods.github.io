import { rows, pool, type Connection } from "./db";
import { solvePack, type Candidate, type Requirement, type Resolution } from "./pack-solver";

export async function resolvePack(
  deps: Requirement[],
  conn: Connection = pool,
): Promise<Resolution> {
  const collected: Candidate[] = [];
  const seen = new Set<string>();
  let next = deps.filter((d) => !d.optional && !d.target.startsWith("ts:")).map((d) => d.target);
  while (next.length) {
    const keys = [...new Set(next)].filter((key) => !seen.has(key));
    if (!keys.length) break;
    keys.forEach((key) => seen.add(key));
    if (seen.size > 100)
      return { ok: false, reason: "The modpack has more than 100 required packages." } as const;
    const candidates = await rows<Candidate>(
      "SELECT r.id, r.version, p.category, t.slug || '/' || p.slug AS target, coalesce(r.data->'dependencies','[]') AS dependencies FROM releases r JOIN packages p ON p.id=r.package_id JOIN teams t ON t.id=p.team_id JOIN release_trust vt ON vt.id=r.id WHERE r.state='published' AND p.hidden_at IS NULL AND vt.trust NOT IN ('deprecated','broken') AND (t.slug || '/' || p.slug)=ANY($1::text[]) LIMIT 2001",
      [keys],
      conn,
    );
    collected.push(...candidates);
    if (collected.length > 2000)
      return { ok: false, reason: "Too many release versions to resolve this modpack." } as const;
    next = candidates.flatMap((candidate) =>
      candidate.dependencies
        .filter((d) => !d.optional && !d.target.startsWith("ts:"))
        .map((d) => d.target),
    );
  }
  return solvePack(deps, collected);
}

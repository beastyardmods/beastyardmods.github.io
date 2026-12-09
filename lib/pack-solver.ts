import semver from "semver";

export type Requirement = { target: string; range: string; optional: boolean };
export type Candidate = {
  target: string;
  version: string;
  id: string;
  category?: string;
  dependencies: Requirement[];
};
export type ExternalRequirement = { target: string; requiredBy?: string };
export type Resolution =
  | { ok: true; releases: Candidate[] }
  | { ok: false; reason: string; external?: ExternalRequirement };

export function solvePack(initial: Requirement[], candidates: Candidate[]): Resolution {
  const options = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const list = options.get(candidate.target) ?? [];
    list.push(candidate);
    options.set(candidate.target, list);
  }
  for (const list of options.values()) list.sort((a, b) => semver.rcompare(a.version, b.version));
  let attempts = 0;
  let reason = "The requirements do not have a common solution.";
  let external: ExternalRequirement | undefined;
  function fail(message: string, dependency?: ExternalRequirement) {
    reason = message;
    external = dependency;
    return undefined;
  }
  function visit(
    pending: (Requirement & { parents: string[] })[],
    selected: Map<string, Candidate>,
  ): Map<string, Candidate> | undefined {
    if (++attempts > 2000) return fail("The dependency graph exceeds the resolution limit.");
    if (!pending.length) return selected;
    const [dep, ...rest] = pending;
    if (dep.optional) return visit(rest, selected);
    if (dep.parents.includes(dep.target)) return fail("Circular dependency at " + dep.target + ".");
    if (dep.target.startsWith("ts:")) {
      const requiredBy = dep.parents.at(-1);
      const source = requiredBy ? ` Required by ${requiredBy}.` : "";
      return fail(
        `External dependency ${dep.target.slice(3)} is hosted on Thunderstore.${source} BEASTYARD modpacks can only pin and export BEASTYARD releases.`,
        { target: dep.target, requiredBy },
      );
    }
    const previous = selected.get(dep.target);
    if (previous) {
      if (semver.satisfies(previous.version, dep.range)) return visit(rest, selected);
      return fail(dep.target + " has conflicting version constraints.");
    }
    const matching =
      options.get(dep.target)?.filter((item) => semver.satisfies(item.version, dep.range)) ?? [];
    if (!matching.length)
      return fail("No available release matches " + dep.target + " " + dep.range + ".");
    for (const item of matching) {
      const next = new Map(selected).set(dep.target, item);
      const result = visit(
        [
          ...item.dependencies.map((d) => ({ ...d, parents: [...dep.parents, dep.target] })),
          ...rest,
        ],
        next,
      );
      if (result) return result;
      if (attempts > 2000) break;
    }
  }
  const result = visit(
    initial.map((d) => ({ ...d, parents: [] })),
    new Map(),
  );
  return result
    ? { ok: true, releases: [...result.values()].sort((a, b) => a.target.localeCompare(b.target)) }
    : { ok: false, reason, ...(external && { external }) };
}

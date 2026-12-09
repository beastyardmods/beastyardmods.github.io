export const hrefMod = (mod: { namespace: string; slug: string }) =>
  "/mods/" + mod.namespace + "/" + mod.slug;
export const pick = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? "";

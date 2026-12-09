import { z } from "zod";

export const appearanceLabels = { accent: "Accent", links: "Links", tint: "Surface tint" } as const;
export type AppearanceField = keyof typeof appearanceLabels;
export const appearanceThemes = ["dark", "light"] as const;
export type AppearanceTheme = (typeof appearanceThemes)[number];

const hex = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, "Use a six-digit hex color.")
  .transform((color) => color.toLowerCase());
const defaultAppearance = { accent: null, links: null, tint: null };
const themeOverrides = z.strictObject({
  accent: hex.optional(),
  links: hex.optional(),
  tint: hex.optional(),
});
export const releaseAppearance = z
  .strictObject({
    accent: hex.nullable().default(null),
    links: hex.nullable().default(null),
    tint: hex.nullable().default(null),
    dark: themeOverrides.optional(),
    light: themeOverrides.optional(),
  })
  .default(defaultAppearance);
export type ReleaseAppearance = z.infer<typeof releaseAppearance>;

export function appearanceForTheme(appearance: ReleaseAppearance, theme: AppearanceTheme) {
  const overrides = appearance[theme];
  return {
    accent: overrides?.accent ?? appearance.accent,
    links: overrides?.links ?? appearance.links,
    tint: overrides?.tint ?? appearance.tint,
  };
}

export function normalizeColor(value: string) {
  const trimmed = value.trim();
  const parsed = hex.safeParse(trimmed.startsWith("#") ? trimmed : "#" + trimmed);
  return parsed.success ? parsed.data : null;
}

type RGB = [number, number, number];
// Keep these base colors aligned with the site theme in app/style.css.
const base = {
  dark: {
    ground: "#1b1c20",
    panel: "#25272d",
    raised: "#30333b",
    accent: "#ffda4d",
    accentInk: "#17181c",
    links: "#a4dcff",
    good: "#abe6b8",
    text: ["#f5f6f8", "#c2c6ce", "#abe6b8", "#ffbac4", "#ffd5a0"],
    scrim: "#141414",
    scrimOpacity: 0.77,
  },
  light: {
    ground: "#ececee",
    panel: "#fafafb",
    raised: "#e0e1e4",
    accent: "#ffda4d",
    accentInk: "#1b1c20",
    links: "#164d81",
    good: "#225c36",
    text: ["#1b1c20", "#4c5058", "#225c36", "#8d2b3f", "#784b0f"],
    scrim: "#f2f2f2",
    scrimOpacity: 0.86,
  },
};
const rgb = (color: string) =>
  [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16)) as RGB;
const srgb = (color: RGB) =>
  "#" + color.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("");
function mix(first: string, second: string, weight: number) {
  const source = rgb(first),
    target = rgb(second);
  return srgb(
    source.map((channel, index) => channel * (1 - weight) + target[index] * weight) as RGB,
  );
}
function luminance(color: string) {
  const [r, g, b] = rgb(color).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(first: string, second: string) {
  const [a, b] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
function contrastInk(background: string) {
  return contrast("#000000", background) >= contrast("#ffffff", background) ? "#000000" : "#ffffff";
}

function readable(color: string, background: string, fallback: string) {
  return contrast(color, background) >= 4.5 ? color : fallback;
}

export function releasePalette(
  appearance: ReleaseAppearance,
  theme: AppearanceTheme,
  hasBackdrop = false,
) {
  const selected = appearanceForTheme(appearance, theme);
  const colors = base[theme];
  const toward = theme === "dark" ? "#ffffff" : "#000000";
  const artwork = mix(colors.scrim, toward, 1 - colors.scrimOpacity + 0.005);
  const ground = selected.tint ?? colors.ground;
  const panel = selected.tint ?? colors.panel;
  const raised = selected.tint ?? colors.raised;
  const [defaultInk, defaultMuted, defaultGood, defaultBad, defaultAttention] = colors.text;
  const ink = selected.tint ? contrastInk(panel) : defaultInk;
  const muted = readable(defaultMuted, panel, ink);
  const good = readable(defaultGood, panel, ink);
  const bad = readable(defaultBad, panel, ink);
  const attention = readable(defaultAttention, panel, ink);
  const accent = selected.accent ?? colors.accent;
  const accentInk = selected.accent ? contrastInk(accent) : colors.accentInk;
  const links = selected.links ?? colors.links;
  const backdrop = hasBackdrop ? artwork : ground;
  const surfaces = [ground, panel, raised];
  if (!selected.tint) {
    surfaces.push(mix(ground, colors.good, 0.06));
    if (hasBackdrop) surfaces.push(mix(panel, artwork, 0.165), mix(raised, toward, 0.055));
  }
  const focusColor = selected.accent ?? colors.links;
  const focus = surfaces.every((surface) => contrast(focusColor, surface) >= 3) ? focusColor : ink;
  const pageFocus = contrast(focusColor, backdrop) >= 3 ? focusColor : contrastInk(backdrop);
  return {
    ground,
    panel,
    raised,
    accent,
    accentInk,
    links,
    focus,
    pageFocus,
    ink,
    muted,
    good,
    bad,
    attention,
    artwork,
  };
}

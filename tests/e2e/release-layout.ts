import { expect, type Locator, type Page } from "@playwright/test";
import { appearanceThemes, releasePalette } from "../../lib/release-appearance";

export async function checkReleaseLayout(page: Page, preview?: Locator) {
  const view = (preview ?? page).locator(".release-view");
  const root = page.locator("html");
  const originalTheme = await root.getAttribute("data-theme");
  const originalViewport = page.viewportSize();
  await expect(view).toBeVisible();
  try {
    for (const theme of appearanceThemes) {
      await root.evaluate((el, theme) => (el.dataset.theme = theme), theme);
      const { ground, panel, raised, accent, accentInk, links } = releasePalette(
        { accent: null, links: null, tint: null },
        theme,
      );
      for (const [property, value] of Object.entries({
        "--ground": ground,
        "--panel": panel,
        "--raised": raised,
        "--accent": accent,
        "--accent-ink": accentInk,
        "--link": links,
      })) {
        await expect(root).toHaveCSS(property, value);
      }
      for (const width of [390, 820, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await view.evaluate((el, preview) => {
          const frame = el.parentElement!;
          const scroll = preview ? frame.parentElement! : document.documentElement;
          const content = el.querySelector(".detail-main")!;
          const sidebar = el.querySelector(".release-compatibility")!;
          const reading = el.querySelector(".release-reading")!;
          const prose = reading.querySelector(".markdown")!;
          const tabs = el.querySelector(".subnav")!;
          const icon = el.querySelector(".package-heading-art img");
          const artwork = el.querySelector(".release-backdrop img");
          const cover = el.querySelector(".package-cover");
          const rect = (node: Element) => node.getBoundingClientRect();
          const frameRect = rect(frame);
          const aligned =
            preview ||
            [".site-header > .frame", ".site-footer > .frame"].every((selector) => {
              const other = rect(document.querySelector(selector)!);
              return (
                Math.abs(other.left - frameRect.left) < 1 &&
                Math.abs(other.width - frameRect.width) < 1
              );
            });
          const tabStyle = getComputedStyle(tabs);
          return {
            frameWidth: frameRect.width,
            available: frame.parentElement!.clientWidth,
            overflow: scroll.scrollWidth - scroll.clientWidth,
            aligned,
            mainRight: rect(content).right,
            mainBottom: rect(content).bottom,
            sidebarX: rect(sidebar).left,
            sidebarY: rect(sidebar).top,
            sidebarWidth: rect(sidebar).width,
            proseWidth: rect(prose).width,
            proseCap: parseFloat(getComputedStyle(prose).maxWidth),
            readingColor: getComputedStyle(reading).backgroundColor,
            sidebarColor: getComputedStyle(sidebar).backgroundColor,
            tint: getComputedStyle(el).getPropertyValue("--release-tint-color").trim(),
            tabBackground: tabStyle.backgroundColor,
            tabDivider: tabStyle.borderBottomWidth,
            iconFilter: icon ? getComputedStyle(icon).filter : "none",
            artworkFilter: artwork ? getComputedStyle(artwork).filter : null,
            coverWidth: cover ? rect(cover).width : null,
            mainWidth: rect(content).width,
          };
        }, Boolean(preview));
        const at = `${theme} at ${width}px`;
        expect(layout.frameWidth, at).toBeCloseTo(Math.min(1600, layout.available), 0);
        expect(layout.aligned, at).toBe(true);
        expect(layout.overflow, at).toBeLessThanOrEqual(1);
        if (width >= 1440) {
          expect(layout.sidebarX, at).toBeGreaterThan(layout.mainRight);
          expect(layout.sidebarWidth, at).toBeGreaterThanOrEqual(304);
          expect(layout.sidebarWidth, at).toBeLessThanOrEqual(384);
        } else {
          expect(layout.sidebarY, at).toBeGreaterThan(layout.mainBottom);
        }
        expect(layout.proseCap, at).toBeLessThan(800);
        expect(layout.proseWidth, at).toBeLessThanOrEqual(layout.proseCap + 1);
        if (layout.tint && layout.tint !== "transparent")
          expect(layout.readingColor, at).toBe(layout.sidebarColor);
        else expect(layout.readingColor, at).not.toBe(layout.sidebarColor);
        expect(layout.tabBackground, at).toBe("rgba(0, 0, 0, 0)");
        expect(layout.tabDivider, at).toBe("1px");
        expect(layout.iconFilter, at).toBe("none");
        if (layout.artworkFilter) expect(layout.artworkFilter, at).toBe("blur(2px)");
        if (layout.coverWidth !== null)
          expect(layout.coverWidth, at).toBeCloseTo(layout.mainWidth, 0);

        const trigger = view.locator(".other-downloads summary");
        if ((await trigger.count()) && (width === 390 || width === 1920)) {
          await trigger.focus();
          const heading = view.locator(".package-heading");
          const before = await heading.boundingBox();
          await trigger.press("Enter");
          await expect(view.locator(".other-downloads .dropdown-panel")).toBeVisible();
          expect(await heading.boundingBox(), at).toEqual(before);
          await trigger.press("Escape");
          await expect(view.locator(".other-downloads .dropdown-panel")).toBeHidden();
          await expect(trigger).toBeFocused();
        }
      }
      await checkReleaseContrast(view);
    }
    if (await view.locator(".release-backdrop").count()) {
      const session = await page.context().newCDPSession(page);
      try {
        await session.send("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
        });
        const reading = view.locator(".release-reading").first();
        await expect(reading).toHaveCSS("--release-frost-opacity", "100%");
        await expect(reading).toHaveCSS("backdrop-filter", "none");
        await expect(view.locator(".release-backdrop img")).toHaveCSS("filter", "blur(2px)");
      } finally {
        await session.send("Emulation.setEmulatedMedia", { features: [] });
        await session.detach();
      }
    }
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
    await root.evaluate((el, theme) => {
      if (theme === null) delete el.dataset.theme;
      else el.dataset.theme = theme;
    }, originalTheme);
  }
}

async function checkReleaseContrast(view: Locator) {
  const activeTab = view.locator(".subnav [aria-current]");
  const underline = await activeTab.evaluate((el) => {
    const style = getComputedStyle(el);
    const swatch = document.createElement("span");
    swatch.style.color = style.getPropertyValue("--selection");
    el.append(swatch);
    const color = getComputedStyle(swatch).color;
    swatch.remove();
    return { painted: style.boxShadow, expected: color + " 0px -2px 0px 0px inset" };
  });
  expect(underline.painted).toBe(underline.expected);
  await expect(view.locator(".compatibility-line a")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  await activeTab.press("Tab");
  await activeTab.focus();
  await expect(activeTab).toHaveCSS("outline-style", "solid");
  const ratios = await view.evaluate((el) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const style = getComputedStyle(el);
    const color = (value: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const over = (front: number[], back: number[]) =>
      front
        .slice(0, 3)
        .map((value, i) => (value * front[3]) / 255 + back[i] * (1 - front[3] / 255));
    const luminance = (values: number[]) =>
      values.slice(0, 3).reduce((sum, channel, i) => {
        const value = channel / 255;
        return (
          sum +
          [0.2126, 0.7152, 0.0722][i] *
            (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
        );
      }, 0);
    const contrast = (foreground: number[], background: number[]) => {
      const a = luminance(foreground),
        b = luminance(background);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };
    const token = (name: string, source = style) =>
      color(source.getPropertyValue(name).trim() || "transparent");
    const ground = token("--ground");
    const scrim = token("--release-scrim");
    scrim[3] = (255 * parseFloat(style.getPropertyValue("--release-scrim-middle"))) / 100;
    const backgrounds = el.querySelector(".release-backdrop")
      ? [over(scrim, [0, 0, 0]), over(scrim, [255, 255, 255])]
      : [ground];
    const panels = [".release-reading", ".release-compatibility"].map((selector) =>
      getComputedStyle(el.querySelector(selector)!),
    );
    const surfaces = backgrounds.flatMap((base) => [
      { base, source: style },
      ...panels.map((source) => ({ base: over(color(source.backgroundColor), base), source })),
    ]);
    const theme = document.documentElement.dataset.theme ?? "dark";
    const custom = el.getAttribute("data-custom-appearance")?.split(" ").includes(theme);
    const textTokens = custom ? ["--ink", "--muted"] : ["--ink", "--muted", "--link"];
    const text = Math.min(
      ...surfaces.flatMap(({ base, source }) =>
        textTokens.map((name) => contrast(token(name, source), base)),
      ),
    );
    const focus = color(getComputedStyle(el.querySelector(".subnav [aria-current]")!).outlineColor);
    return {
      text,
      focus: Math.min(...backgrounds.map((base) => contrast(focus, base))),
      button: contrast(token("--accent-ink"), token("--accent")),
    };
  });
  expect(ratios.text).toBeGreaterThanOrEqual(4.5);
  expect(ratios.focus).toBeGreaterThanOrEqual(3);
  expect(ratios.button).toBeGreaterThanOrEqual(4.5);
}

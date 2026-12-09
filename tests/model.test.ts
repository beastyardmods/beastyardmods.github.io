import assert from "node:assert/strict";
import { test } from "node:test";
import { readPackFile } from "../lib/pack-format";
import {
  releaseData,
  releaseGaps,
  version,
  videoEmbed,
  versionNeeded,
  thunderstoreIconUrl,
  isBuildNumber,
} from "../lib/model";
import { solvePack, type Candidate, type Requirement } from "../lib/pack-solver";
import {
  appearanceForTheme,
  contrast,
  normalizeColor,
  releaseAppearance,
  releasePalette,
} from "../lib/release-appearance";
import { clearGalleryImage, galleryArtwork } from "../lib/listing-fields";
import { downloadName } from "../lib/package-formats";

const dep = (target: string, range = "*", optional = false): Requirement => ({
  target,
  range,
  optional,
});
const candidate = (
  target: string,
  version: string,
  dependencies: Requirement[] = [],
): Candidate => ({ target, version, id: target + "@" + version, dependencies });

test("custom colors stay readable", () => {
  assert.deepEqual(releaseData.parse({}).appearance, { accent: null, links: null, tint: null });
  assert.equal(normalizeColor(" C13Ea2 "), "#c13ea2");
  assert.equal(normalizeColor("#abc"), null);
  assert.equal(releaseAppearance.safeParse({ tint: "url(/image.png)" }).success, false);
  for (const theme of ["dark", "light"] as const) {
    for (const hasBackdrop of [false, true]) {
      for (const [accent, links, tint] of [
        ["#000000", "#000000", "#000000"],
        ["#ffffff", "#ffffff", "#ffffff"],
        ["#e32400", "#eebc00", "#03621d"],
        ["#d4371c", "#eebc00", "#a3cbfb"],
        ["#e73356", "#e73356", "#279b97"],
      ]) {
        const palette = releasePalette({ accent, links, tint }, theme, hasBackdrop);
        assert.equal(palette.accent, accent);
        assert.equal(palette.links, links);
        for (const surface of [palette.ground, palette.panel, palette.raised]) {
          assert.equal(surface, tint);
          for (const text of [
            palette.ink,
            palette.muted,
            palette.good,
            palette.bad,
            palette.attention,
          ]) {
            assert.ok(contrast(text, surface) >= 4.5);
          }
          assert.ok(contrast(palette.focus, surface) >= 3);
        }
        const page = hasBackdrop ? palette.artwork : palette.ground;
        assert.ok(contrast(palette.pageFocus, page) >= 3);
        assert.ok(contrast(accent, palette.accentInk) >= 4.5);
      }
    }
  }
});

test("per-theme color overrides", () => {
  const shared = { accent: "#e73356", links: "#003355", tint: null };
  const darkOnly = releaseAppearance.parse({ ...shared, dark: { accent: "#7ED4A6" } });
  assert.deepEqual(appearanceForTheme(darkOnly, "dark"), { ...shared, accent: "#7ed4a6" });
  assert.deepEqual(releasePalette(darkOnly, "light", true), releasePalette(shared, "light", true));
  const both = releaseAppearance.parse({ ...darkOnly, light: { tint: "#976bc4" } });
  assert.deepEqual(releasePalette(both, "dark", true), releasePalette(darkOnly, "dark", true));
  assert.notEqual(
    releasePalette(both, "light", true).panel,
    releasePalette(shared, "light", true).panel,
  );
  assert.equal(releaseAppearance.safeParse({ light: { tint: "red" } }).success, false);
  assert.equal(releaseAppearance.safeParse({ dark: { unknown: "#ffffff" } }).success, false);
});

test("cover and background selection", () => {
  const images = [
    { id: "first", caption: "" },
    { id: "second", caption: "" },
  ];
  const both = { coverStyle: "both", coverImageId: "first", backgroundImageId: "second" } as const;
  assert.equal(releaseData.parse({}).backgroundImageId, null);
  assert.deepEqual(galleryArtwork(images, both), { cover: images[0], background: images[1] });
  assert.deepEqual(galleryArtwork(images, { ...both, coverStyle: "inline" }), {
    cover: images[0],
    background: undefined,
  });
  assert.deepEqual(galleryArtwork(images, clearGalleryImage(both, "second")), {
    cover: images[0],
    background: images[0],
  });
  assert.equal(clearGalleryImage(both, "first").backgroundImageId, "second");
});

test("version string validation", () => {
  assert.equal(version.safeParse("1.2.3").success, true);
  assert.equal(version.safeParse("1.2.3-beta.1").success, true);
  assert.equal(version.safeParse("1.2.3+123").success, false);
  assert.equal(version.safeParse("1.02.3").success, false);
  const data = releaseData.parse({});
  assert.equal(data.online, "unknown");
  assert.equal(data.loader, "Unknown");
  assert.deepEqual(data.gameVersions, []);
  assert.ok(releaseGaps(data, "map").includes("map credits"));
});

test("video embeds: YouTube and Vimeo only", () => {
  assert.equal(
    videoEmbed("https://youtu.be/123456789ab"),
    "https://www.youtube-nocookie.com/embed/123456789ab",
  );
  assert.equal(videoEmbed("https://vimeo.com/12345678"), "https://player.vimeo.com/video/12345678");
  assert.equal(videoEmbed("https://www.youtube.com.example.test/watch?v=123456789ab"), null);
  assert.equal(videoEmbed("https://person@www.youtube.com/watch?v=123456789ab"), null);
  assert.equal(videoEmbed("http://youtube.com/watch?v=123456789ab"), null);
});

test("modpack solver backtracks", () => {
  const out = solvePack(
    [dep("yard/tool"), dep("yard/lib", "^1.0.0")],
    [
      candidate("yard/tool", "1.0.0", [dep("yard/lib", "^1.0.0")]),
      candidate("yard/tool", "2.0.0", [dep("yard/lib", "^2.0.0")]),
      candidate("yard/lib", "1.4.0"),
      candidate("yard/lib", "2.2.0"),
    ],
  );
  assert.ok(out.ok);
  assert.deepEqual(
    out.releases.map((r) => r.id),
    ["yard/lib@1.4.0", "yard/tool@1.0.0"],
  );
});

test("modpack errors and cycles", () => {
  const fixtures = [
    { roots: [dep("yard/missing")], items: [], message: /No available release/ },
    { roots: [dep("ts:Someone/External", "1.0.0")], items: [], message: /External dependency/ },
    {
      roots: [dep("yard/tool")],
      items: [
        candidate("yard/tool", "1.0.0", [dep("yard/lib")]),
        candidate("yard/lib", "1.0.0", [dep("yard/tool")]),
      ],
      message: /Circular dependency/,
    },
    {
      roots: [dep("yard/tool", "^1.0.0"), dep("yard/tool", "^2.0.0")],
      items: [candidate("yard/tool", "1.0.0"), candidate("yard/tool", "2.0.0")],
      message: /conflicting version constraints/,
    },
  ];
  for (const { roots, items, message } of fixtures) {
    const out = solvePack(roots, items);
    assert.ok(!out.ok);
    assert.match(out.reason, message);
  }
  assert.deepEqual(solvePack([dep("yard/missing", "*", true)], []), { ok: true, releases: [] });
  const transitive = solvePack(
    [dep("yard/map")],
    [candidate("yard/map", "1.0.0", [dep("ts:CementGB/CementGB", "4.6.2")])],
  );
  assert.ok(!transitive.ok);
  assert.deepEqual(transitive.external, { target: "ts:CementGB/CementGB", requiredBy: "yard/map" });
  assert.match(transitive.reason, /Required by yard\/map/);
});

test("modpack import", () => {
  const envelope = { format: "beastyard-modpack", formatVersion: 1, game: "gang-beasts" };
  assert.deepEqual(
    readPackFile(
      JSON.stringify({ ...envelope, dependencies: [{ package: "yard/tool", version: "2.0.0" }] }),
    ),
    [dep("yard/tool", "2.0.0")],
  );
  assert.throws(
    () =>
      readPackFile(
        JSON.stringify({
          ...envelope,
          dependencies: [
            { package: "yard/tool", version: "2.0.0" },
            { package: "yard/tool", version: "1.0.0" },
          ],
        }),
      ),
    /pins two versions/,
  );
});

test("download names follow Thunderstore", () => {
  const release = {
    author: "Minimack Studios",
    namespace: "minimackstudios",
    slug: "air-ship",
    version: "1.1.1",
  };
  assert.equal(downloadName(release, "Airship"), "MinimackStudios-Airship-1.1.1.zip");
  assert.equal(
    downloadName(release, "Café Air-ship!", "thunderstore"),
    "MinimackStudios-Cafe_Air_ship-1.1.1-thunderstore.zip",
  );
  // A title with no Latin letters or digits falls back to the slug.
  assert.equal(downloadName(release, "飛行船"), "MinimackStudios-air_ship-1.1.1.zip");
});

test("dependency versions read as words", () => {
  assert.equal(versionNeeded("0.7.1"), "0.7.1");
  assert.equal(versionNeeded(">=4.2.2 <4.6.0"), "4.2.2 or newer, below 4.6.0");
  assert.equal(versionNeeded("^1.2.0"), "1.2.0 or newer, below 2.0.0");
  assert.equal(versionNeeded(">=1.0.0"), "1.0.0 or newer");
  assert.equal(versionNeeded("*"), "any");
});

test("Thunderstore icons use the lowest allowed version", () => {
  assert.equal(
    thunderstoreIconUrl("ts:CementGB/CementGB", ">=4.2.2 <4.6.0"),
    "https://gcdn.thunderstore.io/live/repository/icons/CementGB-CementGB-4.2.2.png",
  );
  assert.equal(thunderstoreIconUrl("team/package", "1.0.0"), undefined);
});

test("game builds must be plain numbers", () => {
  assert.ok(["1.27", "1.28.1", "2"].every(isBuildNumber));
  assert.ok(![">=1.27", "1.28 (only ones tested)", "v1.27", "1."].some(isBuildNumber));
  const data = releaseData.parse({ title: "Crane", gameVersions: ["1.27", ">=1.28"] });
  assert.ok(releaseGaps(data, "gameplay").some((gap) => gap.includes("“>=1.28”")));
});

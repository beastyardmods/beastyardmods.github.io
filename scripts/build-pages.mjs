import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const raw = process.env.PAGES_BACKEND_URL;
if (!raw) throw new Error("Set PAGES_BACKEND_URL to BEASTYARD’s public backend URL.");
const url = new URL(raw);
const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
if (
  raw !== url.origin ||
  (url.protocol !== "https:" &&
    !(loopback && url.protocol === "http:" && process.env.CI !== "true"))
) {
  throw new Error("PAGES_BACKEND_URL must be an HTTPS origin without a trailing slash.");
}

const output = new URL("../dist/pages/", import.meta.url);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: { beastyard: "pages-site/main.tsx" },
  outdir: fileURLToPath(output),
  bundle: true,
  format: "esm",
  target: ["es2022"],
  minify: true,
  external: ["/fonts/*"],
  alias: {
    "next/link": fileURLToPath(new URL("../pages-site/navigation.tsx", import.meta.url)),
    "next/navigation": fileURLToPath(new URL("../pages-site/navigation.tsx", import.meta.url)),
  },
  define: {
    __BEASTYARD_BACKEND__: JSON.stringify(url.origin),
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
});

const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Dependency icons come straight from Thunderstore.
  "img-src 'self' https://gcdn.thunderstore.io " + url.origin,
  "font-src 'self'",
  "connect-src " + url.origin,
  "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");
const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta name="description" content="Browse Gang Beasts mods and maps, check compatibility, and download published releases.">
  <title>BEASTYARD | Gang Beasts mods &amp; maps</title>
  <link rel="icon" href="/logo.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/beastyard.css">
  <script type="module" src="/beastyard.js"></script>
</head>
<body><div id="root"></div><noscript>Enable JavaScript to browse BEASTYARD.</noscript></body>
</html>
`;
await Promise.all(
  [
    "",
    "browse/",
    "maps/",
    "mod/",
    "guides/",
    "ranking/",
    "about/",
    "contact/",
    "rules/",
    "privacy/",
    "auth-return/",
  ].map(async (path) => {
    const directory = new URL(path, output);
    await mkdir(directory, { recursive: true });
    await writeFile(
      new URL("index.html", directory),
      path === "auth-return/"
        ? html.replace(
            '<meta name="referrer" content="strict-origin-when-cross-origin">',
            '<meta name="referrer" content="no-referrer">\n  <meta name="robots" content="noindex">',
          )
        : html,
    );
  }),
);
await Promise.all([
  writeFile(new URL(".nojekyll", output), ""),
  writeFile(new URL("404.html", output), html),
  cp(new URL("../public/logo.svg", import.meta.url), new URL("logo.svg", output)),
  cp(new URL("../public/fonts/", import.meta.url), new URL("fonts/", output), { recursive: true }),
]);
console.log("Built the GitHub Pages frontend in dist/pages.");

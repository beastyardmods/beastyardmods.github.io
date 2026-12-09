import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { one, pool, rows } from "../../lib/db";
import { releasePalette } from "../../lib/release-appearance";
import { checkReleaseLayout } from "./release-layout";

const password = "yard-test-password-" + randomBytes(6).toString("hex");
const mail = process.env.MAILPIT_URL || "http://localhost:8025";
const original = new URL(process.env.E2E_BASE_URL || "http://localhost:3000").origin;
const suffix = Date.now().toString(36);
const credentials = (label: string) => ({
  name: "QA " + label,
  handle: "qa-" + label.toLowerCase() + "-" + suffix,
  email: label.toLowerCase() + "-" + suffix + "@beastyard.test",
});

async function mailLink(email: string, subject: string) {
  let href = "";
  await expect
    .poll(
      async () => {
        const res = await fetch(mail + "/api/v1/search?query=" + encodeURIComponent("to:" + email));
        const result = (await res.json()) as { messages?: { ID: string; Subject: string }[] };
        const newest = result.messages?.find((message) => message.Subject.includes(subject));
        if (!newest) return false;
        const msg = (await (await fetch(mail + "/api/v1/message/" + newest.ID)).json()) as {
          Text: string;
        };
        href = msg.Text.match(/https?:\/\/[^\s<>]+/)?.[0] ?? "";
        return Boolean(href);
      },
      { timeout: 25_000 },
    )
    .toBe(true);
  return href;
}

async function submitAuth(page: Page, button: string, endpoint: string) {
  const send = () =>
    Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/auth/" + endpoint,
      ),
      page.getByRole("button", { name: button, exact: true }).click(),
    ]);
  const [response] = await send();
  if (response.status() === 429) {
    const retryAfter = Number(response.headers()["retry-after"]);
    const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(60, retryAfter) : 60;
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    const [retried] = await send();
    expect(retried.status()).not.toBe(429);
  }
}

// New accounts start in the technical editor, which most of these tests drive.
const useEditor = (page: Page, mode: "visual" | "technical") =>
  page.context().addCookies([{ name: "beastyard-editor", value: mode, url: original }]);

async function register(page: Page, user: ReturnType<typeof credentials>) {
  await useEditor(page, "technical");
  await page.goto("/register");
  await page.getByLabel("Display name").fill(user.name);
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(password);
  await submitAuth(page, "Create account", "sign-up/email");
  await expect(page.getByText("Check your inbox for a verification link.")).toBeVisible();
  await page.goto(await mailLink(user.email, "Verify"));
  await expect(page.getByText("Email verified. You can sign in.")).toBeVisible();
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(password);
  await submitAuth(page, "Sign in", "sign-in/email");
  await expect(page.getByRole("heading", { name: "Set up your creator profile" })).toBeVisible();
  await page.getByLabel("Public handle").fill(user.handle);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("heading", { name: "Creator studio" })).toBeVisible();
}

async function action(page: Page, cmd: string, body: unknown, expected = 200) {
  const res = await page.request.post("/api/actions/" + cmd, {
    headers: { Origin: original },
    data: body,
  });
  const data = await res.json();
  expect(res.status(), JSON.stringify(data)).toBe(expected);
  return data as { href?: string; revision?: number; error?: string };
}

// Aborts one upload. The route stays registered because removing it with `times: 1`
// can leave the request that follows hanging in the browser.
async function cutNextUpload(page: Page) {
  let cut = false;
  await page.route("**/api/uploads/**", (route) => {
    if (cut) return route.fallback();
    cut = true;
    return route.abort();
  });
}

async function zip(page: Page, file: string, format = "mod") {
  await page.getByLabel("ZIP format").selectOption(format);
  const transfer = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      new URL(response.url()).pathname.startsWith("/api/uploads/"),
  );
  await page.getByLabel("Package ZIP").setInputFiles(file);
  expect((await transfer).ok()).toBe(true);
  await expect(page.getByText("ZIP received.", { exact: true })).toBeVisible({ timeout: 30_000 });
}

async function dropFile(page: Page, label: string, file: string, mime: string) {
  const transfer = await page.evaluateHandle(
    ({ bytes, name, mime }) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(bytes)], name, { type: mime }));
      return data;
    },
    { bytes: Array.from(await readFile(file)), name: basename(file), mime },
  );
  try {
    await page
      .locator(".gallery-drop")
      .filter({ has: page.getByLabel(label, { exact: true }) })
      .dispatchEvent("drop", { dataTransfer: transfer });
  } finally {
    await transfer.dispose();
  }
}

async function expectViewportBackdrop(page: Page, preview = false) {
  const surface = preview
    ? page.getByRole("dialog", { name: "Public listing preview" })
    : page.locator("main");
  const result = await surface.locator(".release-backdrop").evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return {
      position: getComputedStyle(el).position,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      viewport: [document.body.clientWidth, innerWidth, innerHeight],
    };
  });
  expect(result.position).toBe("fixed");
  expect(result.x).toBe(0);
  expect(result.y).toBe(0);
  expect(result.width).toBeGreaterThanOrEqual(result.viewport[0]);
  expect(result.width).toBeLessThanOrEqual(result.viewport[1]);
  expect(result.height).toBeCloseTo(result.viewport[2]);
}

async function firstGalleryColor(page: Page) {
  return page
    .locator(".gallery-editor img")
    .first()
    .evaluate(async (element) => {
      const image = element as HTMLImageElement;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.drawImage(
        image,
        Math.floor(image.naturalWidth / 2),
        Math.floor(image.naturalHeight / 2),
        1,
        1,
        0,
        0,
        1,
        1,
      );
      return (
        "#" +
        Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), (channel) =>
          channel.toString(16).padStart(2, "0"),
        ).join("")
      );
    });
}

function archiveEntries(bytes: Buffer) {
  const output = execFileSync(
    "python3",
    [
      "-c",
      `import io,json,sys,zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    print(json.dumps({item.filename: archive.read(item).hex() for item in archive.infolist() if not item.is_dir()}))`,
    ],
    { input: bytes },
  );
  const hex = JSON.parse(output.toString()) as Record<string, string>;
  return Object.fromEntries(
    Object.entries(hex).map(([name, value]) => [name, Buffer.from(value, "hex")]),
  );
}

async function submit(page: Page, accepted = true) {
  const disclosure = page.getByLabel("AI assistance");
  if ((await disclosure.inputValue()) === "undisclosed") await disclosure.selectOption("none");
  await page.getByRole("button", { name: "Submit for review" }).click();
  await page
    .getByRole("dialog", { name: "Confirm your submission" })
    .getByRole("button", { name: "Confirm and submit" })
    .click();
  if (!accepted) return;
  const notice = page.getByRole("dialog", { name: "Submitted for review" });
  await expect(notice).toContainText("1 to 24 hours");
  await expect(notice.getByRole("link", { name: "beastyardmail@gmail.com" })).toBeVisible();
  await notice.getByRole("button", { name: "OK" }).click();
  await expect(notice).toBeHidden();
}
async function expectNoHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(() => {
      const top = scrollY;
      scrollTo({ left: 10000, top, behavior: "instant" });
      const horizontal = scrollX;
      scrollTo({ left: 0, top, behavior: "instant" });
      return horizontal;
    }),
  ).toBe(0);
}

async function checkDownloadDropdown(page: Page, touch = false) {
  const summary = page.locator(".other-downloads summary");
  const panel = page.locator(".other-downloads .dropdown-panel");
  const primary = page.getByRole("link", { name: /Download mod files/ });
  const title = page.locator(".package-heading h1");
  const position = async () => {
    const [button, heading, scroll] = await Promise.all([
      primary.boundingBox(),
      title.boundingBox(),
      page.evaluate(() => scrollY),
    ]);
    return [button, heading].map((box) => box && { ...box, y: box.y + scroll });
  };
  await expect(summary).toBeVisible();
  const before = await position();
  if (touch) await summary.tap();
  else await summary.press("Enter");
  await expect(panel).toBeVisible();
  expect(await position()).toEqual(before);
  const bounds = (await panel.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await expect(panel.getByRole("link", { name: "Download Thunderstore package" })).toBeVisible();
  if (touch) {
    await page.locator(".package-heading h1").tap();
  } else {
    await panel.click({ position: { x: 4, y: 4 } });
    await expect(panel).toBeVisible();
    await summary.press("Escape");
    await expect(summary).toBeFocused();
    await expect(panel).toBeHidden();
    await summary.click();
    await title.click();
  }
  await expect(panel).toBeHidden();
  expect(await position()).toEqual(before);
}

async function checkReleaseLinks(page: Page, theme: "dark" | "light") {
  const accentText = theme === "dark" ? "rgb(164, 220, 255)" : "rgb(22, 77, 129)";
  const readme = page.getByRole("link", { name: "Fixture reading", exact: true });
  await expect(readme).toHaveCSS("color", accentText);
  await expect(readme).toHaveCSS("text-decoration-line", "underline");
  await expect(readme.locator(".action-glyph")).toHaveCount(0);
  const category = page.locator("main").getByRole("link", { name: "Maps", exact: true });
  await expect(category).toHaveCSS("color", accentText);
  await expect(category).toHaveCSS("text-decoration-line", "none");
  await expect(category.locator(".glyph-back")).toHaveAttribute("aria-hidden", "true");
  const compatibility = page.getByRole("link", { name: "Compatibility", exact: true });
  // The shortcut is only offered where the compatibility panel sits below the page.
  if (page.viewportSize()!.width < 992) {
    await expect(compatibility).toHaveCSS("color", accentText);
    await expect(compatibility).toHaveCSS("text-decoration-line", "none");
  } else await expect(compatibility).toHaveCount(0);
  const download = page.getByRole("link", { name: "Download mod files · 1 KB", exact: true });
  await expect(download).toHaveCSS("background-color", "rgb(255, 218, 77)");
  await expect(download.locator(".glyph-download")).toHaveAttribute("aria-hidden", "true");
  const source = page.getByRole("link", { name: "Source repository", exact: true });
  await expect(source.locator(".glyph-external")).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(".wordmark span").first()).toHaveCSS(
    "color",
    theme === "dark" ? "rgb(255, 218, 77)" : accentText,
  );
  await expect(
    page.getByRole("link", { name: "Read installation instructions", exact: true }),
  ).toHaveClass("button quiet");
  if (theme === "dark") {
    await readme.hover();
    await expect(readme).toHaveCSS("text-decoration-thickness", "2px");
    await category.press("Tab");
    const author = page.locator(".heading-detail a");
    await expect(author).toBeFocused();
    await expect(author).toHaveCSS("text-decoration-line", "underline");
    await expect(author).toHaveCSS("outline-color", accentText);
    await expect(author).toHaveCSS("outline-style", "solid");
    await expect(author).toHaveCSS("outline-width", "3px");
  }
}

test("publish and download a release", async ({ browser, page }, info) => {
  test.setTimeout(210_000);
  expect(process.env.BEASTYARD_TEST_DB, "Use an isolated test database for this suite.").toBe("1");
  await page.addInitScript(() => {
    Object.defineProperty(window, "EyeDropper", {
      configurable: true,
      value: class {
        async open() {
          if (document.documentElement.dataset.cancelSampler === "true")
            throw new DOMException("Canceled", "AbortError");
          return { sRGBHex: "#36A2D0" };
        }
      },
    });
  });
  const workspace = await mkdtemp(join(tmpdir(), "by-fixture-"));
  execFileSync("python3", ["tests/e2e/fixture_zip.py", workspace]);
  const author = credentials("Creator");
  const moderator = credentials("Moderator");
  const player = credentials("Player");
  const title = "Test Yard Arena " + suffix;
  const authorSlug = "yard-arena-" + suffix;
  const slugPath = "/mods/" + author.handle + "/" + authorSlug;

  const staffContext = await browser.newContext();
  const playerContext = await browser.newContext();
  const staff = await staffContext.newPage();
  const visitor = await playerContext.newPage();

  await register(page, author);
  await register(staff, moderator);
  await register(visitor, player);
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/operator.ts", "grant-admin", moderator.handle],
    { stdio: "pipe" },
  );

  await page.getByLabel("Package title").fill(title);
  await page.getByLabel("Package URL name").fill(authorSlug);
  await page.getByLabel("Category").selectOption("map");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/studio\/releases\//);
  const releaseId = page.url().split("/").pop()!;
  expect((await visitor.goto("/studio/releases/" + releaseId))?.status()).toBe(404);
  expect((await visitor.request.get("/api/releases/" + releaseId + "/archive")).status()).toBe(403);
  expect((await visitor.request.get("/api/downloads/" + releaseId)).status()).toBe(404);
  await action(
    visitor,
    "decision",
    { id: releaseId, decision: "approve", reason: "Permission check." },
    403,
  );
  expect(
    (await page.request.post("/api/actions/submit", { data: { id: releaseId } })).status(),
  ).toBe(403);
  await page.goto("/studio/releases/" + releaseId);
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(
    page.getByText("Choose an AI disclosure before submitting.", { exact: true }),
  ).toBeVisible();
  await action(page, "submit", { id: releaseId, revision: 0, disclosure: "none" }, 400);
  await page.getByLabel("Release version").fill("1.0.0");
  await page
    .getByLabel("Summary")
    .fill("An inert map fixture used to verify the complete publication workflow.");
  await page
    .getByLabel("Description", { exact: true })
    .fill(
      "This package represents a workshop arena in the automated acceptance environment. It contains an inert text file. [Fixture reading](https://example.com/reading).",
    );
  await page.getByLabel("Website or source repository").fill("https://example.com/source");
  await page.getByLabel("Video preview").fill("https://www.youtube.com/watch?v=M7lc1UVf-VE");
  await page
    .getByLabel("Installation instructions", { exact: true })
    .fill("For this test, inspect the downloaded archive.");
  await page
    .getByLabel("What changed", { exact: true })
    .fill("Added an isolated acceptance fixture.");
  await page
    .getByLabel("Known limitations", { exact: true })
    .fill("This archive contains no playable game content.");
  await page.getByLabel("Supported modes").fill("Melee");
  await page.getByLabel("Recommended player count").fill("2 to 4");
  await page.getByLabel("Map credits", { exact: true }).fill("BEASTYARD automated testing");
  await page.getByRole("button", { name: "Expand Map credits editor" }).press("Enter");
  const draftCredits = page.getByRole("dialog", { name: "Map credits" });
  await expect(draftCredits.getByRole("textbox", { name: "Map credits" })).toHaveValue(
    "BEASTYARD automated testing",
  );
  await draftCredits.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("#draft-mapCredits")).toBeFocused();
  await page.getByLabel("Supported Gang Beasts builds").fill("99.9");
  await page.getByRole("combobox", { name: "Mod loader", exact: true }).selectOption("MelonLoader");
  await page.getByLabel("Windows", { exact: true }).check();
  await page.getByLabel("AI assistance").selectOption("primarily_generated");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Expand What changed editor" }).press("Enter");
  const editor = page.getByRole("dialog", { name: "What changed" });
  const fullText = editor.getByRole("textbox", { name: "What changed" });
  await expect(fullText).toHaveValue("Added an isolated acceptance fixture.");
  await expect(fullText).toBeFocused();
  await expect(fullText).toHaveAttribute("maxlength", "12000");
  await fullText.fill("Added an isolated acceptance fixture and tested fullscreen editing.");
  await page.keyboard.press("Escape");
  await expect(page.locator("#draft-changelog")).toBeFocused();
  await page.getByRole("button", { name: "Expand What changed editor" }).click();
  await editor.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("#draft-changelog")).toHaveValue(
    "Added an isolated acceptance fixture and tested fullscreen editing.",
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Submit for review" }).click();
  const confirmation = page.getByRole("dialog", { name: "Confirm your submission" });
  await expect(
    confirmation.getByText("Primarily AI-generated implementation", { exact: true }),
  ).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(confirmation).toBeHidden();
  await expect(page.getByLabel("Package title")).toHaveValue(title);
  await page.getByRole("button", { name: "Preview listing" }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Public listing preview" })
      .getByRole("heading", { name: title }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Public listing preview" })).toBeHidden();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Release version")).toHaveValue("1.0.0");
  await zip(page, join(workspace, "incomplete.zip"));
  await submit(page);
  await expect(page.getByRole("heading", { name: "Automated validation" })).toBeVisible({
    timeout: 45_000,
  });
  await expect(
    page.getByText("Include at least one mod file in the ZIP.", { exact: true }).first(),
  ).toBeVisible();
  expect((await one("SELECT state FROM releases WHERE id=$1", [releaseId]))?.state).toBe(
    "validation_failed",
  );

  await cutNextUpload(page);
  await dropFile(page, "Package ZIP", join(workspace, "mod-files.zip"), "application/zip");
  await page.getByRole("button", { name: "Retry mod-files.zip" }).click();
  await expect(page.getByText("ZIP received.", { exact: true })).toBeVisible();
  await expect(page.getByText("Add a package icon.", { exact: true })).toBeVisible();
  await page.getByLabel("Package icon image").setInputFiles(join(workspace, "yard-icon.png"));
  await expect(page.getByAltText("Selected package icon")).toBeVisible({ timeout: 45_000 });
  const imageBytes = await readFile(join(workspace, "yard-icon.png"));
  await cutNextUpload(page);
  await page.getByLabel("Choose gallery images").setInputFiles([
    { name: "interrupted.png", mimeType: "image/png", buffer: imageBytes },
    { name: "draft-screenshot.png", mimeType: "image/png", buffer: imageBytes },
  ]);
  const retry = page.getByRole("button", { name: "Retry interrupted.png" });
  await expect(retry).toBeEnabled({ timeout: 45_000 });
  await expect(page.locator(".gallery-editor li")).toHaveCount(1);
  await retry.click();
  await expect(page.locator(".gallery-editor li")).toHaveCount(2, { timeout: 45_000 });
  await page
    .getByLabel("Image 1 description", { exact: true })
    .fill("Steel-blue acceptance fixture");
  await expect(page.getByLabel("Image 2 description", { exact: true })).toHaveValue("");
  const draftAccent = page.getByLabel("Accent", { exact: true });
  const artworkPicker = page.getByRole("dialog", { name: "Pick Accent from artwork", exact: true });
  const pickArtwork = page.getByRole("button", { name: "Pick Accent from artwork", exact: true });
  const galleryColor = await firstGalleryColor(page);
  await pickArtwork.click();
  await artworkPicker.locator("canvas").click();
  await expect(artworkPicker.getByRole("status")).toHaveText(galleryColor);
  await artworkPicker.locator("canvas").press("Escape");
  await expect(artworkPicker).toBeHidden();
  await expect(draftAccent).toHaveValue("");
  await pickArtwork.click();
  await artworkPicker.getByRole("combobox").selectOption({ label: "Package icon" });
  await expect(artworkPicker.getByRole("status")).toHaveText("#375866");
  await artworkPicker.locator("canvas").press("ArrowRight");
  await expect(draftAccent).toHaveValue("");
  await artworkPicker.locator("canvas").press("Enter");
  await expect(draftAccent).toHaveValue("#375866");
  const savedAccent = async () =>
    (
      await one("SELECT data->'appearance'->>'accent' AS accent FROM releases WHERE id=$1", [
        releaseId,
      ])
    )?.accent;
  await expect.poll(savedAccent).toBe("#375866");
  await draftAccent.fill("oops");
  await expect(draftAccent).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Preview listing", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Public listing preview" })).toBeHidden();
  await page.getByRole("button", { name: "Reset Accent" }).click();
  await expect(draftAccent).toHaveValue("");
  await expect.poll(savedAccent).toBeNull();
  const lightAccentSwatch = page.getByRole("button", {
    name: "Edit light mode accent",
    exact: true,
  });
  const originalLightAccent = await lightAccentSwatch.innerText();
  await page.getByRole("button", { name: "Edit dark mode accent", exact: true }).press("Enter");
  const darkAccent = page.getByLabel("Accent (dark mode)", { exact: true });
  await expect(darkAccent).toBeFocused();
  await darkAccent.fill("#78c1f0");
  const savedDarkAccent = async () =>
    (
      await one(
        "SELECT data->'appearance'->'dark'->>'accent' AS accent FROM releases WHERE id=$1",
        [releaseId],
      )
    )?.accent;
  await expect.poll(savedDarkAccent).toBe("#78c1f0");
  await expect(lightAccentSwatch).toHaveText(originalLightAccent);
  await page
    .getByRole("button", { name: "Use shared color for Accent (dark mode)", exact: true })
    .click();
  await expect.poll(savedDarkAccent).toBeNull();
  await page.getByRole("button", { name: "Edit shared accent", exact: true }).click();
  await expect(draftAccent).toBeFocused();
  const pickScreen = page.getByRole("button", { name: "Pick Links from screen" });
  const draftLinks = page.getByLabel("Links", { exact: true });
  await pickScreen.click();
  await expect(page.getByText("#36a2d0", { exact: true })).toBeVisible();
  await expect(draftLinks).toHaveValue("");
  await page.getByRole("button", { name: "Use color", exact: true }).click();
  await expect(draftLinks).toHaveValue("#36a2d0");
  await page.evaluate(() => {
    document.documentElement.dataset.cancelSampler = "true";
  });
  await pickScreen.click();
  await expect(pickScreen).toBeEnabled();
  await expect(page.getByRole("button", { name: "Use color", exact: true })).toHaveCount(0);
  await expect(draftLinks).toHaveValue("#36a2d0");
  await page.getByRole("button", { name: "Reset Links" }).click();
  await submit(page);
  await expect(page.getByText("Awaiting review", { exact: false }).first()).toBeVisible({
    timeout: 55_000,
  });
  expect((await one("SELECT state FROM releases WHERE id=$1", [releaseId]))?.state).toBe("review");
  expect((await visitor.request.get(slugPath)).status()).toBe(404);
  await staff.goto("/moderation");
  await staff.getByRole("link", { name: title }).click();
  const reviewLink = staff.getByRole("link", { name: "Download scanned file for review" });
  const reviewPath = (await reviewLink.getAttribute("href"))!;
  // No redirects: a link into quarantine storage works here but not behind the public proxy.
  const reviewFile = await staff.request.get(reviewPath, { maxRedirects: 0 });
  expect(reviewFile.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await reviewFile.body())
      .digest("hex"),
  ).toBe((await one("SELECT sha256 FROM releases WHERE id=$1", [releaseId]))?.sha256);
  expect((await visitor.request.get(reviewPath)).status()).toBe(403);
  await staff
    .getByLabel("Reason", { exact: true })
    .first()
    .fill("Approved the inert fixture in the isolated test environment.");
  await staff.getByRole("button", { name: "Record decision" }).click();
  await expect
    .poll(async () => (await one("SELECT state FROM releases WHERE id=$1", [releaseId]))?.state, {
      timeout: 30_000,
    })
    .toBe("published");

  await visitor.goto("/browse");
  await visitor.getByRole("combobox", { name: "Search Gang Beasts mods" }).fill(title.slice(0, -2));
  await expect(visitor.getByRole("option", { name: title })).toBeVisible();
  await visitor.getByRole("combobox", { name: "Search Gang Beasts mods" }).press("Enter");
  await expect(visitor.getByRole("link", { name: title, exact: true })).toBeVisible();
  const gridCard = visitor.locator(".mod-grid article").filter({ hasText: title });
  const gridArt = gridCard.locator(".mod-art");
  const gridStats = gridCard.locator(".mod-meta");
  await expect(gridStats.locator(".rating-stat")).toHaveCount(0);
  expect(await gridStats.locator(".download-stat").ariaSnapshot()).toContain("0 downloads");
  await expect(gridArt.locator("img")).toHaveAttribute("src", "/api/release-icons/" + releaseId);
  const [artBounds, iconBounds] = await Promise.all([
    gridArt.boundingBox(),
    gridArt.locator("img").boundingBox(),
  ]);
  expect(artBounds!.width).toBeGreaterThan(200);
  expect(iconBounds!.width).toBeCloseTo(artBounds!.width, 0);
  await visitor.screenshot({ path: info.outputPath("browse-dark-desktop.png") });
  await visitor.mouse.click(
    artBounds!.x + artBounds!.width / 2,
    artBounds!.y + artBounds!.height / 2,
  );
  await expect(visitor).toHaveURL(slugPath);
  await expect(visitor.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(visitor.locator(".package-heading-art img")).toHaveAttribute(
    "src",
    "/api/release-icons/" + releaseId,
  );
  await expect(
    visitor.locator(".detail-meta").getByText("Unverified", { exact: true }),
  ).toBeVisible();
  const icon = await visitor.request.get("/api/release-icons/" + releaseId);
  expect(icon.status()).toBe(200);
  expect(icon.headers()["content-type"]).toBe("image/png");
  await expect(visitor.getByRole("link", { name: /Download mod files/ })).toBeVisible();
  await expect(visitor.locator(".ai-partial")).toHaveText("Primarily AI-generated implementation");
  await expect(visitor.locator(".ai-banner")).toHaveCount(0);
  const initialStats = visitor.locator(".detail-meta");
  await expect(initialStats.getByRole("link", { name: "No ratings", exact: true })).toBeVisible();
  expect(await initialStats.locator(".download-stat").ariaSnapshot()).toContain("0 downloads");
  await checkReleaseLinks(visitor, "dark");
  await checkDownloadDropdown(visitor);
  const touchContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const touch = await touchContext.newPage();
  await touch.goto(slugPath);
  await touch.getByRole("button", { name: "Light theme" }).tap();
  await expect(touch.locator("html")).toHaveAttribute("data-theme", "light");
  await checkReleaseLinks(touch, "light");
  await checkDownloadDropdown(touch, true);
  await touch.setViewportSize({ width: 650, height: 900 });
  await checkDownloadDropdown(touch, true);
  await touch.setViewportSize({ width: 390, height: 844 });
  await touch.route("https://www.youtube-nocookie.com/embed/**", (route) => route.abort());
  await touch.goto(slugPath + "?tab=screenshots");
  await touch.getByRole("button", { name: "Steel-blue acceptance fixture" }).tap();
  await expect(touch.getByRole("dialog", { name: "Release screenshots" })).toBeVisible();
  await touch.touchscreen.tap(4, 4);
  await expect(touch.getByRole("dialog", { name: "Release screenshots" })).toBeHidden();
  await expect(touch.getByRole("button", { name: "Screenshot 2", exact: true })).toBeVisible();
  await touchContext.close();
  const signed = await visitor.request.get("/api/downloads/" + releaseId, { maxRedirects: 0 });
  expect(signed.status()).toBe(302);
  const unsigned = new URL(signed.headers().location);
  unsigned.search = "";
  expect((await visitor.request.get(unsigned.href)).status()).toBe(403);
  const file = await visitor.request.get("/api/downloads/" + releaseId);
  expect(file.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await file.body())
      .digest("hex"),
  ).toBe(
    createHash("sha256")
      .update(await readFile(join(workspace, "mod-files.zip")))
      .digest("hex"),
  );
  const downloadUrl = "/api/downloads/" + releaseId;
  const nativeBytes = await (await visitor.request.get(downloadUrl + "?format=beastyard")).body();
  const native = archiveEntries(nativeBytes);
  expect(Object.keys(native).sort()).toEqual([
    "README.md",
    "icon.png",
    "manifest.json",
    "mod/Maps/qa-map.txt",
  ]);
  expect(JSON.parse(native["manifest.json"].toString())).toMatchObject({
    format: "beastyard-package",
    formatVersion: 1,
    title,
    version: "1.0.0",
    gameVersions: ["99.9"],
    platforms: ["Windows"],
    loader: "MelonLoader",
    limitations: "This archive contains no playable game content.",
    disclosure: "primarily_generated",
  });
  expect(native["README.md"].toString()).toContain(
    "For this test, inspect the downloaded archive.",
  );
  const thunderBytes = await (
    await visitor.request.get(downloadUrl + "?format=thunderstore")
  ).body();
  const thunder = archiveEntries(thunderBytes);
  expect(Object.keys(thunder).sort()).toEqual([
    "Maps/qa-map.txt",
    "README.md",
    "icon.png",
    "manifest.json",
  ]);
  expect(JSON.parse(thunder["manifest.json"].toString())).toMatchObject({
    name: authorSlug.replaceAll("-", "_"),
    version_number: "1.0.0",
    dependencies: [],
  });
  expect([thunder["icon.png"].readUInt32BE(16), thunder["icon.png"].readUInt32BE(20)]).toEqual([
    256, 256,
  ]);
  await visitor.request.get("/api/downloads/" + releaseId);
  expect(
    Number(
      (await one("SELECT count(*) count FROM download_events WHERE release_id=$1", [releaseId]))
        ?.count,
    ),
  ).toBe(1);
  await visitor.goto("/browse?hideAi=1&q=" + encodeURIComponent(title));
  await expect(visitor.getByRole("link", { name: title, exact: true })).toHaveCount(0);
  await visitor.goto("/browse?disclosure=primarily_generated&q=" + encodeURIComponent(title));
  await expect(visitor.getByRole("link", { name: title, exact: true })).toBeVisible();
  await expect(visitor.locator(".ai-flag")).toHaveCount(0);
  expect(await gridStats.locator(".download-stat").ariaSnapshot()).toContain("1 download");
  await visitor.goto("/creators/" + author.handle);
  await expect(visitor.getByRole("heading", { name: author.name, level: 1 })).toBeVisible();
  await expect(
    visitor
      .getByRole("group", { name: "Creator statistics" })
      .getByText("1 download", { exact: true }),
  ).toBeVisible();
  const packageRow = (await one<{ package_id: string }>(
    "SELECT package_id FROM releases WHERE id=$1",
    [releaseId],
  ))!;
  await action(staff, "package-action", {
    id: packageRow.package_id,
    action: "feature",
    reason: "Check the moderator-curated homepage shelf.",
  });
  await visitor.goto("/");
  await expect(visitor.getByRole("heading", { name: "Featured maps", exact: true })).toBeVisible();
  const featuredMaps = visitor
    .locator("section")
    .filter({ has: visitor.getByRole("heading", { name: "Featured maps", exact: true }) });
  const featuredIcon = featuredMaps
    .locator("article")
    .filter({ hasText: title })
    .locator(".mod-art img");
  await expect(featuredIcon).toHaveAttribute("src", "/api/release-icons/" + releaseId);
  await expect(visitor.locator(".home .mod-art img[src^='/api/media/']")).toHaveCount(0);
  expect((await featuredIcon.boundingBox())?.width).toBeGreaterThan(120);
  await expect(visitor.locator(".home article").filter({ hasText: title })).toHaveCount(1);

  const homepagePhotos = (
    await rows<{ id: string }>("SELECT id FROM release_gallery WHERE release_id=$1", [releaseId])
  ).map((photo) => "/api/media/" + photo.id + "?public=1");
  const galleryPage = await browser.newPage({ reducedMotion: "reduce" });
  await galleryPage.clock.install();
  await galleryPage.goto("/");
  const heroImage = galleryPage.locator(".hero-image img");
  await heroImage.evaluate((image: HTMLImageElement) => image.decode());
  const firstPhoto = await heroImage.getAttribute("src");
  expect(homepagePhotos).toContain(firstPhoto);
  const play = galleryPage.getByRole("button", { name: "Play slideshow", exact: true });
  await expect(play).toBeVisible();
  await galleryPage.clock.fastForward(16_000);
  await expect(heroImage).toHaveAttribute("src", firstPhoto!);
  await play.click();
  await galleryPage.clock.fastForward(15_100);
  await expect(heroImage).not.toHaveAttribute("src", firstPhoto!);
  const secondPhoto = await heroImage.getAttribute("src");
  expect(homepagePhotos).toContain(secondPhoto);
  await galleryPage.clock.fastForward(15_100);
  await expect(heroImage).toHaveAttribute("src", firstPhoto!);
  await galleryPage.getByRole("button", { name: "Pause slideshow", exact: true }).click();
  await galleryPage.clock.fastForward(16_000);
  await expect(heroImage).toHaveAttribute("src", firstPhoto!);
  await galleryPage.close();

  await visitor.route("https://www.youtube-nocookie.com/embed/**", (route) =>
    route.fulfill({ body: "<html><body>Player fixture</body></html>", contentType: "text/html" }),
  );
  const playerRequest = visitor.waitForRequest((request) =>
    request.url().startsWith("https://www.youtube-nocookie.com/embed/"),
  );
  await visitor.goto(slugPath + "?tab=screenshots");
  await expect(visitor.getByRole("link", { name: "Watch on YouTube" })).toHaveAttribute(
    "href",
    "https://www.youtube.com/watch?v=M7lc1UVf-VE",
  );
  await expect(
    visitor.getByRole("link", { name: "Watch on YouTube", exact: true }).locator(".glyph-external"),
  ).toHaveAttribute("aria-hidden", "true");
  expect((await (await playerRequest).allHeaders()).referer).toBe(original + "/");

  await staff.goto(slugPath);
  await staff.getByLabel("Finding").selectOption("verified");
  await staff.getByLabel("Exact Gang Beasts build").fill("99.9");
  await staff.getByLabel("Loader and version").fill("MelonLoader 0.7.3");
  await staff
    .getByLabel("Operating system and setup")
    .fill("QA environment, Windows test declaration");
  await staff.getByLabel("Test date").fill(new Date().toISOString().slice(0, 10));
  await staff
    .getByLabel("Test steps or supporting evidence")
    .fill("Verify that the test publication has the exact expected ZIP checksum.");
  await staff
    .getByLabel("Result", { exact: true })
    .fill("Acceptance fixture checksum matched. This is isolated test evidence.");
  await staff.getByRole("button", { name: "Record evidence" }).click();
  await expect(staff.getByText("Functional test evidence", { exact: true })).toBeVisible();
  await staff.getByText("Test steps and result", { exact: true }).click();
  await expect(
    staff.getByText("Verify that the test publication has the exact expected ZIP checksum."),
  ).toBeVisible();
  await visitor.goto("/maps?verified=1&game=99.9&loader=MelonLoader");
  await expect(visitor.getByRole("link", { name: title, exact: true })).toBeVisible();

  const studioRelease = "/studio/releases/" + releaseId;
  const listingTag = "listingedit" + suffix;
  const revisedReadme = "An approved README update for the same release.";
  const revisedCredits =
    "Revised test map credits. " +
    "Contributions from the testing and map design team. ".repeat(12) +
    "FixtureIdentifier".repeat(10);
  const revisedCaption = "New listing cover";
  expect((await visitor.goto(studioRelease + "/edit-listing"))?.status()).toBe(404);
  await page.goto(studioRelease);
  await page.getByRole("link", { name: "Edit listing" }).click();
  await page.getByRole("button", { name: "Expand README editor" }).click();
  await page
    .getByRole("dialog", { name: "README" })
    .getByRole("textbox", { name: "README" })
    .fill(revisedReadme);
  await page.keyboard.press("Escape");
  await expect(page.locator("#listing-description")).toHaveValue(revisedReadme);
  await page.getByLabel("Tags", { exact: true }).fill(listingTag);
  await expect(page.getByLabel("Tags", { exact: true })).toHaveValue(listingTag);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Expand Map credits editor" }).click();
  const listingCredits = page.getByRole("dialog", { name: "Map credits" });
  await listingCredits.getByRole("textbox", { name: "Map credits" }).fill(revisedCredits);
  await listingCredits.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("#listing-mapCredits")).toBeFocused();
  await expectNoHorizontalScroll(page);
  const online = page.getByRole("combobox", { name: "Online multiplayer", exact: true });
  await online.selectOption("yes");
  const side = page.getByRole("combobox", { name: "Install on", exact: true });
  await side.selectOption("host");
  await online.selectOption("no");
  await expect(side).toBeDisabled();
  await expect(
    page.getByRole("combobox", { name: "Every player must install", exact: true }),
  ).toBeDisabled();
  await online.selectOption("yes");
  await expect(side).toHaveValue("host");
  await online.selectOption("no");
  await page.screenshot({ path: info.outputPath("listing-edit-mobile.png") });
  await page.setViewportSize({ width: 1280, height: 900 });
  const oldMedia = (await page.locator(".gallery-editor img").first().getAttribute("src"))!;
  await page.getByRole("button", { name: "Remove image 2" }).click();
  const drop = await page.evaluateHandle((bytes) => {
    const transfer = new DataTransfer();
    for (const name of ["first-drop.png", "second-drop.png"])
      transfer.items.add(new File([Uint8Array.from(bytes)], name, { type: "image/png" }));
    transfer.items.add(new File(["not an image"], "incorrect.txt", { type: "text/plain" }));
    return transfer;
  }, Array.from(imageBytes));
  await page
    .locator(".gallery-drop")
    .filter({ has: page.getByLabel("Choose gallery images", { exact: true }) })
    .dispatchEvent("drop", { dataTransfer: drop });
  await drop.dispose();
  await expect(page.getByText("Choose a PNG, JPEG, or WebP image.", { exact: true })).toBeVisible();
  await expect(page.locator(".gallery-editor li")).toHaveCount(3, { timeout: 45_000 });
  const transfers = await rows<{ id: string }>(
    "SELECT id FROM uploads WHERE release_id=$1 AND kind='image' AND listing_status='staged' AND state='processed' ORDER BY created_at,id",
    [releaseId],
  );
  for (const [index, item] of transfers.entries())
    await expect(page.locator(".gallery-editor img").nth(index + 1)).toHaveAttribute(
      "src",
      "/api/media/" + item.id,
    );
  await page.getByRole("button", { name: "Move image 2 up" }).press("Enter");
  await expect(page.getByRole("button", { name: "Move image 1 up" })).toBeFocused();
  await page.getByRole("button", { name: "Remove image 2" }).click();
  await page.getByLabel("Image 2 description", { exact: true }).fill(revisedCaption);
  await page.getByLabel("Image 1 description", { exact: true }).fill("Listing background");
  const backgroundMedia = (await page.locator(".gallery-editor img").first().getAttribute("src"))!;
  const backgroundId = backgroundMedia.split("/").at(-1)!;
  const proposedMedia = (await page.locator(".gallery-editor img").nth(1).getAttribute("src"))!;
  const coverId = proposedMedia.split("/").at(-1)!;
  const coverChoice = page.getByRole("combobox", { name: "Cover image", exact: true });
  const coverStyle = page.getByRole("combobox", { name: "Cover style", exact: true });
  const backgroundChoice = page.getByRole("combobox", { name: "Background image", exact: true });
  await coverChoice.selectOption(coverId);
  await expect(backgroundChoice).toBeDisabled();
  await coverStyle.selectOption("both");
  await backgroundChoice.selectOption(backgroundId);
  await dropFile(page, "Package icon image", join(workspace, "yard-icon.png"), "image/png");
  await expect(page.getByAltText("Selected listing icon")).toHaveAttribute(
    "src",
    /^\/api\/media\//,
    { timeout: 45_000 },
  );
  const proposedIcon = (await page.getByAltText("Selected listing icon").getAttribute("src"))!;
  for (const asset of [proposedMedia, backgroundMedia, proposedIcon]) {
    expect((await visitor.request.get(asset)).status()).toBe(404);
    expect((await page.request.get(asset)).status()).toBe(200);
    expect((await page.request.get(asset + "?public=1")).status()).toBe(404);
  }
  const appearance = {
    accent: "#e73356",
    links: "#003355",
    tint: "#279b97",
    dark: { accent: "#7ed4a6" },
    light: { tint: "#976bc4" },
  };
  await page.getByLabel("Accent", { exact: true }).fill(appearance.accent);
  await page.getByLabel("Links", { exact: true }).fill(appearance.links);
  await page.getByLabel("Surface tint", { exact: true }).fill(appearance.tint);
  await page.getByRole("button", { name: "Edit dark mode accent", exact: true }).click();
  await page.getByLabel("Accent (dark mode)", { exact: true }).fill(appearance.dark.accent);
  await page.getByRole("button", { name: "Edit light mode surface tint", exact: true }).click();
  await page
    .getByLabel("Choose Surface tint (light mode) color", { exact: true })
    .fill(appearance.light.tint);
  const darkPalette = releasePalette(appearance, "dark", true);
  const lightPalette = releasePalette(appearance, "light", true);
  const accentShades = page
    .locator(".appearance-field")
    .filter({ has: page.getByLabel("Accent (dark mode)", { exact: true }) })
    .locator(".appearance-shades");
  await expect(accentShades.getByText(darkPalette.accent, { exact: true })).toBeVisible();
  await expect(accentShades.getByText(lightPalette.accent, { exact: true })).toBeVisible();
  for (const style of ["inline", "background", "both"]) {
    await coverStyle.selectOption(style);
    const palette = releasePalette(appearance, "dark", style !== "inline");
    await page.getByRole("button", { name: "Preview listing", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "Public listing preview" });
    await expect(preview.getByText(revisedReadme, { exact: true })).toBeVisible();
    await expect(
      preview.getByRole("button", { name: "Download mod files", exact: true }),
    ).toBeDisabled();
    await expect(preview.locator(".release-view")).toHaveCSS("--accent", palette.accent);
    await expect(preview.locator(".release-view")).toHaveCSS("--link", palette.links);
    await expect(preview.locator(".release-view")).toHaveCSS("--panel", palette.panel);
    await expect(preview.locator(".package-heading-art img")).toHaveCSS("filter", "none");
    await expect(preview.locator(".panel").first()).toHaveCSS(
      "backdrop-filter",
      style === "inline" ? "none" : "blur(5px)",
    );
    if (style === "background") await expect(preview.locator(".package-cover")).toHaveCount(0);
    else {
      await expect(preview.locator(".package-cover img")).toHaveAttribute("src", proposedMedia);
      await expect(preview.locator(".package-cover img")).toHaveCSS("filter", "none");
    }
    if (style === "inline") await expect(preview.locator(".release-backdrop")).toHaveCount(0);
    else {
      await expect(preview.locator(".release-backdrop img")).toHaveAttribute(
        "src",
        backgroundMedia,
      );
      await expect(preview.locator(".release-backdrop img")).toHaveCSS("filter", "blur(2px)");
    }
    await preview.getByRole("button", { name: "Screenshots", exact: true }).click();
    await expect(preview.getByRole("button", { name: revisedCaption, exact: true })).toBeVisible();
    await preview.getByRole("button", { name: "Close preview" }).click();
    await expect(preview).toBeHidden();
  }
  await page.getByRole("button", { name: "Submit listing edit" }).click();
  await expect(page.locator("#listing-edits")).toContainText("Awaiting review");
  await page
    .locator(".page-heading")
    .getByRole("button", { name: "Preview listing", exact: true })
    .click();
  const pendingPreview = page.getByRole("dialog", { name: "Public listing preview" });
  await expect(pendingPreview.getByText(revisedReadme, { exact: true })).toBeVisible();
  await pendingPreview.getByRole("button", { name: "Close preview" }).click();
  await visitor.goto(slugPath);
  await expect(visitor.getByText(revisedReadme, { exact: true })).toHaveCount(0);
  expect((await visitor.request.get(proposedMedia)).status()).toBe(404);
  await expect(visitor.locator(".package-cover img")).toHaveAttribute("src", oldMedia);
  await staff.goto("/moderation?queue=listing-edits");
  await staff.getByRole("link", { name: title + " · v1.0.0" }).click();
  await expect(staff.getByText(revisedReadme, { exact: true })).toBeVisible();
  await expect(
    staff.locator(".listing-changes .listing-gallery").getByText(revisedCaption, { exact: true }),
  ).toBeVisible();
  await expect(staff.getByRole("link", { name: "Open image: " + revisedCaption })).toHaveAttribute(
    "href",
    proposedMedia,
  );
  await expect(
    staff
      .locator(".listing-changes")
      .getByRole("heading", { name: "Background image", exact: true }),
  ).toBeVisible();
  await expect(staff.getByAltText("Replacement icon")).toHaveAttribute("src", proposedIcon);
  await expect(
    staff.locator(".appearance-snapshot").getByText(appearance.accent, { exact: true }),
  ).toBeVisible();
  await expect(
    staff.locator(".appearance-snapshot").getByText(appearance.dark.accent, { exact: true }),
  ).toBeVisible();
  await expect(
    staff.locator(".appearance-snapshot").getByText(appearance.light.tint, { exact: true }),
  ).toBeVisible();
  await staff.getByRole("button", { name: "Preview listing", exact: true }).click();
  const proposal = staff.getByRole("dialog", { name: "Public listing preview" });
  await expect(proposal.locator(".package-cover img")).toHaveAttribute("src", proposedMedia);
  await expect(proposal.locator(".release-backdrop img")).toHaveAttribute("src", backgroundMedia);
  await expect(proposal.locator(".release-view")).toHaveCSS("--accent", darkPalette.accent);
  await checkReleaseLayout(staff, proposal);
  const reviewIcon = (await proposal.locator(".package-heading-art img").getAttribute("src"))!;
  expect((await visitor.request.get(reviewIcon)).status()).toBe(404);
  expect((await staff.request.get(reviewIcon)).status()).toBe(200);
  await proposal.getByRole("button", { name: "Close preview" }).click();
  await staff.getByLabel("Reason", { exact: true }).fill("Approved the listing-only update.");
  await staff.getByRole("button", { name: "Record listing decision" }).click();
  await expect(staff.getByText("Approved the listing-only update.", { exact: true })).toBeVisible();
  await page.goto("/notifications");
  await page.getByRole("link", { name: "Listing edit approved" }).click();
  await expect(page.locator("#listing-edits")).toContainText("Approved the listing-only update.");
  await visitor.goto(slugPath);
  await expect(visitor.getByText(revisedReadme, { exact: true })).toBeVisible();
  await expect(visitor.getByText(revisedCredits, { exact: true })).toBeVisible();
  await expect(visitor.getByText("Installation side", { exact: true })).toHaveCount(0);
  await expect(visitor.getByText("All players need it", { exact: true })).toHaveCount(0);
  await expect(visitor.locator(".package-cover img")).toHaveAttribute("src", proposedMedia);
  await expect(visitor.locator(".release-backdrop img")).toHaveAttribute("src", backgroundMedia);
  await expect(visitor.locator(".release-view")).toHaveCSS("--accent", darkPalette.accent);
  await expect(visitor.locator(".release-view")).toHaveCSS("--link", darkPalette.links);
  await expect(visitor.locator(".release-view")).toHaveCSS("--panel", darkPalette.panel);
  await expect(visitor.locator(".release-backdrop img")).toHaveCSS("filter", "blur(2px)");
  await expect(visitor.locator(".release-backdrop")).toHaveCSS("--release-scrim", "#141414");
  await expect(visitor.locator(".release-view .panel").first()).toHaveCSS(
    "backdrop-filter",
    "blur(5px)",
  );
  const painting = await visitor
    .locator(".release-view .panel")
    .first()
    .evaluate((el) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.fillStyle = getComputedStyle(el).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    });
  expect(painting).toEqual([39, 155, 151, 255]);
  await expect(visitor.locator(".site-header")).toHaveCSS("backdrop-filter", "blur(5px)");
  await expect(visitor.locator(".site-header")).toHaveCSS("--accent", "#ffda4d");
  const dropdownTrigger = visitor.locator(".other-downloads summary");
  await dropdownTrigger.click();
  const dropdown = visitor.locator(".other-downloads .dropdown-panel");
  await expect(dropdown).toHaveCSS("backdrop-filter", "blur(5px)");
  await dropdown.getByRole("link").first().click({ trial: true });
  await dropdownTrigger.press("Escape");
  const activeTab = visitor.locator(".subnav a[aria-current]");
  await visitor.keyboard.press("Tab");
  await activeTab.focus();
  await expect(activeTab).toHaveCSS("outline-style", "solid");
  await expect(activeTab).toHaveCSS("--accent-text", darkPalette.pageFocus);
  await checkReleaseLayout(visitor);
  if (process.env.PAGES_E2E_BASE_URL) {
    const staticRelease = await visitor.context().newPage();
    try {
      const params = new URLSearchParams({ namespace: author.handle, slug: authorSlug });
      await staticRelease.goto(process.env.PAGES_E2E_BASE_URL + "/mod/?" + params);
      await checkReleaseLayout(staticRelease);
    } finally {
      await staticRelease.close();
    }
  }
  await visitor.setViewportSize({ width: 1640, height: 900 });
  await expectViewportBackdrop(visitor);
  await visitor.evaluate(() => scrollTo(0, 0));
  await visitor.screenshot({ path: info.outputPath("public-cover-wide.png") });
  await visitor.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expectViewportBackdrop(visitor);
  await visitor.setViewportSize({ width: 1280, height: 900 });
  const releasePreview = page.getByRole("button", { name: "Preview listing", exact: true });
  await expect(releasePreview).toHaveCount(1);
  await expect(
    page
      .getByRole("link", { name: "Open public listing" })
      .locator("..")
      .getByRole("button", { name: "Preview listing" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1640, height: 900 });
  await releasePreview.click();
  await expectViewportBackdrop(page, true);
  const studioPreview = page.getByRole("dialog", { name: "Public listing preview" });
  await checkReleaseLayout(page, studioPreview);
  await studioPreview.locator(".listing-preview-content").evaluate((el) => el.scrollTo(0, 0));
  await studioPreview.screenshot({ path: info.outputPath("preview-cover-wide.png") });
  await studioPreview
    .locator(".listing-preview-content")
    .evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expectViewportBackdrop(page, true);
  await studioPreview.getByRole("button", { name: "Close preview" }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  expect((await visitor.request.get(proposedMedia)).status()).toBe(200);
  expect((await visitor.request.get(oldMedia)).status()).toBe(404);
  expect((await one("SELECT icon_key FROM releases WHERE id=$1", [releaseId]))?.icon_key).toBe(
    "media/" + proposedIcon.split("/").at(-1) + ".png",
  );
  const replacementIcon = await page.request.get(proposedIcon);
  expect(await (await visitor.request.get("/api/release-icons/" + releaseId)).body()).toEqual(
    await replacementIcon.body(),
  );
  const editorTouch = await browser.newContext({
    storageState: await page.context().storageState(),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await editorTouch.addCookies([{ name: "by_theme", value: "light", url: original }]);
  const mobileEditor = await editorTouch.newPage();
  await mobileEditor.goto(studioRelease + "/edit-listing");
  await mobileEditor.getByRole("button", { name: "Move image 2 up" }).tap();
  await expect(mobileEditor.locator(".gallery-editor img").first()).toHaveAttribute(
    "src",
    proposedMedia,
  );
  await expect(
    mobileEditor.getByRole("combobox", { name: "Cover image", exact: true }),
  ).toHaveValue(coverId);
  await mobileEditor.getByRole("button", { name: "Remove image 1" }).tap();
  await expect(
    mobileEditor.getByRole("combobox", { name: "Cover image", exact: true }),
  ).toHaveValue("");
  await expect(
    mobileEditor.getByRole("combobox", { name: "Background image", exact: true }),
  ).toHaveValue(backgroundId);
  const touchColor = await firstGalleryColor(mobileEditor);
  await mobileEditor.getByRole("button", { name: "Pick Surface tint from artwork" }).tap();
  const touchPicker = mobileEditor.getByRole("dialog", { name: "Pick Surface tint from artwork" });
  await touchPicker.locator("canvas").tap();
  await expect(touchPicker.getByRole("status")).toHaveText(touchColor);
  await touchPicker.getByRole("button", { name: "Use color", exact: true }).tap();
  await expect(mobileEditor.getByLabel("Surface tint", { exact: true })).toHaveValue(touchColor);
  await mobileEditor.getByRole("button", { name: "Reset Surface tint" }).tap();
  await expect(mobileEditor.getByLabel("Surface tint", { exact: true })).toHaveValue("");
  await mobileEditor.getByLabel("Surface tint", { exact: true }).fill(appearance.tint);
  await mobileEditor.getByRole("button", { name: "Preview listing", exact: true }).tap();
  const mobilePreview = mobileEditor.getByRole("dialog", { name: "Public listing preview" });
  await expect(mobilePreview.locator(".release-backdrop img")).toHaveAttribute(
    "src",
    backgroundMedia,
  );
  await expect(mobilePreview.locator(".release-view")).toHaveCSS("--accent", lightPalette.accent);
  await expect(mobilePreview.locator(".release-view")).toHaveCSS("--link", lightPalette.links);
  await expect(mobilePreview.locator(".release-view")).toHaveCSS("--panel", lightPalette.panel);
  await expect(mobilePreview.locator(".release-backdrop")).toHaveCSS("--release-scrim", "#f2f2f2");
  await expect(mobilePreview.locator(".panel").first()).toHaveCSS("backdrop-filter", "blur(5px)");
  await expectNoHorizontalScroll(mobileEditor);
  await mobilePreview.screenshot({ path: info.outputPath("gallery-preview-light-mobile.png") });
  await mobileEditor.goto(slugPath);
  await expect(mobileEditor.locator(".release-view")).toHaveCSS("--accent", lightPalette.accent);
  await expect(mobileEditor.locator(".release-view")).toHaveCSS("--link", lightPalette.links);
  await expect(mobileEditor.locator(".release-tint")).toHaveCSS("--ground", lightPalette.ground);
  await expect(mobileEditor.locator(".release-backdrop img")).toHaveCSS("filter", "blur(2px)");
  await editorTouch.close();
  await expect(
    visitor.locator(".detail-meta").getByText("Verified", { exact: true }),
  ).toBeVisible();
  await visitor.goto("/browse?q=" + listingTag);
  await expect(visitor.getByRole("link", { name: title, exact: true })).toBeVisible();
  for (const [query, bytes] of [
    ["", await file.body()],
    ["?format=beastyard", nativeBytes],
    ["?format=thunderstore", thunderBytes],
  ] as const) {
    const downloaded = await (await visitor.request.get(downloadUrl + query)).body();
    expect(createHash("sha256").update(downloaded).digest("hex")).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
  }

  await visitor.goto(slugPath + "?tab=reviews");
  await visitor.getByLabel("Rating").selectOption("4");
  await visitor
    .getByRole("textbox", { name: "Review", exact: true })
    .fill("The test download matched the published entry.");
  await visitor.getByRole("button", { name: "Post review" }).click();
  await expect(visitor.getByRole("heading", { name: "Edit your review" })).toBeVisible();
  await visitor
    .getByRole("textbox", { name: "Review", exact: true })
    .fill("The reviewed ZIP matched the expected checksum.");
  await visitor.getByRole("button", { name: "Save review" }).click();
  await expect(
    visitor
      .getByRole("article")
      .getByText("The reviewed ZIP matched the expected checksum.", { exact: true }),
  ).toBeVisible();
  const rating = visitor.getByRole("link", { name: "Rated 4.0 out of 5 (1 review)", exact: true });
  await expect(rating).toHaveAttribute("href", slugPath + "?tab=reviews");
  await expect(rating.locator(".action-glyph")).toHaveAttribute("aria-hidden", "true");
  await expect(rating.locator(".action-glyph")).toHaveText("★");

  await visitor.getByRole("button", { name: "Favorite", exact: true }).click();
  await expect(visitor.getByRole("button", { name: "Remove favorite" })).toBeVisible();
  await visitor.getByRole("link", { name: "Issues", exact: true }).click();
  await visitor.getByLabel("Title", { exact: true }).fill("QA compatibility question");
  await visitor
    .getByLabel("Message", { exact: true })
    .fill("Can you confirm the test build in the listing?");
  await visitor.getByRole("button", { name: "Post issue" }).click();
  await expect(visitor).toHaveURL(/\/threads\//);
  const issueUrl = new URL(visitor.url()).pathname;
  await page.goto(issueUrl);
  await page.getByLabel("Reply", { exact: true }).fill("The listing is pinned to the QA build.");
  await page.getByRole("button", { name: "Post reply" }).click();
  await expect(page.getByText("The listing is pinned to the QA build.")).toBeVisible();
  await visitor.goto("/notifications");
  await expect(
    visitor.getByRole("link", { name: "Reply to QA compatibility question" }),
  ).toBeVisible();

  await visitor.goto("/collections");
  await visitor.getByLabel("Collection title").fill("QA map collection");
  await visitor.getByRole("checkbox", { name: /Anyone with the link/ }).check();
  await visitor.getByLabel("Find a package").fill(title);
  await visitor.getByRole("button", { name: "Find packages" }).click();
  await visitor.getByRole("button", { name: "Add " + title }).click();
  await visitor.getByRole("button", { name: "Save collection" }).click();
  await expect(visitor.getByRole("heading", { name: "QA map collection" })).toBeVisible();
  await expect(visitor.getByRole("link", { name: title, exact: true })).toBeVisible();

  await page.goto("/studio");
  const packTitle = "QA Modpack " + suffix;
  const packSlug = "qa-pack-" + suffix;
  await page.getByLabel("Package title").fill(packTitle);
  await page.getByLabel("Package URL name").fill(packSlug);
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("modpack");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/studio\/releases\//);
  const packId = page.url().split("/").pop()!;
  const pins = JSON.stringify({
    format: "beastyard-modpack",
    formatVersion: 1,
    game: "gang-beasts",
    dependencies: [{ package: author.handle + "/" + authorSlug, version: "1.0.0" }],
  });
  await page
    .getByLabel("Import a BEASTYARD modpack manifest")
    .setInputFiles({ name: "pack.json", mimeType: "application/json", buffer: Buffer.from(pins) });
  await expect(page.getByRole("textbox", { name: "Dependencies", exact: true })).toHaveValue(
    author.handle + "/" + authorSlug + " 1.0.0",
  );
  await page.getByLabel("Release version").fill("1.0.0");
  await page.getByLabel("Summary").fill("An isolated dependency resolution test.");
  await page
    .getByLabel("Description", { exact: true })
    .fill("This pack pins only the exact QA arena release in storage.");
  await page
    .getByLabel("Installation instructions", { exact: true })
    .fill("Inspect the pinned versions in the JSON export.");
  await page.getByLabel("What changed", { exact: true }).fill("Added one requirement.");
  await page.getByLabel("Known limitations", { exact: true }).fill("For isolated testing only.");
  const packDependencies = page.getByRole("textbox", { name: "Dependencies", exact: true });
  const pinned = await packDependencies.inputValue();
  await packDependencies.fill("ts:CementGB/CementGB 4.6.2");
  await submit(page, false);
  await expect(
    page.getByText(/BEASTYARD modpacks can only pin and export BEASTYARD releases/),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "View package on Thunderstore" })).toHaveAttribute(
    "href",
    "https://thunderstore.io/c/gang-beasts/p/CementGB/CementGB/",
  );
  await packDependencies.fill(pinned);
  await submit(page);
  await expect(page.getByText("Awaiting review", { exact: false }).first()).toBeVisible({
    timeout: 45_000,
  });
  await action(staff, "decision", {
    id: packId,
    decision: "approve",
    reason: "Reviewed the isolated dependency graph.",
  });
  await expect
    .poll(async () => (await one("SELECT state FROM releases WHERE id=$1", [packId]))?.state)
    .toBe("published");
  const exports = await visitor.request.get("/api/packs/" + packId);
  expect(exports.status()).toBe(200);
  expect(await exports.json()).toMatchObject({
    format: "beastyard-modpack",
    formatVersion: 1,
    dependencies: [{ package: author.handle + "/" + authorSlug, version: "1.0.0" }],
  });
  expect(
    (await one("SELECT target_id FROM dependencies WHERE release_id=$1", [packId]))?.target_id,
  ).toBe(packageRow?.package_id);
  await action(staff, "package-action", {
    id: packageRow?.package_id,
    action: "hide",
    reason: "Verify modpack dependency availability after takedown.",
  });
  expect((await visitor.request.get("/api/packs/" + packId)).status()).toBe(409);
  await action(staff, "package-action", {
    id: packageRow?.package_id,
    action: "restore",
    reason: "Restore the QA map listing.",
  });

  await page.goto("/studio/releases/" + releaseId);
  await page.getByRole("button", { name: "Start a new version" }).click();
  await expect(page.getByLabel("Release version")).toHaveValue("");
  await expect(page.getByLabel("Description", { exact: true })).toHaveValue(revisedReadme);
  const newId = page.url().split("/").pop()!;
  await expect(page.getByRole("combobox", { name: "Cover style", exact: true })).toHaveValue(
    "both",
  );
  const inheritedCover = (await page.locator(".gallery-editor img").nth(1).getAttribute("src"))!;
  const inheritedBackground = (await page
    .locator(".gallery-editor img")
    .first()
    .getAttribute("src"))!;
  expect(inheritedCover).not.toBe(proposedMedia);
  expect(inheritedBackground).not.toBe(backgroundMedia);
  await expect(page.getByRole("combobox", { name: "Cover image", exact: true })).toHaveValue(
    inheritedCover.split("/").at(-1)!,
  );
  await expect(page.getByRole("combobox", { name: "Background image", exact: true })).toHaveValue(
    inheritedBackground.split("/").at(-1)!,
  );
  await page.getByRole("combobox", { name: "Cover style", exact: true }).selectOption("background");
  await page
    .getByLabel("What changed", { exact: true })
    .fill("Creator-written changes for the second QA release.");
  await page.getByLabel("AI assistance").selectOption("entirely_generated");
  await zip(page, join(workspace, "yard-1.0.0.zip"), "thunderstore");
  const importPanel = page.locator("#thunderstore-import");
  const reviewImport = page.getByRole("link", { name: "Review imported details" });
  await expect(
    page.getByRole("status").filter({ hasText: "Thunderstore details are ready." }),
  ).toBeVisible();
  await expect(page.getByLabel("ZIP format")).toHaveValue("thunderstore");
  await reviewImport.press("Enter");
  await expect(page.locator("#thunderstore-import-fields")).toBeFocused();
  await expect(importPanel.getByText("1.0.0", { exact: true })).toBeVisible();
  const archivePath = "/api/releases/" + newId + "/archive";
  const oldReceipt = await (await page.request.get(archivePath)).json();
  await importPanel.getByRole("checkbox", { name: "Release version" }).check();
  await page.getByRole("link", { name: "Mod ZIP", exact: true }).click();
  await zip(page, join(workspace, "yard-1.1.0.zip"));
  await expect(
    page.getByText("This looks like a Thunderstore package.", { exact: true }),
  ).toBeVisible();
  await expect(importPanel.getByRole("checkbox", { name: "Release version" })).toBeHidden();
  const before = await page.request.get(archivePath);
  expect(before.headers()["cache-control"]).toContain("no-store");
  const detected = await before.json();
  expect(detected.format).toBe("mod");
  expect(detected.uploadId).not.toBe(oldReceipt.uploadId);
  expect((await page.request.get(archivePath + "?upload=" + oldReceipt.uploadId)).status()).toBe(
    409,
  );
  expect(
    (
      await page.request.post(archivePath, {
        headers: { Origin: original },
        data: { uploadId: oldReceipt.uploadId },
      })
    ).status(),
  ).toBe(409);
  await page.getByRole("button", { name: "Switch this upload to Thunderstore import" }).click();
  await expect(importPanel.getByText("1.1.0", { exact: true })).toBeVisible();
  expect(await (await page.request.get(archivePath)).json()).toMatchObject({
    uploadId: detected.uploadId,
    key: detected.key,
    format: "thunderstore",
  });
  await expect(importPanel.getByText("1.0.0", { exact: true })).toHaveCount(0);
  await expect(importPanel.getByRole("checkbox", { name: "Release version" })).not.toBeChecked();
  await expect(importPanel.getByText("https://example.com/yard/", { exact: true })).toBeVisible();
  await expect(importPanel.getByText(/Imported test changelog/)).toBeVisible();
  expect(
    (await visitor.request.get("/api/release-icons/" + newId + "?preview=import")).status(),
  ).toBe(404);
  for (const field of ["Release version", "Dependencies", "Website", "Package icon"]) {
    await importPanel.getByRole("checkbox", { name: field, exact: true }).check();
  }
  await importPanel.getByRole("button", { name: "Apply selected details" }).click();
  await expect(page.getByText("Selected Thunderstore details applied.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Release version" })).toHaveValue("1.1.0");
  await expect(page.getByLabel("Website or source repository")).toHaveValue(
    "https://example.com/yard/",
  );
  await expect(page.getByLabel("What changed", { exact: true })).toHaveValue(
    "Creator-written changes for the second QA release.",
  );
  await expect(page.getByRole("textbox", { name: "Package title" })).toHaveValue(title);
  const dependencies = page.getByRole("textbox", { name: "Dependencies", exact: true });
  await expect(dependencies).toHaveValue("ts:ExampleTeam/ExampleLoader 1.2.0");
  await dependencies.fill("ts:ExampleTeam/ExampleLoader ^1.2.0");
  await expect(
    page.getByText("Use an exact Thunderstore version for ts:ExampleTeam/ExampleLoader."),
  ).toBeVisible();
  await dependencies.fill("ts:ExampleTeam/ExampleLoader 1.2.0");
  await submit(page);
  await expect(page.getByText("Awaiting review", { exact: false }).first()).toBeVisible({
    timeout: 50_000,
  });
  await action(staff, "decision", {
    id: newId,
    decision: "approve",
    reason: "Approved the second QA archive.",
  });
  await expect
    .poll(async () => (await one("SELECT state FROM releases WHERE id=$1", [newId]))?.state)
    .toBe("published");
  await visitor.goto(slugPath);
  await expect(visitor.locator(".ai-banner")).toContainText("Entirely AI-generated");
  await expect(visitor.locator(".package-cover")).toHaveCount(0);
  await expect(visitor.locator(".release-backdrop img")).toHaveAttribute(
    "src",
    inheritedBackground,
  );
  const importUrl = "/api/downloads/" + newId;
  const importedMod = archiveEntries(await (await visitor.request.get(importUrl)).body());
  expect(importedMod).toEqual({ "Maps/qa-map.txt": Buffer.from("Inert QA archive content.") });
  const importedNative = archiveEntries(
    await (await visitor.request.get(importUrl + "?format=beastyard")).body(),
  );
  expect(JSON.parse(importedNative["manifest.json"].toString())).toMatchObject({
    title,
    version: "1.1.0",
    source: "https://example.com/yard/",
    dependencies: [{ target: "ts:ExampleTeam/ExampleLoader", range: "1.2.0", optional: false }],
  });
  expect(importedNative["README.md"].toString()).toContain(
    "Creator-written changes for the second QA release.",
  );
  const importedThunder = archiveEntries(
    await (await visitor.request.get(importUrl + "?format=thunderstore")).body(),
  );
  expect(JSON.parse(importedThunder["manifest.json"].toString())).toMatchObject({
    version_number: "1.1.0",
    dependencies: ["ExampleTeam-ExampleLoader-1.2.0"],
  });
  expect(importedThunder["Maps/qa-map.txt"]).toEqual(importedMod["Maps/qa-map.txt"]);
  await visitor.goto("/browse?hideAi=1&q=" + encodeURIComponent(title));
  await expect(visitor.getByRole("link", { name: title, exact: true })).toHaveCount(0);
  await visitor.goto("/browse?disclosure=entirely_generated&q=" + encodeURIComponent(title));
  await expect(visitor.getByRole("link", { name: title, exact: true })).toBeVisible();
  await expect(visitor.locator(".ai-flag")).toHaveText("Entirely AI-generated");
  await expect(visitor.getByRole("checkbox", { name: "Hide AI-generated" })).toBeVisible();
  await visitor.goto(slugPath + "?tab=versions");
  await expect(visitor.getByRole("link", { name: "v1.0.0" })).toBeVisible();
  await visitor.getByRole("link", { name: "v1.0.0" }).click();
  await expect(visitor.locator(".package-heading-art img")).toHaveAttribute(
    "src",
    "/api/release-icons/" + releaseId,
  );
  await visitor.goto(slugPath + "?tab=versions");
  await expect(visitor.getByRole("link", { name: "v1.1.0" })).toBeVisible();
  expect((await visitor.request.get("/api/downloads/" + releaseId)).status()).toBe(200);
  await visitor.goto("/maps?verified=1&game=99.9&q=" + encodeURIComponent(title));
  await expect(visitor.getByRole("link", { name: title, exact: true })).toHaveCount(0);
  await action(staff, "withdraw", {
    id: newId,
    reason: "Take down the newer test release.",
    staff: true,
  });
  for (const query of ["", "?format=beastyard", "?format=thunderstore"]) {
    expect((await visitor.request.get(importUrl + query)).status()).toBe(404);
  }
  await visitor.goto(slugPath);
  await expect(visitor.getByText("Verified", { exact: true }).first()).toBeVisible();
  await visitor.goto(slugPath + "?tab=screenshots");
  await visitor.getByRole("button", { name: revisedCaption }).click();
  await expect(visitor.getByRole("dialog")).toBeVisible();
  await visitor.getByRole("dialog").locator("img").click();
  await expect(visitor.getByRole("dialog")).toBeVisible();
  await visitor.mouse.click(5, 5);
  await expect(visitor.getByRole("dialog")).toBeHidden();

  await visitor.getByTitle("Report package").click();
  const reportText = "Report the inert fixture in this QA environment. " + suffix;
  await visitor.getByLabel("What happened?").fill(reportText);
  await visitor.getByRole("button", { name: "Send report" }).click();
  await expect(visitor.getByText("Report sent to moderators.")).toBeVisible();
  await staff.goto("/moderation?queue=reports");
  const report = staff.locator("article").filter({ hasText: reportText });
  await report.getByLabel("Reason", { exact: true }).fill("Recorded the test report.");
  await report.getByRole("button", { name: "Resolve report" }).click();
  await expect(report.getByText("record: Recorded the test report.")).toBeVisible();
  expect(
    Number(
      (
        await one(
          "SELECT count(*) count FROM audit_events WHERE target_id=$1 AND action='published'",
          [releaseId],
        )
      )?.count,
    ),
  ).toBe(1);
  await visitor.screenshot({ path: info.outputPath("verified-map-detail.png"), fullPage: true });
  await visitor.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(visitor);
  await visitor.goto(slugPath);
  await visitor.screenshot({ path: info.outputPath("verified-map-mobile.png"), fullPage: true });
  const prefix = "large-count-" + suffix + "-";
  await pool.query(
    `INSERT INTO download_events(release_id,day,visitor)
    SELECT $1,current_date,$3::text||seq FROM generate_series(1,1234-(SELECT count(*)::integer FROM download_events d
    JOIN releases r ON r.id=d.release_id WHERE r.package_id=$2)) AS series(seq)`,
    [releaseId, packageRow.package_id, prefix],
  );
  try {
    await visitor.reload();
    const largeCount = visitor.locator(".detail-meta .download-stat");
    await expect(largeCount.locator("span[aria-hidden=true]").last()).toHaveText("1,234");
    expect(await largeCount.ariaSnapshot()).toContain("1,234 downloads");
    await expectNoHorizontalScroll(visitor);
  } finally {
    await pool.query("DELETE FROM download_events WHERE release_id=$1 AND visitor LIKE $2", [
      releaseId,
      prefix + "%",
    ]);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio/releases/" + releaseId);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: info.outputPath("studio-release-mobile.png"), fullPage: true });
  await test.step("Publish without artwork or Thunderstore eligibility and check legacy links", async () => {
    await checkOptionalFormats(page, staff, author.handle, workspace);
  });
  await staffContext.close();
  await playerContext.close();
});

async function checkOptionalFormats(page: Page, staff: Page, handle: string, workspace: string) {
  const title = "QA optional icon " + suffix;
  const slug = "qa-optional-icon-" + suffix;
  await page.goto("/studio");
  await page.getByLabel("Package title").fill(title);
  await page.getByLabel("Package URL name").fill(slug);
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("gameplay");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/studio\/releases\//);
  const id = page.url().split("/").pop()!;
  await page.getByLabel("Release version").fill("1.0.0");
  await page.getByLabel("Summary").fill("An archive fixture with no selected package icon.");
  await page
    .getByLabel("Description", { exact: true })
    .fill("A disposable fixture for optional packaging and old download links.");
  await page
    .getByLabel("Installation instructions", { exact: true })
    .fill("Inspect the folder layout in the archive.");
  await page.getByLabel("What changed", { exact: true }).fill("Added a packaging fixture.");
  await page.getByLabel("Known limitations", { exact: true }).fill("Inert acceptance fixture.");
  await page
    .getByRole("textbox", { name: "Dependencies", exact: true })
    .fill("ts:ExampleTeam/ExampleLoader ^1.2.0");
  const source = join(workspace, "yard-1.0.0.zip");
  await page.getByLabel("Choose gallery images").setInputFiles(join(workspace, "yard-icon.png"));
  await expect(page.locator(".gallery-editor img")).toHaveCount(1, { timeout: 45_000 });
  await zip(page, source);
  await expect(page.getByText("Add a package icon.", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Use an exact Thunderstore version for ts:ExampleTeam/ExampleLoader."),
  ).toBeVisible();
  await expect(page.getByText(/Move or rename conflicting root files/)).toBeVisible();
  await submit(page);
  await expect(page.getByText("Awaiting review", { exact: false }).first()).toBeVisible({
    timeout: 45_000,
  });
  await action(staff, "decision", {
    id,
    decision: "approve",
    reason: "Approved optional packaging fixture.",
  });
  await expect
    .poll(async () => (await one("SELECT state FROM releases WHERE id=$1", [id]))?.state, {
      timeout: 30_000,
    })
    .toBe("published");
  const listing = "/mods/" + handle + "/" + slug;
  const download = "/api/downloads/" + id;
  await page.goto("/");
  const homeCard = page
    .locator(".mod-card")
    .filter({ has: page.getByRole("link", { name: title, exact: true }) })
    .first();
  await expect(homeCard.locator(".mod-art")).toHaveCount(0);
  await page.goto("/browse?q=" + encodeURIComponent(title));
  const browseCard = page
    .locator(".mod-card")
    .filter({ has: page.getByRole("link", { name: title, exact: true }) });
  await expect(browseCard.locator(".mod-art .package-art-image")).toHaveAttribute(
    "src",
    /^\/api\/media\//,
  );
  await page.goto(listing);
  await expect(page.getByText("No AI assistance", { exact: true })).toBeVisible();
  await expect(page.locator(".package-heading-art .package-art-image")).toBeVisible();
  await page.getByText("Other downloads", { exact: true }).click();
  await expect(page.getByRole("link", { name: "Download BEASTYARD package" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download Thunderstore package" })).toHaveCount(0);
  expect((await page.request.get(download + "?format=thunderstore")).status()).toBe(404);
  expect((await page.request.get("/api/release-icons/" + id)).status()).toBe(404);
  const bundle = archiveEntries(
    await (await page.request.get(download + "?format=beastyard")).body(),
  );
  expect(bundle["icon.png"]).toBeUndefined();
  expect(bundle["mod/icon.png"]).toEqual(await readFile(join(workspace, "yard-icon.png")));
  expect(bundle["mod/README.md"].toString()).toContain("# QA archive");

  // Reproduce the stored shape of an existing published archive carried through the migration.
  await pool.query("DELETE FROM release_bundles WHERE release_id=$1", [id]);
  await pool.query(
    "UPDATE releases SET zip_format='legacy',delivered_byte_size=NULL,data=jsonb_set(data,'{disclosure}','\"undisclosed\"') WHERE id=$1",
    [id],
  );
  await page.reload();
  await expect(page.getByRole("link", { name: /Download ZIP/ })).toBeVisible();
  await expect(page.getByText("Other downloads", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Disclosure not provided", { exact: true })).toBeVisible();
  expect(await (await page.request.get(download)).body()).toEqual(await readFile(source));
}

test("mobile nav and account recovery", async ({ page }, info) => {
  expect(process.env.BEASTYARD_TEST_DB).toBe("1");
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const geometry = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    const originalStyle = main.style.cssText;
    main.style.overflow = "hidden";
    main.style.minHeight = "0";
    main.style.height = "20px";
    const short = {
      left: main.getBoundingClientRect().left,
      scrolls: document.documentElement.scrollHeight > innerHeight,
    };
    main.style.height = "300vh";
    const long = {
      left: main.getBoundingClientRect().left,
      scrolls: document.documentElement.scrollHeight > innerHeight,
    };
    main.style.cssText = originalStyle;
    return { short, long, gutter: getComputedStyle(document.documentElement).scrollbarGutter };
  });
  expect(geometry.gutter).toBe("stable");
  expect(geometry.short.scrolls).toBe(false);
  expect(geometry.long.scrolls).toBe(true);
  expect(geometry.long.left).toBe(geometry.short.left);
  for (const [width, height] of [
    [1440, 1000],
    [820, 1180],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(
      page.getByRole("heading", { name: "Gang Beasts mods, with quality." }),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: info.outputPath("home-" + width + ".png"), fullPage: true });
  }
  await page.getByRole("button", { name: "Light theme" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: info.outputPath("home-light-mobile.png"), fullPage: true });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.setViewportSize({ width: 1100, height: 920 });
  const user = credentials("Recovery");
  await register(page, user);
  for (const theme of ["light", "dark"]) {
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [path, title] of [
        ["/studio", "Creator studio"],
        ["/settings", "Account settings"],
      ]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        await expect(page.getByRole("link", { name: "Catalog ranking", exact: true })).toHaveCSS(
          "color",
          theme === "light" ? "rgb(22, 77, 129)" : "rgb(164, 220, 255)",
        );
        await expectNoHorizontalScroll(page);
        await page.screenshot({
          path: info.outputPath(path.slice(1) + "-" + theme + "-" + width + ".png"),
        });
      }
    }
    if (theme === "light") await page.getByRole("button", { name: "Dark theme" }).click();
  }
  await page.setViewportSize({ width: 1100, height: 920 });
  await pool.query(
    "UPDATE session SET expires_at=now()-interval '1 second' WHERE user_id IN (SELECT id FROM \"user\" WHERE email=$1)",
    [user.email],
  );
  await page.goto("/studio");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Creator studio" })).toBeVisible();
  const workspace = await mkdtemp(join(tmpdir(), "by-avatar-"));
  execFileSync("python3", ["tests/e2e/fixture_zip.py", workspace]);
  await page.goto("/settings");
  await page.getByLabel("Avatar image").setInputFiles(join(workspace, "yard-icon.png"));
  await expect(page.getByAltText("Your avatar")).toBeVisible({ timeout: 30_000 });
  expect((await page.request.get("/api/avatars/" + user.handle)).headers()["content-type"]).toBe(
    "image/webp",
  );
  await page.getByRole("button", { name: "Remove avatar", exact: true }).click();
  await expect(page.getByAltText("Your avatar")).toHaveCount(0);
  expect((await page.request.get("/api/avatars/" + user.handle)).status()).toBe(404);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL("/");
  await page.goto("/recover");
  await page.getByLabel("Email").fill(user.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/password reset link/)).toBeVisible();
  await page.goto(await mailLink(user.email, "Reset"));
  await page.getByLabel("New password").fill(password + "-changed");
  await page.getByRole("button", { name: "Choose new password" }).click();
  await expect(page).toHaveURL(/\/login\?reset=1/);
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(password + "-changed");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Creator studio" })).toBeVisible();
  await page.goto("/settings");
  await page.getByLabel("Current password").fill(password + "-changed");
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page).toHaveURL("/");
  expect(await one('SELECT id FROM "user" WHERE email=$1', [user.email])).toBeUndefined();
  await page.goto("/studio");
  await expect(page).toHaveURL(/\/login/);
});

test.afterAll(async () => pool.end());

test("teams, bans and appeals", async ({ browser, page }) => {
  expect(process.env.BEASTYARD_TEST_DB).toBe("1");
  const owner = credentials("TeamOwner");
  const helper = credentials("TeamHelper");
  const manager = credentials("TeamManager");
  const helperContext = await browser.newContext();
  const managerContext = await browser.newContext();
  const collaborator = await helperContext.newPage();
  const staff = await managerContext.newPage();

  await register(page, owner);
  await register(collaborator, helper);
  await register(staff, manager);
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/operator.ts", "grant-admin", manager.handle],
    { stdio: "pipe" },
  );
  await collaborator.locator(".account-menu summary").click();
  await expect(collaborator.getByRole("link", { name: "My appeals" })).toHaveCount(0);
  await expect(collaborator.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
  await collaborator.getByRole("heading", { name: "Creator studio" }).click();
  await expect(collaborator.locator(".account-menu > .dropdown-panel")).toBeHidden();
  expect((await collaborator.request.get("/moderation?queue=appeals")).status()).toBe(404);

  const teamSlug = "test-team-" + suffix;
  await page.goto("/studio/teams");
  await page.getByLabel("Team name", { exact: true }).fill("QA collaboration team");
  await page.getByLabel("Team URL name").fill(teamSlug);
  await page.getByRole("button", { name: "Create team", exact: true }).click();
  const team = page
    .locator(".panel")
    .filter({ has: page.getByRole("link", { name: "QA collaboration team" }) });
  await expect(team).toBeVisible();
  await team.getByLabel("Profile handle").fill(helper.handle);
  await team.getByRole("button", { name: "Apply membership change" }).click();
  await expect(team.getByRole("status")).toHaveText("Saved.");
  const teamId = (await one<{ id: string }>("SELECT id FROM teams WHERE slug=$1", [teamSlug]))!.id;
  await action(
    collaborator,
    "team-action",
    { id: teamId, action: "transfer", handle: owner.handle },
    403,
  );
  await collaborator.goto("/studio/teams");
  await collaborator.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(collaborator.getByRole("link", { name: "QA collaboration team" })).toBeVisible();
  await action(page, "team-action", { id: teamId, action: "transfer", handle: helper.handle });
  await collaborator.reload();
  await expect(collaborator.getByRole("button", { name: "Archive team" })).toBeVisible();
  const helperId = (await one<{ id: string }>("SELECT id FROM profiles WHERE handle=$1", [
    helper.handle,
  ]))!.id;
  await action(staff, "profile-decision", {
    id: helperId,
    action: "banned",
    reason: "Record an isolated moderation test.",
  });
  await collaborator.goto("/studio");
  await expect(
    collaborator.getByRole("heading", { name: "Your creator access is restricted" }),
  ).toBeVisible();
  await collaborator.locator(".account-menu summary").click();
  await collaborator.getByRole("link", { name: "My appeals" }).click();
  await expect(collaborator).toHaveURL("/appeals");
  await page.goto("/appeals");
  await expect(page.getByText("Record an isolated moderation test.")).toHaveCount(0);
  await collaborator
    .getByRole("textbox", { name: "What should the moderator reconsider?" })
    .fill("Please review the evidence for this isolated test case.");
  await collaborator.getByRole("button", { name: "Submit appeal" }).click();
  await expect(collaborator.getByText("Awaiting a decision.")).toBeVisible();
  const appeal = (await one<{ id: string }>("SELECT id FROM appeals WHERE author_id=$1", [
    helperId,
  ]))!.id;
  await action(
    staff,
    "appeal-decision",
    { id: appeal, reason: "This moderator cannot decide their own case." },
    404,
  );
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/operator.ts", "grant-admin", owner.handle],
    { stdio: "pipe" },
  );
  await action(page, "appeal-decision", {
    id: appeal,
    reason: "An independent administrator reviewed the evidence.",
  });
  await action(page, "profile-decision", {
    id: helperId,
    action: "clear",
    reason: "Lift the test account sanction after independent review.",
  });
  await collaborator.reload();
  await expect(
    collaborator.getByText("An independent administrator reviewed the evidence."),
  ).toBeVisible();
  await collaborator.goto("/studio/teams");
  collaborator.once("dialog", (dialog) => dialog.accept());
  await collaborator.getByRole("button", { name: "Archive team" }).click();
  await expect(collaborator.getByText("Archived", { exact: true })).toBeVisible();
  await helperContext.close();
  await managerContext.close();
});

test("large ZIP uploads in pieces", async ({ page }) => {
  expect(process.env.BEASTYARD_TEST_DB).toBe("1");
  const mib = 1024 * 1024;
  const workspace = await mkdtemp(join(tmpdir(), "by-large-"));
  const file = join(workspace, "large.zip");
  execFileSync("python3", [
    "-c",
    "import os,sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],'w') as z: z.writestr('Maps/big.bin',os.urandom(110<<20))",
    file,
  ]);
  const user = credentials("Large");
  await register(page, user);
  await page.getByLabel("Package title").fill("Large arena " + suffix);
  await page.getByLabel("Package URL name").fill("large-arena-" + suffix);
  await page.getByLabel("Category").selectOption("map");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/studio\/releases\//);
  const releaseId = page.url().split("/").pop()!;

  const { href } = await action(page, "upload", {
    id: releaseId,
    kind: "zip",
    zipFormat: "mod",
    size: 60 * mib,
  });
  const headers = { Origin: original, "Content-Type": "application/octet-stream" };
  const piece = (part: number, size: number) =>
    page.request.put(href + "&part=" + part, { headers, data: Buffer.alloc(size) });
  expect((await piece(3, mib)).status()).toBe(400);
  expect((await piece(1, mib)).status()).toBe(400);
  expect((await piece(1, 50 * mib + 1)).status()).toBe(413);
  expect((await piece(2, 10 * mib)).status()).toBe(200);
  expect((await page.request.post(href!, { headers })).status()).toBe(400);
  expect((await piece(1, 50 * mib)).status()).not.toBe(200);

  const sent: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/uploads/"))
      sent.push(request.method() + " " + (url.searchParams.get("part") ?? ""));
  });
  await page.reload();
  await page.getByLabel("ZIP format").selectOption("mod");
  await page.getByLabel("Package ZIP").setInputFiles(file);
  await expect(page.getByText("ZIP received.", { exact: true })).toBeVisible({ timeout: 90_000 });
  expect(sent).toEqual(["PUT 1", "PUT 2", "PUT 3", "POST "]);

  const bytes = await readFile(file);
  const release = await one<{ sha256: string; byte_size: string }>(
    "SELECT sha256,byte_size FROM releases WHERE id=$1",
    [releaseId],
  );
  expect(release).toEqual({
    sha256: createHash("sha256").update(bytes).digest("hex"),
    byte_size: String(bytes.length),
  });
  await expect
    .poll(
      async () =>
        (
          await one<{ status: string }>(
            "SELECT archive_inspection->>'status' AS status FROM releases WHERE id=$1",
            [releaseId],
          )
        )?.status,
      { timeout: 60_000 },
    )
    .toBe("ready");
});

test("visual editor publishes and edits a listing", async ({ browser, page }) => {
  expect(process.env.BEASTYARD_TEST_DB).toBe("1");
  const workspace = await mkdtemp(join(tmpdir(), "by-visual-"));
  execFileSync("python3", ["tests/e2e/fixture_zip.py", workspace]);
  const author = credentials("Painter");
  const moderator = credentials("Checker");
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  await register(page, author);
  await register(staff, moderator);
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/operator.ts", "grant-admin", moderator.handle],
    { stdio: "pipe" },
  );
  await useEditor(page, "visual");

  const title = "Visual yard " + suffix;
  await page.getByLabel("Package title").fill(title);
  await page.getByLabel("Package URL name").fill("visual-yard-" + suffix);
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("gameplay");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/studio\/releases\//);
  const id = page.url().split("/").pop()!;
  await expect(page.getByRole("button", { name: "Visual", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await zip(page, join(workspace, "mod-files.zip"));

  const done = () => page.getByRole("button", { name: "Done" }).click();
  const edit = (part: string) => page.getByRole("button", { name: "Edit " + part }).click();
  await edit("title and summary");
  await expect(page.getByLabel("Package title")).toBeFocused();
  await page.getByLabel("Release version").fill("1.0.0");
  await page.getByLabel("Summary").fill("Edited straight on the page preview.");
  await page.getByLabel("Package title").press("Enter");
  await done();
  await expect(page.getByLabel("Package title")).toBeHidden();
  await expect(page.locator(".package-summary")).toHaveText("Edited straight on the page preview.");

  await edit("screenshots");
  await page.getByLabel("Choose gallery images").setInputFiles(join(workspace, "yard-icon.png"));
  await expect(page.locator(".gallery-editor img")).toHaveCount(1, { timeout: 45_000 });
  await done();
  await expect(page.getByText("1 screenshot", { exact: true })).toBeVisible();

  await edit("description");
  await page
    .getByLabel("Description", { exact: true })
    .fill("A description long enough to pass the submission checks.");
  await done();
  await edit("installation");
  await page
    .getByLabel("Installation instructions", { exact: true })
    .fill("Drop the folder in Mods.");
  await page.getByLabel("Known limitations", { exact: true }).fill("None known.");
  await done();
  await edit("changelog");
  await page.getByLabel("What changed", { exact: true }).fill("First release.");
  await done();
  await edit("compatibility");
  await page.getByLabel("Mod loader").selectOption("MelonLoader");
  await done();
  await expect(page.locator(".release-compatibility")).toContainText("MelonLoader");
  await page.getByLabel("AI assistance").selectOption("entirely_generated");
  await expect(page.locator(".ai-banner")).toBeVisible();
  await expect
    .poll(
      async () =>
        (await one("SELECT data->>'summary' AS summary FROM releases WHERE id=$1", [id]))?.summary,
    )
    .toBe("Edited straight on the page preview.");

  await page.getByRole("button", { name: "Technical", exact: true }).click();
  await expect(page.getByLabel("Summary")).toHaveValue("Edited straight on the page preview.");
  await expect(page.getByLabel("What changed", { exact: true })).toHaveValue("First release.");
  await expect(page.getByLabel("Mod loader")).toHaveValue("MelonLoader");
  await page.getByLabel("Tags").fill("arena, test");
  await page.getByRole("button", { name: "Visual", exact: true }).click();
  await expect(page.getByLabel("Tags")).toHaveValue("arena, test");

  const colorTab = page.getByRole("button", { name: "Page colors", exact: true });
  const colors = page.getByRole("complementary", { name: "Page colors" });
  await page.evaluate(() => scrollTo(0, 0));
  await expect(colorTab).toBeInViewport();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(colorTab).toBeInViewport();
  await colorTab.click();
  await expect(colors).toBeInViewport();
  await colors.locator("[data-appearance-hex]").first().fill("#c0392b");
  await expect(page.locator(".release-view")).toHaveAttribute("data-custom-appearance", /dark/);
  await colors.getByRole("button", { name: "Close colors" }).click();
  await expect(colors).toBeHidden();
  await expect(colorTab).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
  await edit("compatibility");
  await expectNoHorizontalScroll(page);
  await done();
  await page.setViewportSize({ width: 1280, height: 900 });

  await submit(page);
  await expect(page.getByText("Awaiting review", { exact: false }).first()).toBeVisible({
    timeout: 55_000,
  });
  await action(staff, "decision", { id, decision: "approve", reason: "Visual editor check." });
  await expect
    .poll(async () => (await one("SELECT state FROM releases WHERE id=$1", [id]))?.state, {
      timeout: 45_000,
    })
    .toBe("published");

  await page.goto("/studio/releases/" + id + "/edit-listing");
  await edit("screenshots");
  await page.getByLabel("Choose gallery images").setInputFiles(join(workspace, "yard-icon.png"));
  await expect(page.locator(".gallery-editor img")).toHaveCount(2, { timeout: 45_000 });
  await page.getByRole("button", { name: "Remove image 2" }).click();
  await done();
  const unused = page.locator("section", {
    has: page.getByRole("heading", { name: "Uploads not in use" }),
  });
  const middle = async (name: string) => {
    const box = (await unused.getByRole("button", { name }).boundingBox())!;
    return box.y + box.height / 2;
  };
  expect(
    Math.abs((await middle("Add to gallery")) - (await middle("Discard upload"))),
  ).toBeLessThan(1);
  await edit("title and icon");
  await page.getByLabel("Package title").fill("");
  await done();
  await page.getByRole("button", { name: "Submit listing edit" }).click();
  await expect(page.getByLabel("Package title")).toBeVisible();
  await page.getByLabel("Package title").fill(title + " renamed");
  await done();
  await expect(page.getByRole("heading", { name: title + " renamed" })).toBeVisible();
  await page.getByRole("button", { name: "Submit listing edit" }).click();
  await expect(page).toHaveURL(/#listing-edits$|listingEdit=/);
  const proposed = await one<{ title: string; summary: string }>(
    "SELECT proposed_data->>'title' AS title, proposed_data->>'summary' AS summary FROM listing_edits WHERE release_id=$1",
    [id],
  );
  expect(proposed?.title).toBe(title + " renamed");
  await staffContext.close();
});

test("scanner outage", async ({ page }) => {
  test.skip(
    process.env.BEASTYARD_SCANNER_OUTAGE !== "1",
    "Set the outage flag only while the isolated Compose scanner is stopped.",
  );
  expect(process.env.BEASTYARD_TEST_DB).toBe("1");
  const user = credentials("Outage");
  await register(page, user);
  const title = "QA scanner outage " + suffix;
  await page.getByLabel("Package title").fill(title);
  await page.getByLabel("Package URL name").fill("qa-outage-" + suffix);
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("gameplay");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/studio\/releases\//);
  const id = page.url().split("/").pop()!;
  await page.getByLabel("Release version").fill("1.0.0");
  await page.getByLabel("Summary").fill("A fixture for verifying scanner outage behavior.");
  await page
    .getByLabel("Description", { exact: true })
    .fill("This valid inert fixture must stay in quarantine while the scanner is unavailable.");
  await page
    .getByLabel("Installation instructions", { exact: true })
    .fill("Inspect the included README file.");
  await page.getByLabel("What changed", { exact: true }).fill("Added a safe acceptance fixture.");
  await page
    .getByLabel("Known limitations", { exact: true })
    .fill("This fixture is for isolated tests.");
  await action(page, "upload", { id, kind: "zip", size: 250 * 1024 * 1024 + 1 }, 413);
  const intent = await action(page, "upload", { id, kind: "zip", size: 1 });
  const overrun = await page.request.put(intent.href!, {
    headers: { Origin: original, "Content-Type": "application/octet-stream" },
    data: Buffer.from("ab"),
  });
  expect(overrun.status()).toBe(413);
  await expect
    .poll(
      async () =>
        (
          await one("SELECT state FROM uploads WHERE id=$1", [
            intent.href!.split("/").pop()!.split("?")[0],
          ])
        )?.state,
    )
    .toBe("failed");
  const workspace = await mkdtemp(join(tmpdir(), "by-outage-"));
  execFileSync("python3", ["tests/e2e/fixture_zip.py", workspace]);
  await zip(page, join(workspace, "mod-files.zip"));
  await submit(page);
  await expect
    .poll(async () => (await one("SELECT state FROM releases WHERE id=$1", [id]))?.state)
    .toBe("validating");
  await expect
    .poll(
      async () =>
        (
          await one(
            "SELECT state FROM pgboss.job WHERE name='validate' AND data->>'id'=$1 ORDER BY created_on DESC LIMIT 1",
            [id],
          )
        )?.state,
    )
    .toBe("retry");
  expect((await page.request.get("/api/downloads/" + id)).status()).toBe(404);
  expect(
    (await one("SELECT delivery_key FROM releases WHERE id=$1", [id]))?.delivery_key,
  ).toBeNull();
});

import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { one, tx } from "../../lib/db";
import { createProfile } from "../../lib/accounts";
import { releaseData } from "../../lib/model";
import { refreshCatalog } from "../../lib/releases";
import { storePackage } from "../../lib/storage";
import { checkReleaseLayout } from "./release-layout";

const site = process.env.PAGES_E2E_BASE_URL;
const backend = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000").origin;
const inbox = process.env.MAILPIT_URL ?? "http://localhost:8025";
test.skip(
  !site || process.env.BEASTYARD_TEST_DB !== "1",
  "Use an isolated deployment and configure PAGES_E2E_BASE_URL.",
);

const markdownFixture =
  "# Map guide\n\n> View the map from above.\n\n## Details\n\n---\n\nTest release notes.";

async function checkMarkdown(prose: Locator) {
  await expect(prose.getByRole("heading", { name: "Map guide", exact: true })).toHaveCSS(
    "border-bottom-width",
    "1px",
  );
  await expect(prose.getByRole("heading", { name: "Details", exact: true })).toHaveCSS(
    "border-bottom-width",
    "1px",
  );
  await expect(prose.locator("blockquote")).toHaveText("View the map from above.");
  await expect(prose.locator("blockquote")).toHaveCSS("border-inline-start-width", "3px");
  await expect(prose.locator("hr")).toHaveCSS("border-top-width", "1px");
}

async function checkReleaseDocuments(scope: Page | Locator, control: "link" | "button") {
  const document = scope.locator(".release-document");
  await checkMarkdown(document.locator(":scope > .markdown").first());
  await expect(document.getByText(/About this release|pages-fixture/)).toHaveCount(0);
  await expect(document.locator(".release-map-facts blockquote")).toHaveText(
    "Map by the test team.",
  );
  const tint = await scope
    .locator(".release-view")
    .evaluate((el) => getComputedStyle(el).getPropertyValue("--release-content-panel").trim());
  for (const [tab, heading] of [
    ["Installation", "Installation"],
    ["Changelog", "Changes in v1.0.0"],
  ]) {
    await scope
      .getByRole("navigation", { name: /sections/ })
      .getByRole(control, { name: tab, exact: true })
      .click();
    await expect(document.getByRole("heading", { name: heading, exact: true })).toHaveCSS(
      "border-bottom-width",
      "1px",
    );
    await expect(document).toHaveCSS("--panel", tint);
    await checkMarkdown(document.locator(":scope > .markdown").first());
  }
  await scope
    .getByRole("navigation", { name: /sections/ })
    .getByRole(control, { name: "Overview", exact: true })
    .click();
}

async function checkNewsBanner(page: Page, url: string) {
  await page.goto(url);
  const news = page.getByRole("complementary", { name: "Latest announcement" });
  await expect(news.getByRole("link", { name: "Markdown test announcement" })).toBeVisible();
  await news.getByRole("button", { name: "Dismiss" }).click();
  await expect(news).toHaveCount(0);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(news).toHaveCount(0);
}

test(
  "pages frontend: browse and sign in",
  { tag: "@pages" },
  async ({ browser, page, request }, testInfo) => {
    const suffix = randomBytes(5).toString("hex");
    const title =
      "Pages yard " + suffix + " LongTitleForNarrowReleaseHeadersAndDifferentViewportWidths";
    const handle = "pages-" + suffix;
    const email = handle + "@beastyard.test";
    const password = "pages-" + randomBytes(12).toString("hex");
    const replacement = "pages-" + randomBytes(12).toString("hex");
    expect(
      (
        await request.post(backend + "/api/auth/sign-up/email", {
          headers: { Origin: backend },
          data: { name: "Pages test", email, password, callbackURL: "/login?verified=1" },
        })
      ).ok(),
    ).toBe(true);
    let verify = "";
    await expect
      .poll(async () => {
        const data = await (
          await request.get(inbox + "/api/v1/search?query=" + encodeURIComponent("to:" + email))
        ).json();
        if (!data.messages?.[0]) return false;
        const message = await (
          await request.get(inbox + "/api/v1/message/" + data.messages[0].ID)
        ).json();
        verify = message.Text.match(/https?:\/\/[^\s<>]+/)?.[0] ?? "";
        return Boolean(verify);
      })
      .toBe(true);
    expect((await request.get(verify)).ok()).toBe(true);
    const user = await one<{ id: string }>(
      'SELECT id FROM "user" WHERE email=$1 AND email_verified',
      [email],
    );
    expect(user).toBeTruthy();
    await createProfile(user!.id, handle, "Pages test");

    const file = execFileSync("python3", [
      "-c",
      `import sys, zipfile
with zipfile.ZipFile(sys.stdout.buffer, "w") as archive:
    archive.writestr("Mods/fixture.txt", "beastyard pages fixture")
`,
    ]);
    const objectKey = "release/qa/" + suffix + "/mod.zip";
    await storePackage(objectKey, Readable.from([file]));
    const { packageId, releaseId, announcementId } = await tx(async (conn) => {
      const profile = await one<{ id: string; teamId: string }>(
        `SELECT p.id,t.id AS "teamId" FROM profiles p
      JOIN team_members tm ON tm.profile_id=p.id JOIN teams t ON t.id=tm.team_id
      WHERE p.user_id=$1 AND t.personal`,
        [user!.id],
        conn,
      );
      const item = await one<{ id: string }>(
        "INSERT INTO packages(team_id,created_by,slug,category) VALUES($1,$2,'pages-yard','map') RETURNING id",
        [profile!.teamId, profile!.id],
        conn,
      );
      const release = await one<{ id: string }>(
        `INSERT INTO releases(package_id,created_by,version,state,data,published_at,delivery_key,delivered_byte_size)
      VALUES($1,$2,'1.0.0','published',$3,now(),$4,$5) RETURNING id`,
        [
          item!.id,
          profile!.id,
          releaseData.parse({
            title,
            summary: "A Pages browser test fixture.",
            description: markdownFixture,
            tags: ["pages-fixture"],
            installation: markdownFixture,
            changelog: markdownFixture,
            mapCredits: "> Map by the test team.",
            appearance: { tint: "#258244" },
          }),
          objectKey,
          file.length,
        ],
        conn,
      );
      const announcement = await one<{ id: string }>(
        "INSERT INTO announcements(author_id,title,body) VALUES($1,'Markdown test announcement',$2) RETURNING id",
        [profile!.id, markdownFixture],
        conn,
      );
      await refreshCatalog(conn, item!.id);
      return { packageId: item!.id, releaseId: release!.id, announcementId: announcement!.id };
    });

    await checkNewsBanner(page, site! + "/maps/");
    await page.goto(site! + "/maps/?q=pages-fixture");
    await page.getByRole("link", { name: title }).click();
    await expect(page).toHaveURL(/\/mod\/\?/);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await checkReleaseDocuments(page, "link");
    await checkReleaseLayout(page);
    const hostedPage = await browser.newPage();
    try {
      await checkNewsBanner(hostedPage, backend + "/maps");
      await hostedPage.goto(backend + `/mods/${handle}/pages-yard`);
      await checkReleaseDocuments(hostedPage, "link");
      await checkReleaseLayout(hostedPage);
      await hostedPage.goto(backend + `/announcements/${announcementId}`);
      await checkMarkdown(hostedPage.locator(".markdown"));
      expect(
        (
          await hostedPage.request.post(backend + "/api/auth/sign-in/email", {
            headers: { Origin: backend },
            data: { email, password },
          })
        ).ok(),
      ).toBe(true);
      await hostedPage.goto(backend + `/studio/releases/${releaseId}`);
      await hostedPage.getByRole("button", { name: "Preview listing", exact: true }).click();
      const preview = hostedPage.getByRole("dialog", { name: "Public listing preview" });
      await checkReleaseDocuments(preview, "button");
      await checkReleaseLayout(hostedPage, preview);
    } finally {
      await hostedPage.close();
    }
    const downloadLink = page.getByRole("link", { name: "Download mod files", exact: false });
    const downloadUrl = await downloadLink.getAttribute("href");
    const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()]);
    expect(await download.failure()).toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(file);
    const listing = page.url();

    await page.getByText("Sign in", { exact: true }).click();
    const [popup] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("button", { name: "Open sign-in window" }).click(),
    ]);
    await expect(popup.getByRole("heading", { name: "Sign in to BEASTYARD" })).toBeVisible();
    expect(new URL(popup.url()).origin).toBe(backend);
    await popup.screenshot({ path: testInfo.outputPath("pages-sign-in-window.png") });
    await popup.getByLabel("Email").fill(email);
    await popup.getByLabel("Password", { exact: true }).fill(password);
    await popup.getByRole("button", { name: "Sign in", exact: true }).click();
    const [exchange] = await Promise.all([
      page.waitForRequest((item) => new URL(item.url()).pathname === "/api/pages/exchange"),
      popup.getByRole("button", { name: "Continue to BEASTYARD" }).click(),
    ]);
    await expect(page.getByText(handle, { exact: true })).toBeVisible();
    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect(page).toHaveURL(listing);
    expect(await exchange.headerValue("cookie")).toBeNull();
    const replay = await request.post(backend + "/api/pages/exchange", {
      headers: { Origin: site! },
      data: exchange.postDataJSON(),
    });
    expect(replay.status()).toBe(401);
    const foreign = await request.fetch(backend + "/api/pages/exchange", {
      method: "OPTIONS",
      headers: { Origin: "https://outside.example", "Access-Control-Request-Method": "POST" },
    });
    expect(foreign.status()).toBe(403);
    expect(foreign.headers()["access-control-allow-origin"]).toBeUndefined();
    const [favorite] = await Promise.all([
      page.waitForRequest(
        (item) =>
          item.method() === "POST" && new URL(item.url()).pathname === "/api/pages/favorite",
      ),
      page.getByRole("button", { name: "Favorite", exact: true }).click(),
    ]);
    const originalAccess = await favorite.headerValue("authorization");
    expect(originalAccess).toMatch(/^Bearer /);
    await expect(page.getByRole("button", { name: "Remove favorite" })).toBeVisible();

    await page.getByText(handle, { exact: true }).click();
    const [change] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("button", { name: "Change password", exact: false }).click(),
    ]);
    await change.getByLabel("Current password").fill(password);
    await change.getByLabel("New password").fill(replacement);
    await change.getByRole("button", { name: "Change password and return" }).click();
    await expect(page.getByText("Password changed.", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(listing);
    await expect.poll(() => change.isClosed()).toBe(true);
    expect(
      (
        await request.get(backend + "/api/pages/me", {
          headers: { Origin: site!, Authorization: originalAccess! },
        })
      ).status(),
    ).toBe(401);
    const summary = page.locator(".account-menu > summary");
    if (!(await page.locator(".account-menu").evaluate((el) => (el as HTMLDetailsElement).open)))
      await summary.click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByText("Signed out.", { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    if (!(await page.locator(".account-menu").evaluate((el) => (el as HTMLDetailsElement).open)))
      await summary.click();
    await page.getByRole("button", { name: "Use this tab instead" }).click();
    await expect(page.getByRole("heading", { name: "Sign in to BEASTYARD" })).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(replacement);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("button", { name: "Continue to BEASTYARD" }).click();
    await expect(page).toHaveURL(listing);
    await expect(page.getByText(handle, { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("pages-mobile.png"), fullPage: true });
    await page.getByRole("button", { name: "Light theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.screenshot({ path: testInfo.outputPath("pages-mobile-light.png"), fullPage: true });

    await one("UPDATE packages SET hidden_at=now() WHERE id=$1 RETURNING id", [packageId]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
    expect((await request.get(downloadUrl!, { maxRedirects: 0 })).status()).toBe(404);
  },
);

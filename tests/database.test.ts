import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { browse, homeGallery } from "../lib/catalog";
import { rows, one, pool, tx } from "../lib/db";
import { Problem } from "../lib/errors";
import { requestListingEdit, reviewListingEdit, withdrawListingEdit } from "../lib/listing-edits";
import { packageAction } from "../lib/moderation";
import { releaseData } from "../lib/model";
import {
  createDraft,
  newVersion,
  refreshCatalog,
  reviewRelease,
  saveDraft,
  submit,
  type Release,
} from "../lib/releases";
import type { Profile } from "../lib/auth";
import { newUpload } from "../lib/storage";

const isolated = process.env.BEASTYARD_TEST_DB === "1" && Boolean(process.env.DATABASE_URL);
if (isolated) after(() => pool.end());

test("listing edit review", { skip: !isolated }, async () => {
  const token = randomUUID().slice(0, 8);
  const { author, reviewer, outsider, pack, release } = await tx(async (conn) => {
    async function profile(suffix: string, role: string) {
      const user = "edit-" + token + "-" + suffix;
      await conn.query(
        "INSERT INTO \"user\"(id,name,email,email_verified) VALUES($1,$1,$1||'@isolated.test',true)",
        [user],
      );
      return (await one<Profile>(
        "INSERT INTO profiles(user_id,handle,name,role) VALUES($1,$1,$2,$3) RETURNING *",
        [user, suffix, role],
        conn,
      ))!;
    }
    const author = await profile("author", "moderator");
    const reviewer = await profile("reviewer", "moderator");
    const outsider = await profile("outsider", "member");
    const team = (await one<{ id: string }>(
      "INSERT INTO teams(slug,name) VALUES($1,'Edit fixture') RETURNING id",
      ["edit-" + token],
      conn,
    ))!;
    await conn.query("INSERT INTO team_members(team_id,profile_id,role) VALUES($1,$2,'owner')", [
      team.id,
      author.id,
    ]);
    const pack = (await one<{ id: string }>(
      "INSERT INTO packages(team_id,created_by,slug,category) VALUES($1,$2,'listing-fixture','gameplay') RETURNING id",
      [team.id, author.id],
      conn,
    ))!;
    const data = releaseData.parse({
      title: "Original fixture " + token,
      description: "An original release description that meets the publication length.",
      summary: "Original summary",
      disclosure: "assisted",
    });
    const release = (await one<{ id: string }>(
      "INSERT INTO releases(package_id,created_by,version,data,state,published_at,delivery_key) VALUES($1,$2,'1.0.0',$3,'published',now(),'test-fixture.zip') RETURNING id",
      [pack.id, author.id, data],
      conn,
    ))!;
    await refreshCatalog(conn, pack.id);
    return { author, reviewer, outsider, pack, release };
  });
  async function pending() {
    return (await one<{ id: string }>(
      "SELECT id FROM listing_edits WHERE package_id=$1 AND state='pending'",
      [pack.id],
    ))!.id;
  }
  try {
    await assert.rejects(
      requestListingEdit(outsider, release.id, 0, { title: "Unauthorized title" }),
      (error: unknown) => error instanceof Problem && error.status === 403,
    );
    await assert.rejects(requestListingEdit(author, release.id, 0, { disclosure: "none" }));
    await assert.rejects(
      requestListingEdit(author, release.id, 0, { coverImageId: randomUUID() }),
      /Choose a cover/,
    );

    await requestListingEdit(author, release.id, 0, { title: "Rejected title" });
    const denied = await pending();
    await assert.rejects(
      reviewListingEdit(author, denied, "approve", "Self approval attempt."),
      (error: unknown) => error instanceof Problem && error.status === 403,
    );
    await reviewListingEdit(reviewer, denied, "reject", "Keep the original title.");
    assert.match(
      (await one<Release>("SELECT data FROM releases WHERE id=$1", [release.id]))!.data.title,
      /^Original/,
    );

    await requestListingEdit(author, release.id, 0, { title: "Withdrawn title" });
    const withdrawn = await pending();
    await withdrawListingEdit(author, withdrawn);
    await assert.rejects(
      reviewListingEdit(reviewer, withdrawn, "approve", "This is already withdrawn."),
      /already closed/,
    );

    const dep = { target: "ts:Example/CementGB", range: "1.0.0", optional: false };
    await assert.rejects(
      requestListingEdit(author, release.id, 0, { dependencies: [dep, dep] }),
      /each dependency once/,
    );
    await requestListingEdit(author, release.id, 0, {
      title: "Approved " + token,
      dependencies: [dep],
      online: "no",
      side: "host",
    });
    const approved = await pending();
    await assert.rejects(
      requestListingEdit(author, release.id, 0, { tags: ["duplicate"] }),
      /already has/,
    );
    const decisions = await Promise.allSettled([
      reviewListingEdit(reviewer, approved, "approve", "Approved the updated title."),
      reviewListingEdit(reviewer, approved, "approve", "Concurrent approval attempt."),
    ]);
    assert.equal(decisions.filter((result) => result.status === "fulfilled").length, 1);
    const updated = (await one<Release>("SELECT * FROM releases WHERE id=$1", [release.id]))!;
    assert.equal(updated.revision, 1);
    assert.equal(updated.delivery_key, "test-fixture.zip");
    assert.equal(updated.version, "1.0.0");
    assert.equal(updated.data.disclosure, "assisted");
    assert.deepEqual(updated.data.dependencies, [dep]);
    assert.equal(
      (await one("SELECT external_ref FROM dependencies WHERE release_id=$1", [release.id]))
        ?.external_ref,
      dep.target,
    );
    assert.equal((await browse({ q: token, side: "host" })).total, 0);
    assert.equal((await browse({ q: token, online: "no" })).total, 1);
    assert.deepEqual(
      (await one("SELECT name FROM catalog_search WHERE package_id=$1", [pack.id]))?.name,
      "Approved " + token,
    );

    await requestListingEdit(author, release.id, 1, { tags: ["old release"] });
    const superseded = await pending();
    await tx(async (conn) => {
      await conn.query(
        "INSERT INTO releases(package_id,created_by,version,data,state,published_at) VALUES($1,$2,'2.0.0',$3,'published',now())",
        [pack.id, author.id, updated.data],
      );
      await refreshCatalog(conn, pack.id);
    });
    assert.equal(
      (await one("SELECT state FROM listing_edits WHERE id=$1", [superseded]))?.state,
      "superseded",
    );
    await assert.rejects(
      requestListingEdit(author, release.id, 1, { title: "Historical edit" }),
      /current public release/,
    );
    const current = (await one<{ release_id: string }>(
      "SELECT release_id FROM catalog_search WHERE package_id=$1",
      [pack.id],
    ))!.release_id;
    await requestListingEdit(author, current, 0, { tags: ["hidden release"] });
    const hidden = await pending();
    await packageAction(reviewer, pack.id, "hide", "Withdraw this fixture from the catalog.");
    assert.equal(
      (await one("SELECT state FROM listing_edits WHERE id=$1", [hidden]))?.state,
      "superseded",
    );
  } finally {
    await tx(async (conn) => {
      await conn.query("UPDATE packages SET hidden_at=now() WHERE id=$1", [pack.id]);
      await refreshCatalog(conn, pack.id);
    });
  }
});

test("artwork carries over to new versions", { skip: !isolated }, async () => {
  const token = "cover-" + randomUUID().slice(0, 8);
  const { author, reviewer, pack, release, first, second } = await tx(async (conn) => {
    const profile = async (suffix: string, role: string) => {
      const name = token + "-" + suffix;
      await conn.query(
        "INSERT INTO \"user\"(id,name,email,email_verified) VALUES($1,$1,$1||'@isolated.test',true)",
        [name],
      );
      return (await one<Profile>(
        "INSERT INTO profiles(user_id,handle,name,role) VALUES($1,$1,$1,$2) RETURNING *",
        [name, role],
        conn,
      ))!;
    };
    const author = await profile("author", "member"),
      reviewer = await profile("reviewer", "moderator");
    const team = (await one<{ id: string }>(
      "INSERT INTO teams(slug,name) VALUES($1,$1) RETURNING id",
      [token],
      conn,
    ))!;
    await conn.query("INSERT INTO team_members(team_id,profile_id,role) VALUES($1,$2,'owner')", [
      team.id,
      author.id,
    ]);
    const pack = (await one<{ id: string }>(
      "INSERT INTO packages(team_id,created_by,slug,category) VALUES($1,$2,'gallery','map') RETURNING id",
      [team.id, author.id],
      conn,
    ))!;
    const release = (await one<{ id: string }>(
      "INSERT INTO releases(package_id,created_by,version,data,state,published_at) VALUES($1,$2,'1.0.0',$3,'published',now()) RETURNING id",
      [pack.id, author.id, { title: token }],
      conn,
    ))!;
    const first = randomUUID(),
      second = randomUUID();
    await conn.query(
      `INSERT INTO uploads(id,owner_id,release_id,kind,expected_size,state,delivery_key,gallery_position)
      VALUES($3,$1,$2,'image',100,'processed','first.webp',0),($4,$1,$2,'image',100,'processed','second.webp',1)`,
      [author.id, release.id, first, second],
    );
    await refreshCatalog(conn, pack.id);
    return { author, reviewer, pack, release, first, second };
  });
  const pending = async () =>
    (await one<{ id: string }>(
      "SELECT id FROM listing_edits WHERE package_id=$1 AND state='pending'",
      [pack.id],
    ))!.id;
  try {
    assert.equal((await browse({ q: token })).result[0]?.image, first);
    const appearance = {
      accent: "#e73356",
      links: "#003355",
      tint: "#279b97",
      dark: { accent: "#7ed4a6" },
      light: { tint: "#976bc4" },
    };
    const readAppearance = async () =>
      releaseData.parse(
        (await one<{ data: unknown }>("SELECT data FROM releases WHERE id=$1", [release.id]))?.data,
      ).appearance;
    await assert.rejects(
      requestListingEdit(author, release.id, 0, { appearance: { tint: "red" } }),
      /six-digit hex color/,
    );
    await assert.rejects(
      requestListingEdit(author, release.id, 0, { backgroundImageId: randomUUID() }),
      /Choose a background/,
    );
    await requestListingEdit(author, release.id, 0, {
      coverImageId: second,
      backgroundImageId: first,
      coverStyle: "both",
      appearance,
    });
    assert.equal((await browse({ q: token })).result[0]?.image, first);
    assert.deepEqual(await readAppearance(), releaseData.parse({}).appearance);
    await reviewListingEdit(
      reviewer,
      await pending(),
      "approve",
      "Approved selected gallery cover and colors.",
    );
    assert.equal((await browse({ q: token })).result[0]?.image, second);
    assert.deepEqual(await readAppearance(), appearance);
    const draft = await newVersion(author, release.id);
    const cloned = (await one<{ data: Release["data"] }>("SELECT data FROM releases WHERE id=$1", [
      draft,
    ]))!.data;
    const image = await one(
      "SELECT delivery_key,gallery_position FROM release_gallery WHERE release_id=$1 AND id=$2",
      [draft, cloned.coverImageId],
    );
    const background = await one(
      "SELECT delivery_key,gallery_position FROM release_gallery WHERE release_id=$1 AND id=$2",
      [draft, cloned.backgroundImageId],
    );
    assert.notEqual(cloned.coverImageId, second);
    assert.notEqual(cloned.backgroundImageId, first);
    assert.equal(cloned.coverStyle, "both");
    assert.deepEqual(cloned.appearance, appearance);
    assert.deepEqual(image, { delivery_key: "second.webp", gallery_position: 1 });
    assert.deepEqual(background, { delivery_key: "first.webp", gallery_position: 0 });
    const gallery = await homeGallery();
    assert.equal(gallery.includes(first), true);
    assert.equal(gallery.includes(second), true);
    assert.equal(gallery.includes(cloned.coverImageId!), false);
    assert.equal(gallery.includes(cloned.backgroundImageId!), false);
    await pool.query(
      `INSERT INTO uploads(owner_id,release_id,kind,expected_size,state,delivery_key,gallery_position)
      SELECT $1,$2,'image',100,'processed','extra.webp',n FROM generate_series(2,7) AS n`,
      [author.id, draft],
    );
    await assert.rejects(newUpload(author, draft, "image", 100, ""), /up to eight gallery images/);
    await requestListingEdit(author, release.id, 1, { gallery: [{ id: second, caption: "" }] });
    await reviewListingEdit(
      reviewer,
      await pending(),
      "approve",
      "Approved removing the separate background.",
    );
    assert.equal((await browse({ q: token })).result[0]?.image, second);
    const revised = (await one<{ data: Release["data"] }>("SELECT data FROM releases WHERE id=$1", [
      release.id,
    ]))!.data;
    assert.equal(revised.coverImageId, second);
    assert.equal(revised.backgroundImageId, null);
    assert.equal((await homeGallery()).includes(first), false);
  } finally {
    await tx(async (conn) => {
      await conn.query("UPDATE packages SET hidden_at=now() WHERE id=$1", [pack.id]);
      await refreshCatalog(conn, pack.id);
    });
  }
});

test("catalog filtering", { skip: !isolated }, async () => {
  const rollback = new Error("Rollback test fixtures.");
  try {
    await tx(async (conn) => {
      const token = randomUUID().slice(0, 8);
      const person = (await one<{ id: string }>(
        "INSERT INTO profiles(handle,name) VALUES($1,$2) RETURNING id",
        ["catalog-" + token, "Catalog test"],
        conn,
      ))!;
      const team = (await one<{ id: string }>(
        "INSERT INTO teams(slug,name) VALUES($1,$2) RETURNING id",
        ["catalog-" + token, "Catalog test team"],
        conn,
      ))!;
      const ids: string[] = [];
      for (let i = 0; i < 20; i++) {
        const pack = (await one<{ id: string }>(
          "INSERT INTO packages(team_id,created_by,slug,category) VALUES($1,$2,$3,'map') RETURNING id",
          [team.id, person.id, "map-" + token + "-" + i],
          conn,
        ))!;
        const data = releaseData.parse({
          title: "Craneworks " + token + " " + i,
          description: "A catalog indexing test",
          gameVersions: ["test-build"],
          loader: "MelonLoader",
        });
        const item = (await one<{ id: string }>(
          "INSERT INTO releases(package_id,created_by,version,data,state,published_at) VALUES($1,$2,'1.0.0',$3,$4,CASE WHEN $4='published' THEN now() END) RETURNING id",
          [pack.id, person.id, data, i < 19 ? "published" : "draft"],
          conn,
        ))!;
        await refreshCatalog(conn, pack.id);
        ids.push(item.id);
      }
      const result = await browse({ q: token }, conn);
      assert.equal(result.total, 19);
      assert.equal(result.result.length, 18);
      assert.equal(
        (
          await browse(
            { q: token, page: "2", category: "map", loader: "MelonLoader", game: "test-build" },
            conn,
          )
        ).result.length,
        1,
      );
      assert.equal((await browse({ q: token, game: "different" }, conn)).total, 0);
      assert.equal((await browse({ q: token, verified: "1" }, conn)).total, 0);
      await conn.query(
        "INSERT INTO verification_evidence(release_id,reviewer_id,status,game_version,loader_version,platform,steps,result,tested_at) VALUES($1,$2,'verified','test-build','MelonLoader 0.7.3','Windows','test steps','test result',now()-interval '181 days'),($3,$2,'verified','test-build','MelonLoader 0.7.3','Windows','test steps','test result',now())",
        [ids[0], person.id, ids[1]],
      );
      assert.equal((await browse({ q: token, verified: "1" }, conn)).total, 1);
      assert.equal(
        (await one("SELECT trust FROM release_trust WHERE id=$1", [ids[0]], conn))?.trust,
        "outdated",
      );
      await conn.query(
        "INSERT INTO supported_targets(game_version) VALUES($1) ON CONFLICT DO NOTHING",
        ["other-build-" + token],
      );
      assert.equal((await browse({ q: token, verified: "1" }, conn)).total, 0);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
});

test("drafts, permissions and audit log", { skip: !isolated }, async () => {
  const token = randomUUID().slice(0, 8);
  async function profile(kind: string, role: Profile["role"]) {
    const id = kind + "-" + token;
    await pool.query(
      "INSERT INTO \"user\"(id,name,email,email_verified) VALUES($1,$1,$1||'@isolated.test',true)",
      [id],
    );
    return (await one<Profile>(
      "INSERT INTO profiles(user_id,handle,name,role) VALUES($1,$1,$1,$2) RETURNING *",
      [id, role],
    ))!;
  }
  const author = await profile("author", "moderator"),
    stranger = await profile("other", "member");
  const team = (await one<{ id: string }>(
    "INSERT INTO teams(slug,name) VALUES($1,$2) RETURNING id",
    ["team-" + token, "Permission test team"],
  ))!;
  await pool.query("INSERT INTO team_members(team_id,profile_id,role) VALUES($1,$2,'owner')", [
    team.id,
    author.id,
  ]);
  const release = await createDraft(author, {
    team: team.id,
    category: "gameplay",
    slug: "test-release",
    title: "Author permission fixture",
  });
  const data = releaseData.parse({
    title: "Garage test fixture",
    summary: "An isolated integration package.",
    description: "Long enough to qualify as a useful submission description.",
    installation: "Install the provided files per the readme.",
    changelog: "First release.",
    limitations: "Test fixture only.",
  });
  await assert.rejects(
    saveDraft(stranger, { id: release, revision: 0, data, version: "1.0.0" }),
    (e: unknown) => e instanceof Problem && e.status === 403,
  );
  assert.equal(await saveDraft(author, { id: release, revision: 0, data, version: "1.0.0" }), 1);
  await assert.rejects(
    saveDraft(author, { id: release, revision: 0, data, version: "1.0.0" }),
    (e: unknown) => e instanceof Problem && e.status === 409,
  );
  await assert.rejects(submit(author, release, 1, "none"), /Choose an AI disclosure/);
  assert.equal(
    await saveDraft(author, {
      id: release,
      revision: 1,
      data: { ...data, disclosure: "none" },
      version: "1.0.0",
    }),
    2,
  );
  await assert.rejects(submit(author, release, 1, "none"), /draft changed elsewhere/);
  await assert.rejects(submit(author, release, 2, "assisted"), /currently saved/);
  await assert.rejects(submit(author, release, 2, "none"), /Upload a ZIP/);
  await pool.query(
    "UPDATE releases SET object_key='unit-only',object_version='fixture',sha256='fixture',byte_size=1 WHERE id=$1",
    [release],
  );
  const pending = await Promise.allSettled([
    submit(author, release, 2, "none"),
    submit(author, release, 2, "none"),
  ]);
  assert.equal(pending.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    (await one<Release>("SELECT state FROM releases WHERE id=$1", [release]))?.state,
    "submitted",
  );
  assert.equal((await rows("SELECT 1 FROM outbox WHERE payload->>'id'=$1", [release])).length, 1);
  await pool.query("DELETE FROM outbox WHERE payload->>'id'=$1", [release]);
  await pool.query("UPDATE releases SET state='review' WHERE id=$1", [release]);
  await assert.rejects(
    reviewRelease(author, release, "approve", "Self review should fail."),
    (e: unknown) => e instanceof Problem && e.status === 403,
  );
  await assert.rejects(
    reviewRelease(stranger, release, "approve", "Members cannot approve."),
    (e: unknown) => e instanceof Problem && e.status === 403,
  );
  await assert.rejects(
    pool.query("UPDATE audit_events SET reason='replaced' WHERE target_id=$1", [release]),
    /append-only/,
  );
  await pool.query("UPDATE releases SET state='withdrawn' WHERE id=$1", [release]);
});

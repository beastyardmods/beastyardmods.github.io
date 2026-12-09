import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { PgBoss } from "pg-boss";
import { env } from "../lib/auth";
import { one, pool, rows, tx } from "../lib/db";
import { audit, canEdit, getRelease, notify, refreshCatalog, type Release } from "../lib/releases";
import {
  copyToDelivery,
  discardUploadParts,
  getPackageIcon,
  putMedia,
  quarantineObject,
  storePackage,
} from "../lib/storage";
import { resolvePack } from "../lib/modpacks";
import type { ExternalRequirement } from "../lib/pack-solver";
import semver from "semver";
import {
  bundleMetadata,
  parsePin,
  thunderstoreOptions,
  type ArchiveInspection,
  type ArchiveMetadata,
  type BundleFormat,
  type ZipFormat,
} from "../lib/package-formats";

type Job = { id: string; revision?: number };
type ScannedMetadata = Omit<ArchiveMetadata, "iconKey"> & { icon?: string };
type ScanResult = ScannedMetadata & {
  errors?: string[];
  warnings?: string[];
  engine?: string;
  thunderstoreCandidate?: ScannedMetadata;
  externalDependency?: ExternalRequirement;
};
type ArchiveUpload = {
  release_id: string;
  object_key: string;
  object_version: string;
  expected_size: string;
  sha256: string;
  zip_format: ZipFormat | null;
};

function scannerTransport() {
  if (process.env.SCANNER_SOCKET) return { socketPath: process.env.SCANNER_SOCKET };
  if (process.env.BEASTYARD_PRODUCTION === "1")
    throw new Error("Production requires an isolated scanner socket.");
  const endpoint = new URL(env("SCAN_URI"));
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1")
    throw new Error("Use a local scanner socket or loopback endpoint.");
  return { hostname: endpoint.hostname, port: endpoint.port };
}

async function scannerReady() {
  return new Promise<boolean>((resolve) => {
    const req = request(
      { ...scannerTransport(), path: "/health", signal: AbortSignal.timeout(2000) },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.once("error", () => resolve(false));
    req.end();
  });
}

function scannerRequest(
  mode: string,
  input: Readable,
  size: string,
  sha: string,
  format?: ZipFormat,
  metadata?: Buffer,
) {
  const header: Record<string, string> = {
    "Content-Length": String(Number(size) + (metadata?.length ?? 0)),
    "X-Content-SHA256": sha,
  };
  if (format) header["X-Zip-Format"] = format;
  if (metadata) header["X-Package-Metadata-Length"] = String(metadata.length);
  const body = metadata
    ? Readable.from(
        (async function* () {
          yield metadata;
          yield* input;
        })(),
      )
    : input;
  return new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
    const req = request(
      {
        ...scannerTransport(),
        method: "POST",
        path: "/" + mode,
        signal: AbortSignal.timeout(180_000),
        headers: header,
      },
      resolve,
    );
    req.once("error", reject);
    void pipeline(body, req).catch(reject);
  });
}

async function inspect(
  mode: "zip" | "image" | "icon" | "inspect",
  input: Readable,
  size: string,
  sha: string,
  format?: ZipFormat,
) {
  const result = await scannerRequest(mode, input, size, sha, format);
  const status = result.statusCode ?? 503;
  if (![200, 422].includes(status)) {
    result.destroy();
    throw new Error("Scanner temporarily unavailable.");
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of result) {
    bytes += chunk.length;
    if (bytes > 8 * 1024 * 1024) throw new Error("Scanner response exceeded its limit.");
    chunks.push(chunk);
  }
  return { status, body: Buffer.concat(chunks) };
}

async function setInspection(upload: ArchiveUpload, inspection: ArchiveInspection) {
  await pool.query(
    "UPDATE releases SET archive_inspection=$5 WHERE id=$1 AND object_key=$2 AND object_version=$3 AND sha256=$4 AND zip_format=$6",
    [
      upload.release_id,
      upload.object_key,
      upload.object_version,
      upload.sha256,
      inspection,
      upload.zip_format ?? "legacy",
    ],
  );
}
function getArchiveUpload(id: string) {
  return one<ArchiveUpload>(
    "SELECT u.release_id,u.object_key,u.object_version,u.expected_size,u.sha256,u.zip_format FROM uploads u JOIN releases r ON r.id=u.release_id AND r.object_key=u.object_key AND r.object_version=u.object_version AND r.sha256=u.sha256 WHERE u.id=$1 AND u.kind='zip' AND u.state='stored'",
    [id],
  );
}
async function inspectArchive({ id }: Job) {
  const upload = await getArchiveUpload(id);
  if (!upload) return;
  const response = await inspect(
    "inspect",
    await quarantineObject(upload.object_key, upload.object_version),
    upload.expected_size,
    upload.sha256,
    upload.zip_format ?? "legacy",
  );
  const result = JSON.parse(response.body.toString()) as ScanResult;
  if (response.status === 422) {
    await setInspection(upload, {
      status: "failed",
      error: result.errors?.[0] ?? "The ZIP could not be inspected.",
    });
    return;
  }
  const metadata = async ({
    rootConflicts,
    manifest,
    readme,
    changelog,
    icon,
  }: ScannedMetadata): Promise<ArchiveMetadata> => ({
    rootConflicts,
    manifest,
    readme,
    changelog,
    iconKey: icon ? await saveScannedIcon("icon/import-" + id + ".png", icon) : undefined,
  });
  const candidate = result.thunderstoreCandidate;
  await setInspection(upload, {
    status: "ready",
    ...(await metadata(result)),
    thunderstoreCandidate: candidate && (await metadata(candidate)),
  });
}

async function saveScannedIcon(key: string, encoded: string) {
  const body = Buffer.from(encoded, "base64");
  if (!body.length || body.length > 400_000) throw new Error("Invalid release icon payload.");
  await putMedia(key, body);
  return key;
}

async function validate({ id, revision }: Job) {
  const release = await tx(async (conn) => {
    const r = await getRelease(id, conn, true);
    if (
      !r ||
      r.revision !== revision ||
      !["submitted", "validating"].includes(r.state) ||
      r.hidden_at
    )
      return;
    await conn.query("UPDATE releases SET state='validating',updated_at=now() WHERE id=$1", [id]);
    return r;
  });
  if (!release) return;
  let result: ScanResult;
  if (release.category === "modpack") {
    const pack = await resolvePack(release.data.dependencies);
    result = {
      engine: "BEASTYARD modpack resolver",
      errors: pack.ok ? [] : [pack.reason],
      externalDependency: pack.ok ? undefined : pack.external,
    };
  } else {
    if (!release.object_key || !release.object_version || !release.sha256 || !release.byte_size)
      throw new Error("Incomplete upload binding.");
    const response = await inspect(
      "zip",
      await quarantineObject(release.object_key, release.object_version),
      release.byte_size,
      release.sha256,
      release.zip_format,
    );
    result = JSON.parse(response.body.toString()) as ScanResult;
    const errors = [...(result.errors ?? [])];
    if (response.status === 200 && release.zip_format !== "mod") {
      if (release.zip_format === "legacy" && result.manifest?.version_number !== release.version)
        errors.push("ZIP manifest version does not match this release.");
      for (const ref of result.manifest?.dependencies ?? []) {
        const pin = parsePin(ref);
        if (
          !pin ||
          !release.data.dependencies.some(
            (dep) =>
              !dep.optional &&
              dep.target.toLowerCase() === pin.target.toLowerCase() &&
              semver.satisfies(pin.range, dep.range),
          )
        ) {
          errors.push("Declare this required manifest dependency in the listing: " + ref + ".");
        }
      }
    } else if (response.status === 422 && !errors.length)
      errors.push("The scanner rejected the archive.");
    result.errors = errors;
  }
  const outcome = result.errors?.length ? "validation_failed" : "review";
  const { manifest, icon, readme: _readme, changelog: _changes, ...details } = result;
  const legacyIcon =
    outcome === "review" && icon && !release.package_icon_key
      ? await saveScannedIcon("icon/legacy-" + id + "-" + revision + ".png", icon)
      : null;
  await tx(async (conn) => {
    const current = await getRelease(id, conn, true);
    if (
      !current ||
      current.revision !== revision ||
      current.state !== "validating" ||
      current.hidden_at
    )
      return;
    await conn.query(
      "UPDATE releases SET state=$2,manifest=$3,validation=$4,icon_key=$5,package_icon_key=coalesce(package_icon_key,$6),package_icon_source=CASE WHEN $6::text IS NOT NULL THEN 'import' ELSE package_icon_source END,updated_at=now() WHERE id=$1",
      [
        id,
        outcome,
        manifest ?? null,
        { ...details, scannedAt: new Date().toISOString() },
        outcome === "review" ? (current.package_icon_key ?? legacyIcon) : null,
        legacyIcon,
      ],
    );
    await audit(conn, null, outcome, "release", id, "Automated validation completed.");
    await notify(
      conn,
      current.created_by,
      "validation:" + id + ":" + revision,
      outcome === "review" ? "Submission is ready for review" : "Upload validation found issues",
      "/studio/releases/" + id,
    );
  });
}

async function packageDownload(release: Release, key: string, metadata: object) {
  if (!release.object_key || !release.object_version || !release.sha256 || !release.byte_size)
    throw new Error("No validated object to package.");
  const response = await scannerRequest(
    "package",
    await quarantineObject(release.object_key, release.object_version),
    release.byte_size,
    release.sha256,
    release.zip_format,
    Buffer.from(JSON.stringify(metadata)),
  );
  const size = Number(response.headers["content-length"]);
  if (
    response.statusCode !== 200 ||
    response.headers["content-type"] !== "application/zip" ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > 1100 * 1024 * 1024
  ) {
    response.destroy();
    throw new Error("The isolated packager could not prepare a valid ZIP.");
  }
  try {
    await storePackage(key, response);
  } catch (error) {
    response.destroy();
    throw error;
  }
  return size;
}

async function publish({ id, revision }: Job) {
  const release = await getRelease(id);
  if (
    !release ||
    release.revision !== revision ||
    release.state !== "approved" ||
    release.hidden_at ||
    release.deprecated_at
  )
    return;
  let key: string | null = null;
  let deliveredSize: number | null = null;
  const bundles: { format: BundleFormat; key: string; size: number }[] = [];
  if (release.category !== "modpack") {
    if (
      !release.object_key ||
      !release.object_version ||
      !release.sha256 ||
      !release.byte_size ||
      !release.version
    )
      throw new Error("No validated object to publish.");
    const prefix = "release/" + id + "/" + randomUUID() + "/";
    key = prefix + "mod.zip";
    if (release.zip_format === "mod") {
      await copyToDelivery(release.object_key, release.object_version, key);
      deliveredSize = Number(release.byte_size);
    } else deliveredSize = await packageDownload(release, key, { format: "mod" });

    const icon = release.package_icon_key
      ? (await getPackageIcon(release.package_icon_key)).toString("base64")
      : undefined;
    const options = thunderstoreOptions(
      release.data,
      release.version,
      Boolean(icon),
      release.validation?.rootConflicts ?? [],
    );
    const identity = {
      slug: release.slug,
      namespace: release.namespace,
      version: release.version,
      category: release.category,
    };
    const formats: BundleFormat[] = options.issues.length
      ? ["beastyard"]
      : ["beastyard", "thunderstore"];
    for (const format of formats) {
      const path = prefix + format + ".zip";
      const metadata = bundleMetadata(release.data, identity, format, options.pins);
      bundles.push({
        format,
        key: path,
        size: await packageDownload(release, path, { format, ...metadata, icon }),
      });
    }
  }
  await tx(async (conn) => {
    const r = await getRelease(id, conn, true);
    if (!r || r.revision !== revision || r.state !== "approved" || r.hidden_at || r.deprecated_at)
      return;
    if (r.category === "modpack") {
      const pack = await resolvePack(r.data.dependencies, conn);
      if (!pack.ok) {
        await conn.query(
          "UPDATE releases SET state='changes_requested',review_note=$2,validation=$3,updated_at=now(),revision=revision+1 WHERE id=$1",
          [
            id,
            pack.reason,
            {
              engine: "BEASTYARD modpack resolver",
              errors: [pack.reason],
              externalDependency: pack.external,
              scannedAt: new Date().toISOString(),
            },
          ],
        );
        await audit(conn, null, "changes_requested", "release", id, pack.reason);
        await notify(
          conn,
          r.created_by,
          "pack:" + id + ":" + revision,
          pack.reason,
          "/studio/releases/" + id,
        );
        return;
      }
    }
    for (const bundle of bundles) {
      await conn.query(
        "INSERT INTO release_bundles(release_id,format,object_key,byte_size) VALUES($1,$2,$3,$4)",
        [id, bundle.format, bundle.key, bundle.size],
      );
    }
    await conn.query(
      "UPDATE releases SET state='published',delivery_key=$2,delivered_byte_size=$3,published_at=now(),updated_at=now() WHERE id=$1",
      [id, key, deliveredSize],
    );
    await refreshCatalog(conn, r.package_id);
    const href = "/mods/" + r.namespace + "/" + r.slug;
    await conn.query(
      "INSERT INTO notifications(profile_id,event_key,title,href) SELECT DISTINCT profile_id,$3,$4,$5 FROM (SELECT profile_id FROM follows WHERE team_id=$1 UNION SELECT profile_id FROM favorites WHERE package_id=$2) recipients JOIN profiles p ON p.id=profile_id AND p.deleted_at IS NULL ON CONFLICT DO NOTHING",
      [
        r.team_id,
        r.package_id,
        "release:" + id,
        r.data.title + " " + r.version + " is available",
        href,
      ],
    );
    await audit(
      conn,
      null,
      "published",
      "release",
      id,
      "Validated release published after approval.",
    );
    await notify(conn, r.created_by, "published:" + id, "Release published", href);
  });
}

async function media({ id }: Job) {
  const item = await one<{
    object_key: string;
    object_version: string;
    expected_size: string;
    sha256: string;
    kind: string;
    owner_id: string;
    release_id: string | null;
    listing_status: string | null;
  }>(
    "SELECT * FROM uploads WHERE id=$1 AND kind IN ('image','avatar','icon') AND state='stored' AND listing_status IS DISTINCT FROM 'retired'",
    [id],
  );
  if (!item) return;
  const input = await quarantineObject(item.object_key, item.object_version);
  const response = await inspect(
    item.kind === "icon" ? "icon" : "image",
    input,
    item.expected_size,
    item.sha256,
  );
  if (response.status === 422) {
    const result = JSON.parse(response.body.toString("utf8")) as ScanResult;
    await pool.query("UPDATE uploads SET state='failed',error=$2 WHERE id=$1 AND state='stored'", [
      id,
      result.errors?.[0] || "Image validation failed.",
    ]);
    return;
  }
  const key = "media/" + id + (item.kind === "icon" ? ".png" : ".webp");
  await putMedia(key, response.body);
  await tx(async (conn) => {
    if (item.kind === "avatar")
      await conn.query("SELECT id FROM profiles WHERE id=$1 FOR UPDATE", [item.owner_id]);
    const draftIcon = item.kind === "icon" && item.listing_status === null && item.release_id;
    if (draftIcon) {
      const release = await getRelease(draftIcon, conn, true);
      if (!release || !canEdit(release.state)) return;
    }
    const updated = await conn.query(
      "UPDATE uploads SET state='processed',delivery_key=$2 WHERE id=$1 AND state='stored' AND listing_status IS DISTINCT FROM 'retired'",
      [id, key],
    );
    if (updated.rowCount && draftIcon) {
      await conn.query(
        "UPDATE releases SET package_icon_key=$2,package_icon_source='upload' WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM uploads newer WHERE newer.release_id=$1 AND newer.kind='icon' AND newer.state='processed' AND newer.created_at>(SELECT created_at FROM uploads WHERE id=$3))",
        [draftIcon, key, id],
      );
    }
    if (updated.rowCount && item.kind === "avatar") {
      await conn.query(
        "UPDATE profiles SET avatar_upload_id=$2 WHERE id=$1 AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM uploads newer WHERE newer.owner_id=$1 AND newer.kind='avatar' AND newer.state='processed' AND newer.created_at>(SELECT created_at FROM uploads WHERE id=$2))",
        [item.owner_id, id],
      );
    }
  });
}

async function markExhausted(name: string, { id, revision }: Job) {
  if (name === "inspectArchive") {
    const upload = await getArchiveUpload(id);
    if (upload)
      await setInspection(upload, {
        status: "failed",
        error: "The inspection service could not read this ZIP. Try uploading it again.",
      });
    return;
  }
  if (name === "media") {
    await pool.query(
      "UPDATE uploads SET state='failed',error='Image processing could not finish. Upload it again.' WHERE id=$1 AND state='stored'",
      [id],
    );
    return;
  }
  await tx(async (conn) => {
    const r = await getRelease(id, conn, true);
    if (!r || r.revision !== revision) return;
    const validJob = name === "validate" && ["validating", "submitted"].includes(r.state);
    if (!validJob && !(name === "publish" && r.state === "approved")) return;
    const reason = validJob
      ? "Validation service unavailable. Check service status and submit the saved draft again."
      : "Storage publication could not finish. Check service status and submit again for review.";
    const state = validJob ? "validation_failed" : "changes_requested";
    await conn.query(
      "UPDATE releases SET state=$2,review_note=$3,updated_at=now(),revision=revision+1 WHERE id=$1",
      [id, state, reason],
    );
    await audit(conn, null, "job_retries_exhausted", "release", id, reason, { task: name });
    await notify(
      conn,
      r.created_by,
      "job-exhausted:" + id + ":" + revision,
      reason,
      "/studio/releases/" + id,
    );
  });
}

const boss = new PgBoss({ connectionString: env("DATABASE_URL"), schema: "pgboss" });
boss.on("error", (error) => console.error("Queue error", error.message));
await boss.start();
const handlers = { validate, publish, media, inspectArchive };
const retryLimit = 8;
for (const [name, run] of Object.entries(handlers)) {
  const expireInSeconds = name === "publish" ? 650 : 300;
  await boss.createQueue(name, { retryLimit, retryDelay: 15, retryBackoff: true, expireInSeconds });
  if (name === "publish") await boss.updateQueue(name, { expireInSeconds });
  await boss.work<Job>(name, { batchSize: 1, pollingIntervalSeconds: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        await run(job.data);
      } catch (error) {
        console.error(
          name,
          job.data.id,
          error instanceof Error ? error.message : "Unexpected error",
        );
        if (job.retryCount >= retryLimit) await markExhausted(name, job.data);
        throw error;
      }
    }
  });
}
console.log("BEASTYARD worker ready.");

async function relay() {
  await tx(async (conn) => {
    const pending = await rows<{ id: string; kind: string; payload: Job }>(
      "SELECT id,kind,payload FROM outbox WHERE sent_at IS NULL ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 25",
      [],
      conn,
    );
    for (const row of pending) {
      if (!(row.kind in handlers)) throw new Error("Unknown worker task.");
      await boss.send(row.kind, row.payload, { id: row.id });
      await conn.query("UPDATE outbox SET sent_at=now() WHERE id=$1", [row.id]);
    }
  });
}
let stopping = false;
const stop = () => {
  stopping = true;
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
let lastCleanup = 0;
let lastHeartbeat = 0;
const workerId = randomUUID();
while (!stopping) {
  try {
    await relay();
    if (Date.now() - lastHeartbeat > 15_000) {
      await pool.query(
        "INSERT INTO worker_status(worker_id,last_seen,scanner_ok) VALUES($1,now(),$2) ON CONFLICT(worker_id) DO UPDATE SET last_seen=excluded.last_seen,scanner_ok=excluded.scanner_ok",
        [workerId, await scannerReady()],
      );
      lastHeartbeat = Date.now();
    }
    if (Date.now() - lastCleanup > 300_000) {
      await pool.query(
        "UPDATE uploads SET state='failed',error='Upload expired. Choose the file again.' WHERE state IN ('ready','streaming') AND expires_at<now()-interval '10 minutes'",
      );
      await discardUploadParts();
      await pool.query(
        "DELETE FROM rate_limits WHERE window_key < extract(epoch FROM now()-interval '2 days')*1000",
      );
      await pool.query("DELETE FROM pages_grants WHERE expires_at<=now()");
      await pool.query("DELETE FROM outbox WHERE sent_at<now()-interval '14 days'");
      await pool.query("DELETE FROM worker_status WHERE last_seen<now()-interval '1 day'");
      lastCleanup = Date.now();
    }
  } catch (error) {
    console.error("Outbox relay", error instanceof Error ? error.message : "Unexpected error");
  }
  await new Promise((resolve) => setTimeout(resolve, 750));
}
await boss.stop({ graceful: true, timeout: 30_000 });
await pool.query("DELETE FROM worker_status WHERE worker_id=$1", [workerId]);
await pool.end();

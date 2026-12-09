import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHash, timingSafeEqual } from "node:crypto";
import { Readable, Transform } from "node:stream";
import {
  assertActiveActor,
  canEdit,
  enqueue,
  getRelease,
  isCurrentRelease,
  ownedRelease,
} from "./releases";
import { env, type Profile } from "./auth";
import { one, pool, rows, tx, type Connection } from "./db";
import { invariant, Problem, required } from "./errors";
import { digest } from "./http";
import { imageLimit, uploadPartSize, zipLimit } from "./model";
import { downloadName, type BundleFormat, type ZipFormat } from "./package-formats";

const clients = new Map<string, S3Client>();
export function storage(endpoint = process.env.S3_ENDPOINT) {
  const key = endpoint || "";
  const current = clients.get(key);
  if (current) return current;
  const client = new S3Client({
    endpoint: endpoint || undefined,
    region: process.env.S3_REGION || "us-east-1",
    forcePathStyle: Boolean(endpoint),
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  clients.set(key, client);
  return client;
}
export const quarantine = () => env("QUARANTINE_BUCKET");
export const delivery = () => env("DELIVERY_BUCKET");
export const uploadClient = () =>
  storage(process.env.S3_UPLOAD_ENDPOINT || process.env.S3_ENDPOINT);
export const downloadClient = () =>
  storage(process.env.S3_DOWNLOAD_ENDPOINT || process.env.S3_ENDPOINT);

type UploadKind = "zip" | "image" | "avatar" | "icon";

async function checkUploadRelease(
  profile: Profile,
  releaseId: string,
  staged: boolean,
  conn: Connection,
) {
  const release = await ownedRelease(profile, releaseId, conn);
  invariant(
    staged
      ? await isCurrentRelease(release, conn)
      : canEdit(release.state) && !release.hidden_at && !release.deprecated_at,
    "This release is locked.",
  );
  return release;
}

export async function newUpload(
  profile: Profile,
  releaseId: string | null,
  kind: UploadKind,
  size: number,
  caption: string,
  zipFormat: Exclude<ZipFormat, "legacy"> = "mod",
  staged = false,
) {
  invariant(
    size > 0 && size <= (kind === "zip" ? zipLimit : imageLimit),
    "File is too large or empty.",
    413,
  );
  return tx(async (conn) => {
    await conn.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [profile.id]);
    await assertActiveActor(profile, conn);
    invariant((kind === "avatar") === (releaseId === null), "Choose a valid upload target.", 400);
    invariant(!staged || kind === "image" || kind === "icon", "Choose a valid listing asset.", 400);
    if (releaseId) {
      const release = await checkUploadRelease(profile, releaseId, staged, conn);
      invariant(
        (kind !== "zip" && kind !== "icon") || release.category !== "modpack",
        "Modpacks use an exported manifest.",
      );
    }
    const usage = await one<{ bytes: string; count: number }>(
      "SELECT coalesce(sum(expected_size),0) AS bytes,count(*)::int AS count FROM uploads WHERE owner_id=$1 AND created_at>= now()-interval '24 hours' AND object_key IS NOT NULL",
      [profile.id],
      conn,
    );
    invariant(
      Number(usage?.bytes ?? 0) + size <= 1024 * 1024 * 1024 && (usage?.count ?? 0) < 50,
      "The daily upload quota was reached.",
      429,
    );
    const pending = await one(
      "SELECT 1 FROM uploads WHERE kind=$2 AND ((release_id=$1 AND state IN ('ready','streaming')) OR ($1::uuid IS NULL AND owner_id=$3 AND state IN ('ready','streaming','stored'))) AND expires_at>now()",
      [releaseId, kind, profile.id],
      conn,
    );
    invariant(!pending, "An upload is already in progress.");
    if (kind === "image" || staged) {
      const count = await one<{ count: number }>(
        "SELECT count(*)::int AS count FROM uploads WHERE release_id=$1 AND kind=$2 AND listing_status IS NOT DISTINCT FROM $3 AND state IN ('stored','processed')",
        [releaseId, kind, staged ? "staged" : null],
        conn,
      );
      invariant(
        (count?.count ?? 0) < 8,
        staged
          ? "Discard a staged upload before adding another."
          : "A release can have up to eight gallery images.",
      );
    }
    const result = required(
      await one<{ id: string }>(
        "INSERT INTO uploads(owner_id,release_id,kind,expected_size,caption,object_key,zip_format,listing_status) VALUES($1,$2,$3,$4,$5,'incoming/' || gen_random_uuid(),$6,$7) RETURNING id",
        [
          profile.id,
          releaseId,
          kind,
          size,
          caption,
          kind === "zip" ? zipFormat : null,
          staged ? "staged" : null,
        ],
        conn,
      ),
    );
    return "/api/uploads/" + result.id + "?ticket=" + digest(result.id + ":" + profile.id);
  });
}

function checkTicket(profile: Profile, id: string, ticket: string | null) {
  const expected = digest(id + ":" + profile.id);
  invariant(
    ticket?.length === expected.length &&
      /^[a-f0-9]+$/.test(ticket) &&
      timingSafeEqual(Buffer.from(ticket), Buffer.from(expected)),
    "The upload link is invalid.",
    403,
  );
}

type PendingUpload = {
  release_id: string | null;
  kind: UploadKind;
  expected_size: string;
  object_key: string;
  zip_format: ZipFormat | null;
  listing_status: string | null;
};

async function pendingUpload(profile: Profile, id: string, conn: Connection) {
  await assertActiveActor(profile, conn);
  const upload = required(
    await one<PendingUpload>(
      "SELECT release_id,kind,expected_size,object_key,zip_format,listing_status FROM uploads WHERE id=$1 AND owner_id=$2 AND state='ready' AND expires_at>now() AND listing_status IS DISTINCT FROM 'retired'",
      [id, profile.id],
      conn,
    ),
    "This upload expired or was already used.",
  );
  if (upload.release_id)
    await checkUploadRelease(profile, upload.release_id, upload.listing_status === "staged", conn);
  return upload;
}

async function recordUpload(
  profile: Profile,
  id: string,
  upload: PendingUpload,
  file: { version: string; sha: string; bytes: number },
) {
  await tx(async (conn) => {
    await assertActiveActor(profile, conn);
    if (upload.release_id)
      await checkUploadRelease(
        profile,
        upload.release_id,
        upload.listing_status === "staged",
        conn,
      );
    const result = await conn.query(
      "UPDATE uploads SET state='stored',object_version=$2,sha256=$3 WHERE id=$1 AND state='streaming'",
      [id, file.version, file.sha],
    );
    invariant(result.rowCount === 1, "This upload is no longer active.");
    if (upload.kind === "zip") {
      await conn.query(
        "UPDATE releases SET object_key=$2,object_version=$3,sha256=$4,byte_size=$5,zip_format=$6,archive_inspection=$7,updated_at=now(),validation=NULL,manifest=NULL,package_icon_key=CASE WHEN package_icon_source='import' THEN NULL ELSE package_icon_key END,package_icon_source=CASE WHEN package_icon_source='import' THEN NULL ELSE package_icon_source END WHERE id=$1",
        [
          upload.release_id,
          upload.object_key,
          file.version,
          file.sha,
          file.bytes,
          upload.zip_format ?? "legacy",
          { status: "processing" },
        ],
      );
      await enqueue(conn, "inspectArchive", { id });
    } else {
      await enqueue(conn, "media", { id });
    }
  });
}

async function failUpload(id: string, error: unknown): Promise<never> {
  await pool.query("UPDATE uploads SET state='failed',error=$2 WHERE id=$1 AND state='streaming'", [
    id,
    error instanceof Problem ? error.message : "Storage did not finish receiving this file.",
  ]);
  if (!(error instanceof Problem))
    throw new Problem(503, "Storage did not finish receiving this file. Try again.");
  throw error;
}

function versioned(version: string | undefined) {
  invariant(
    version && version !== "null",
    "Quarantine storage must have object versioning enabled.",
    503,
  );
  return version as string;
}

export async function storeUpload(
  profile: Profile,
  id: string,
  ticket: string | null,
  request: Request,
) {
  checkTicket(profile, id, ticket);
  const input = required(request.body, "No file was attached.");
  const reserved = await tx(async (conn) => {
    const upload = await pendingUpload(profile, id, conn);
    const update = await conn.query(
      "UPDATE uploads SET state='streaming' WHERE id=$1 AND state='ready'",
      [id],
    );
    invariant(update.rowCount === 1, "This upload was already started.");
    return upload;
  });
  const expected = Number(reserved.expected_size);
  const hash = createHash("sha256");
  let bytes = 0;
  const body = Readable.fromWeb(input as import("node:stream/web").ReadableStream);
  const bounded = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      if (bytes > expected) return done(new Problem(413, "Upload exceeds its declared file size."));
      hash.update(chunk);
      done(null, chunk);
    },
    flush(done) {
      done(
        bytes === expected
          ? undefined
          : new Problem(400, "Upload was incomplete. Choose the file and try again."),
      );
    },
  });
  const upload = new Upload({
    client: uploadClient(),
    queueSize: 2,
    partSize: 8 * 1024 * 1024,
    params: {
      Bucket: quarantine(),
      Key: reserved.object_key,
      Body: bounded,
      ContentType: "application/octet-stream",
    },
  });
  body.on("error", (error) => bounded.destroy(error));
  body.pipe(bounded);
  const abort = () => {
    body.destroy();
    void upload.abort().catch(() => {});
  };
  request.signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 10 * 60 * 1000);
  try {
    const object = await upload.done();
    await recordUpload(profile, id, reserved, {
      version: versioned(object.VersionId),
      sha: hash.digest("hex"),
      bytes,
    });
  } catch (error) {
    body.destroy();
    await upload.abort().catch(() => {});
    await failUpload(id, error);
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abort);
  }
}

async function readExactly(input: ReadableStream<Uint8Array>, length: number) {
  const buffer = Buffer.alloc(length);
  const reader = input.getReader();
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // An oversized piece is read to the end and thrown away. Cutting it off mid-request
    // leaves Next.js writing into a closed stream.
    if (received + value.byteLength <= length) buffer.set(value, received);
    received += value.byteLength;
  }
  invariant(received <= length, "Upload exceeds its declared file size.", 413);
  invariant(received === length, "Upload was incomplete. Choose the file and try again.", 400);
  return buffer;
}

const partCount = (size: number) => Math.ceil(size / uploadPartSize);
const partLength = (size: number, part: number) =>
  Math.min(uploadPartSize, size - (part - 1) * uploadPartSize);

export async function storeUploadPart(
  profile: Profile,
  id: string,
  ticket: string | null,
  part: number,
  request: Request,
) {
  checkTicket(profile, id, ticket);
  const input = required(request.body, "No file was attached.");
  const target = await tx(async (conn) => {
    const upload = await pendingUpload(profile, id, conn);
    const size = Number(upload.expected_size);
    invariant(
      upload.kind === "zip" &&
        size > uploadPartSize &&
        Number.isInteger(part) &&
        part >= 1 &&
        part <= partCount(size),
      "That piece does not belong to this upload.",
      400,
    );
    // The deadline moves while pieces keep arriving, up to three hours in all.
    const row = required(
      await one<{ multipart_id: string | null }>(
        "UPDATE uploads SET expires_at=least(now()+interval '15 minutes',created_at+interval '3 hours') WHERE id=$1 AND state='ready' RETURNING multipart_id",
        [id],
        conn,
      ),
      "This upload expired or was already used.",
    );
    let multipart = row.multipart_id;
    if (!multipart) {
      const started = await uploadClient().send(
        new CreateMultipartUploadCommand({
          Bucket: quarantine(),
          Key: upload.object_key,
          ContentType: "application/octet-stream",
        }),
      );
      multipart = required(started.UploadId, "Storage could not start this upload.");
      await conn.query("UPDATE uploads SET multipart_id=$2 WHERE id=$1", [id, multipart]);
    }
    return { key: upload.object_key, multipart, length: partLength(size, part) };
  });
  const body = await readExactly(input, target.length);
  await uploadClient().send(
    new UploadPartCommand({
      Bucket: quarantine(),
      Key: target.key,
      UploadId: target.multipart,
      PartNumber: part,
      Body: body,
    }),
  );
}

export async function finishUpload(profile: Profile, id: string, ticket: string | null) {
  checkTicket(profile, id, ticket);
  const reserved = await tx(async (conn) => {
    const upload = await pendingUpload(profile, id, conn);
    const row = await one<{ multipart_id: string }>(
      "UPDATE uploads SET state='streaming' WHERE id=$1 AND state='ready' AND multipart_id IS NOT NULL RETURNING multipart_id",
      [id],
      conn,
    );
    return { ...upload, multipart: required(row, "This upload was already started.").multipart_id };
  });
  const expected = Number(reserved.expected_size);
  const target = { Bucket: quarantine(), Key: reserved.object_key, UploadId: reserved.multipart };
  try {
    const { Parts: parts = [] } = await uploadClient().send(new ListPartsCommand(target));
    invariant(
      parts.length === partCount(expected) &&
        parts.every(
          (item, index) =>
            item.PartNumber === index + 1 && item.Size === partLength(expected, index + 1),
        ),
      "Upload was incomplete. Choose the file and try again.",
      400,
    );
    const object = await uploadClient().send(
      new CompleteMultipartUploadCommand({
        ...target,
        MultipartUpload: {
          Parts: parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })),
        },
      }),
    );
    await pool.query("UPDATE uploads SET multipart_id=NULL WHERE id=$1", [id]);
    const version = versioned(object.VersionId);
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of await quarantineObject(reserved.object_key, version)) {
      bytes += chunk.length;
      hash.update(chunk);
    }
    invariant(bytes === expected, "Upload was incomplete. Choose the file and try again.", 400);
    await recordUpload(profile, id, reserved, { version, sha: hash.digest("hex"), bytes });
  } catch (error) {
    await failUpload(id, error);
  }
}

// Frees the pieces of uploads that were abandoned or failed partway.
export async function discardUploadParts() {
  const stale = await rows<{ id: string; object_key: string; multipart_id: string }>(
    "SELECT id,object_key,multipart_id FROM uploads WHERE multipart_id IS NOT NULL AND state NOT IN ('ready','streaming') LIMIT 20",
  );
  for (const item of stale) {
    try {
      await storage().send(
        new AbortMultipartUploadCommand({
          Bucket: quarantine(),
          Key: item.object_key,
          UploadId: item.multipart_id,
        }),
      );
    } catch (error) {
      if (!(error instanceof Error && error.name === "NoSuchUpload")) throw error;
    }
    await pool.query("UPDATE uploads SET multipart_id=NULL WHERE id=$1", [item.id]);
  }
}

export async function quarantineObject(key: string, version: string) {
  const output = await storage().send(
    new GetObjectCommand({ Bucket: quarantine(), Key: key, VersionId: version }),
  );
  if (!output.Body || output.VersionId !== version)
    throw new Error("Storage did not return the exact quarantined object.");
  return output.Body as Readable;
}

export async function copyToDelivery(key: string, version: string, target: string) {
  const source =
    quarantine() +
    "/" +
    key.split("/").map(encodeURIComponent).join("/") +
    "?versionId=" +
    encodeURIComponent(version);
  await storage().send(
    new CopyObjectCommand({
      Bucket: delivery(),
      Key: target,
      CopySource: source,
      ContentType: "application/zip",
      MetadataDirective: "REPLACE",
    }),
  );
}

export async function putMedia(key: string, body: Uint8Array) {
  const type = key.endsWith(".png") ? "image/png" : "image/webp";
  await storage().send(
    new PutObjectCommand({ Bucket: delivery(), Key: key, Body: body, ContentType: type }),
  );
}

export async function getPackageIcon(key: string) {
  const icon = await storage().send(new GetObjectCommand({ Bucket: delivery(), Key: key }));
  if (!icon.Body || !icon.ContentLength || icon.ContentLength > 400_000)
    throw new Error("Invalid package icon.");
  return Buffer.from(await icon.Body.transformToByteArray());
}

export async function storePackage(key: string, body: Readable) {
  const upload = new Upload({
    client: storage(),
    queueSize: 1,
    partSize: 8 * 1024 * 1024,
    params: { Bucket: delivery(), Key: key, Body: body, ContentType: "application/zip" },
  });
  await upload.done();
}

export async function signedDownload(id: string, visitor: string, format?: BundleFormat) {
  return tx(async (conn) => {
    const r = required(await getRelease(id, conn, true));
    invariant(
      r.state === "published" && !r.hidden_at && r.delivery_key,
      "This download is unavailable.",
      404,
    );
    const key = format
      ? required(
          await one<{ object_key: string }>(
            "SELECT object_key FROM release_bundles WHERE release_id=$1 AND format=$2",
            [id, format],
            conn,
          ),
          "This download format is unavailable.",
        ).object_key
      : r.delivery_key;
    const url = await getSignedUrl(
      downloadClient(),
      new GetObjectCommand({
        Bucket: delivery(),
        Key: key,
        ResponseContentDisposition:
          'attachment; filename="' + downloadName(r, r.data.title, format) + '"',
        ResponseContentType: "application/zip",
        ResponseCacheControl: "private, no-store",
      }),
      { expiresIn: 45 },
    );
    if (visitor)
      await conn.query(
        "INSERT INTO download_events(release_id,day,visitor) VALUES($1,(now() AT TIME ZONE 'UTC')::date,$2) ON CONFLICT DO NOTHING",
        [id, visitor],
      );
    return url;
  });
}

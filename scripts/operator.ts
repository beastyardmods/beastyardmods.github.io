import {
  CreateBucketCommand,
  HeadBucketCommand,
  GetBucketVersioningCommand,
  PutBucketVersioningCommand,
} from "@aws-sdk/client-s3";
import { z } from "zod";
import { mailTransport } from "../lib/auth";
import { pool, one, tx } from "../lib/db";
import { audit } from "../lib/releases";
import { delivery, quarantine, storage } from "../lib/storage";

try {
  const [command, arg, extra] = process.argv.slice(2);
  if (command === "grant-admin") {
    const handle = z.string().min(3).max(40).parse(arg);
    await tx(async (conn) => {
      const profile = await one<{ id: string }>(
        "UPDATE profiles SET role='admin' WHERE handle=$1 AND deleted_at IS NULL AND user_id IN (SELECT id FROM \"user\" WHERE email_verified) RETURNING id",
        [handle],
        conn,
      );
      if (!profile) throw new Error("No verified profile with that handle.");
      await audit(
        conn,
        null,
        "profile_admin",
        "profile",
        profile.id,
        "Operator command granted administrator role.",
      );
    });
    console.log("Administrator role granted.");
  } else if (command === "target" && arg && ["add", "remove"].includes(arg)) {
    const target = z.string().trim().min(1).max(32).parse(extra);
    if (arg === "add")
      await pool.query(
        "INSERT INTO supported_targets(game_version) VALUES($1) ON CONFLICT DO NOTHING",
        [target],
      );
    else await pool.query("DELETE FROM supported_targets WHERE game_version=$1", [target]);
    console.log("Supported targets updated.");
  } else if (command === "health") {
    const status = await one(
      "SELECT coalesce(bool_or(last_seen>now()-interval '60 seconds' AND scanner_ok),false) AS scanner_ready,(SELECT count(*)::int FROM outbox WHERE sent_at IS NULL) AS pending_dispatch,(SELECT count(*)::int FROM releases WHERE state IN ('submitted','validating','approved') AND updated_at<now()-interval '30 minutes') AS stalled_releases FROM worker_status",
    );
    console.log(JSON.stringify(status));
    if (!status?.scanner_ready || status.stalled_releases) process.exitCode = 1;
  } else if (command === "check-mail") {
    const mailer = mailTransport();
    try {
      await mailer.verify();
      console.log("SMTP connection and credentials verified.");
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? String(error.code)
          : "unknown error";
      throw new Error(
        `SMTP verification failed (${code}). Check the provider's hostname, port and credentials.`,
      );
    } finally {
      mailer.close();
    }
  } else if (command === "init-local-storage") {
    if (process.env.BEASTYARD_PRODUCTION === "1" || !process.env.S3_ENDPOINT)
      throw new Error("This command is only for local S3-compatible storage.");
    const client = storage();
    for (const bucket of [quarantine(), delivery()]) {
      try {
        await client.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch (error) {
        if (
          !error ||
          typeof error !== "object" ||
          !("$metadata" in error) ||
          (error.$metadata as { httpStatusCode?: number }).httpStatusCode !== 404
        )
          throw error;
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    }
    await client.send(
      new PutBucketVersioningCommand({
        Bucket: quarantine(),
        VersioningConfiguration: { Status: "Enabled" },
      }),
    );
    const configured = await client.send(new GetBucketVersioningCommand({ Bucket: quarantine() }));
    if (configured.Status !== "Enabled")
      throw new Error("Quarantine bucket versioning did not enable.");
    console.log("Local S3 buckets are ready.");
  } else {
    throw new Error(
      "Commands: grant-admin HANDLE, target add|remove BUILD, health, check-mail, init-local-storage",
    );
  }
} finally {
  await pool.end();
}

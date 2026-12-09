import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { one } from "@/lib/db";

export async function GET() {
  try {
    // Checked against the files in db/, so adding a migration needs no change here.
    const files = await readdir(join(process.cwd(), "db"));
    const migrations = files.filter((name) => name.endsWith(".sql"));
    const applied = await one<{ count: number }>(
      "SELECT count(*)::int AS count FROM schema_migrations WHERE name=ANY($1::text[])",
      [migrations],
    );
    if (applied?.count === migrations.length) return Response.json({ status: "ok" });
    return Response.json({ status: "migrations pending" }, { status: 503 });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}

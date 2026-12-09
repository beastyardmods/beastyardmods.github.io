import { readdir, readFile } from "node:fs/promises";
import { pool, tx } from "../lib/db";

try {
  await tx(async (conn) => {
    await conn.query("SELECT pg_advisory_xact_lock(83016)");
    await conn.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const folder = new URL("../db/", import.meta.url);
    for (const name of (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort()) {
      if ((await conn.query("SELECT 1 FROM schema_migrations WHERE name=$1", [name])).rowCount)
        continue;
      await conn.query(await readFile(new URL(name, folder), "utf8"));
      await conn.query("INSERT INTO schema_migrations(name) VALUES($1)", [name]);
      console.log(`Applied ${name}`);
    }
  });
} finally {
  await pool.end();
}

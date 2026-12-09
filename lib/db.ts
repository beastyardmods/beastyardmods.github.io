import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

const cached = globalThis as typeof globalThis & { beastyardPool?: Pool };
export const pool =
  cached.beastyardPool ??
  new Pool({ connectionString: process.env.DATABASE_URL, max: 12, options: "-c timezone=UTC" });
if (process.env.NODE_ENV !== "production") cached.beastyardPool = pool;

export const db = drizzle(pool);
export type Connection = Pool | PoolClient;
type Parameters = readonly unknown[];

export async function rows<T extends QueryResultRow = QueryResultRow>(
  statement: string,
  params: Parameters = [],
  connection: Connection = pool,
) {
  return (await connection.query<T>(statement, [...params])).rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  statement: string,
  params: Parameters = [],
  connection: Connection = pool,
) {
  return (await rows<T>(statement, params, connection))[0];
}

export async function tx<T>(work: (conn: PoolClient) => Promise<T>) {
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    const result = await work(conn);
    await conn.query("COMMIT");
    return result;
  } catch (e) {
    await conn.query("ROLLBACK");
    throw e;
  } finally {
    conn.release();
  }
}

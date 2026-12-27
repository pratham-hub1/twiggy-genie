import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import pg from "pg";
import { databaseUrl } from "../hosting.js";
import { readdirSync, readFileSync } from "node:fs";
if (!process.env.DATABASE_URL) throw Error("Missing DATABASE_URL");
export const pool = new pg.Pool({
  connectionString: databaseUrl(process.env.DATABASE_URL, process.env.VERCEL === "1"),
  ...(process.env.VERCEL === "1" && {
    max: 2,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 10000,
  }),
});
pool.on("error", () => console.error("Idle PostgreSQL connection lost"));
export const db = drizzle(pool);
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function migrate() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(818763)`);
    await tx.execute(
      sql`create table if not exists migrations(name text primary key)`,
    );
    for (const name of readdirSync("drizzle")
      .filter((n) => n.endsWith(".sql"))
      .sort()) {
      if (
        (await tx.execute(sql`select 1 from migrations where name=${name}`))
          .rowCount
      )
        continue;
      await tx.execute(sql.raw(readFileSync("drizzle/" + name, "utf8")));
      await tx.execute(sql`insert into migrations values (${name})`);
    }
  });
}
export async function clock(tx: Tx) {
  const { rows } = await tx.execute(
    sql`select floor(extract(epoch from clock_timestamp())*1000)::bigint as ms`,
  );
  return Number(rows[0].ms);
}

import "dotenv/config";
const url = process.env.TEST_DATABASE_URL!;
if (
  !url ||
  !new URL(url).pathname.endsWith("_test") ||
  new URL(url).pathname === new URL(process.env.DATABASE_URL!).pathname
)
  throw Error("Dedicated _test database required");
process.env.DATABASE_URL = url;
process.env.APP_ORIGIN = "http://127.0.0.1:3000";
const { migrate, pool } = await import("../server/db/client.js");
const { afterAll } = await import("vitest");
await migrate();
afterAll(async () => {
  await pool.end();
});

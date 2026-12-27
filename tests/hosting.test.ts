import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { pool } from "../server/db/client.js";

const env = {
  APP_ORIGIN: "https://food.example.org",
  GENIE_PROVIDER: "openai-compatible",
  GENIE_ENDPOINT: "https://integrate.api.nvidia.com/v1/chat/completions",
  GENIE_MODEL: "nvidia/nemotron-3.5-super-vl-120b-a12b",
  GENIE_API_KEY: "test",
};

test("hosted MCP uses the configured HTTPS origin only", async () => {
  const { hostedConfig } = await import("../server/hosting.js");
  expect(hostedConfig(env)).toEqual({
    APP_ORIGIN: env.APP_ORIGIN,
    MCP_INTERNAL_URL: env.APP_ORIGIN + "/mcp",
  });
  for (const APP_ORIGIN of [
    "",
    "http://food.example.org",
    "https://a@b.test",
    "https://a.test/path",
  ])
    expect(() => hostedConfig({ ...env, APP_ORIGIN })).toThrow();
  for (const key of [
    "GENIE_PROVIDER",
    "GENIE_ENDPOINT",
    "GENIE_MODEL",
    "GENIE_API_KEY",
  ])
    expect(() => hostedConfig({ ...env, [key]: "" })).toThrow();
  expect(() =>
    hostedConfig({ ...env, MCP_INTERNAL_URL: "https://other.test/mcp" }),
  ).toThrow();
});

test("hosted cleanup and simulator run against disposable tables only", async () => {
  const source = readFileSync("deployment/cron.sql", "utf8");
  const jobs = [...source.matchAll(/\$job\$([\s\S]*?)\$job\$/g)].map(
    (m) => m[1],
  );
  expect(jobs).toHaveLength(4);
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const name of [
      "orders",
      "cart_operations",
      "receipts",
      "conversations",
    ])
      await client.query(
        "create temporary table " +
          name +
          " as table " +
          name +
          " with no data",
      );
    await client.query(`
      create temp table job(jobid int, jobname text);
      create temp table job_run_details(jobid int, end_time timestamptz);
      insert into pg_temp.job values (1,'twiggy-simulator'),(2,'another-job');
      insert into pg_temp.job_run_details values
        (1,now()-interval '8 hours'),(1,now()),(2,now()-interval '8 hours');
      insert into pg_temp.orders (id,snapshot,schedule,status)
      select id,jsonb_build_object('placed_at',now()-age),array[0,10000,30000,55000,85000],status
      from (values ('a',interval '20 seconds','PLACED'),('b',interval '95 seconds','PLACED'),
        ('c',interval '95 seconds','CANCELLED'),('d',interval '5 seconds','PREPARING')) v(id,age,status);
      insert into pg_temp.cart_operations(command,registered,status) values ('{}',1,'pending');
      insert into pg_temp.receipts(command,expires) values ('{"expected_selection":{}}',now()-interval '1 minute'), ('{}',now()+interval '1 day');
      insert into pg_temp.conversations(state) values ('{"revisionOffer":{"question":{"expires":1}},"kept":true}');
    `);
    for (const job of jobs) {
      const result = await client.query(
        job.replaceAll("public.", "pg_temp.").replaceAll("cron.", "pg_temp."),
      );
      expect(result).toBeDefined();
    }
    const rows = (
      await client.query("select * from pg_temp.orders order by id")
    ).rows;
    expect(
      (
        await client.query(
          "select jobid from pg_temp.job_run_details order by jobid",
        )
      ).rows,
    ).toEqual([{ jobid: 1 }, { jobid: 2 }]);
    expect(rows.map((r) => r.status)).toEqual([
      "ACCEPTED",
      "DELIVERED",
      "CANCELLED",
      "PREPARING",
    ]);
    expect(
      Date.parse(rows[0].updated) - Date.parse(rows[0].snapshot.placed_at),
    ).toBe(10000);
    expect(
      (await client.query("select command,status from pg_temp.cart_operations"))
        .rows,
    ).toEqual([{ command: null, status: "fenced" }]);
    expect(
      (await client.query("select * from pg_temp.receipts")).rowCount,
    ).toBe(1);
    expect(
      (await client.query("select state from pg_temp.conversations")).rows[0]
        .state,
    ).toEqual({ kept: true });
  } finally {
    await client.query("rollback");
    client.release();
  }
});

test("hosted Supabase pooler trusts its CA with full hostname verification", async () => {
  const { databaseUrl } = await import("../server/hosting.js");
  const { default: pg } = await import("pg");
  const uri = "postgresql://postgres.test:p%40ss@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=verify-full";
  expect(databaseUrl(uri, false)).toBe(uri);
  const connectionString = databaseUrl(uri, true);
  const client = new pg.Client({ connectionString });
  expect(client.ssl).toMatchObject({ ca: expect.stringContaining("BEGIN CERTIFICATE") });
  expect(client.ssl).not.toMatchObject({ rejectUnauthorized: false });
  expect(new URL(connectionString).searchParams.get("sslmode")).toBe("verify-full");
  expect(new URL(connectionString).password).toBe("p%40ss");
});

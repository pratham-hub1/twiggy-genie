import { randomBytes, createHash } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import { accounts, credentials } from "../db/schema.js";
import { Problem, type Profile } from "../values.js";
export type Principal = { owner: string; kind: "bearer" | "web" };
export type WebPrincipal = { owner: string; kind: "web" };
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function issue(
  owner: string,
  kind: Principal["kind"],
  tx: Tx | typeof db = db,
) {
  const token = randomBytes(32).toString("base64url");
  await tx.insert(credentials).values({
    owner,
    kind,
    digest: digest(token),
    expires: sql`clock_timestamp()+interval '1 day'`,
  });
  return token;
}
export async function revoke(token: string) {
  await db.delete(credentials).where(eq(credentials.digest, digest(token)));
}
async function authenticate<K extends Principal["kind"]>(
  token: string | undefined,
  kind: K,
) {
  if (!token || token.length !== 43) return;
  const [row] = await db
    .select({ owner: credentials.owner })
    .from(credentials)
    .where(
      and(
        eq(credentials.digest, digest(token)),
        eq(credentials.kind, kind),
        gt(credentials.expires, sql`clock_timestamp()`),
      ),
    );
  if (row) return { ...row, kind };
}
export const authenticateBearer = (token?: string) =>
  authenticate(token, "bearer");
export const authenticateWebSession = (token?: string) =>
  authenticate(token, "web");
export async function lockProfile(tx: Tx, owner: string) {
  const [row] = await tx
    .select({ profile: accounts.profile })
    .from(accounts)
    .where(eq(accounts.owner, owner))
    .for("update");
  if (!row) throw new Problem("UNAUTHORIZED", undefined, 401);
  return row.profile;
}
// Internal only. Writers compare under the same lock used by edit().
export async function destinationRevision(
  owner: string,
  tx: Tx | typeof db = db,
) {
  const [row] = await tx
    .select({ revision: accounts.destinationRevision })
    .from(accounts)
    .where(eq(accounts.owner, owner));
  if (!row) throw new Problem("UNAUTHORIZED", undefined, 401);
  return String(row.revision);
}
export async function edit(owner: string, patch: Partial<Profile>) {
  return db.transaction(async (tx) => {
    const old = await lockProfile(tx, owner);
    const next = { ...old, ...patch };
    if (
      !patch.coordinates &&
      (old.address !== next.address || old.city !== next.city)
    )
      next.coordinates = null;
    await tx
      .update(accounts)
      .set({ profile: next })
      .where(eq(accounts.owner, owner));
    return next;
  });
}

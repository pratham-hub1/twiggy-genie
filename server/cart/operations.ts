import { sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { db, clock, type Tx } from "../db/client.js";
import { lockProfile, destinationRevision } from "../identity/service.js";
import { fail } from "../values.js";
import type { Cart } from "./policy.js";
import type { ExpectedSelection, SelectionBinding } from "./selection.js";

type Command = {
  dish_id?: string;
  operation_id?: string;
  expected_selection?: ExpectedSelection;
  change?: { kind: string; dish_id?: string };
};
type Method = "add_to_cart" | "update_cart";
type Version = { id: string; revision: number };
export type EditResult = {
  before: Version | null;
  after: Version | null;
  changed: boolean;
  effect: string;
  quantity?: number;
  dish_id?: string;
  total: number | null;
  at: number;
};
type Row = {
  status: "pending" | "committed" | "fenced";
  command: unknown;
  binding: SelectionBinding | null;
  registered: string;
  decided: string | null;
  result: EditResult | null;
};
const day = 86400000;
export function hasProof(age: number) {
  return age >= 0 && age < day;
}
async function locked(tx: Tx, owner: string, id: string) {
  return (
    await tx.execute<Row>(
      sql`select * from cart_operations where owner=${owner} and id=${id} for update`,
    )
  ).rows[0];
}
function json(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}
export async function registerOperation(
  tx: Tx,
  owner: string,
  method: Method,
  cmd: Command,
  binding?: SelectionBinding,
) {
  await lockProfile(tx, owner);
  const id = cmd.operation_id;
  if (!id) fail("INVALID_ARGUMENT");
  const selecting =
    method === "add_to_cart" ||
    ["swap_item", "switch_restaurant"].includes(cmd.change?.kind ?? "");
  if (selecting) {
    const target = method === "add_to_cart" ? cmd.dish_id : cmd.change?.dish_id;
    const shown = cmd.expected_selection;
    if (
      !binding ||
      !binding.destinationRevision ||
      !binding.prompt ||
      binding.offer !== shown?.offer_id ||
      !target ||
      binding.spice === undefined ||
      (shown
        ? shown.dish_id !== target
        : binding.dish_id !== target ||
          !binding.name ||
          !binding.restaurant ||
          !binding.restaurant_id)
    )
      fail("INVALID_ARGUMENT");
    if (binding.destinationRevision !== (await destinationRevision(owner, tx)))
      fail("QUOTE_CHANGED");
  }
  const inserted =
    await tx.execute(sql`insert into cart_operations(owner,id,status,command,binding)
 values(${owner},${id},'pending',${JSON.stringify({ method, cmd })},${binding ? JSON.stringify(binding) : null})
 on conflict do nothing returning id`);
  if (!inserted.rowCount) fail("REQUEST_ID_CONFLICT");
}

// Caller already holds the account lock. The operation lock stays held through the cart write.
export async function acquireOperation(
  tx: Tx,
  owner: string,
  method: Method,
  cmd: Command,
) {
  if (!cmd.operation_id) return;
  const row = await locked(tx, owner, cmd.operation_id);
  if (
    !row ||
    row.status !== "pending" ||
    !isDeepStrictEqual(row.command, json({ method, cmd })) ||
    !hasProof((await clock(tx)) - Number(row.registered))
  )
    fail("REQUEST_ID_CONFLICT");
  if (
    row.binding &&
    row.binding.destinationRevision !== (await destinationRevision(owner, tx))
  )
    fail("QUOTE_CHANGED");
  return row.binding ?? undefined;
}
export async function settleOperation(
  tx: Tx,
  owner: string,
  id: string | undefined,
  before: Version | null,
  cart: Cart | null,
  effect: string,
  at: number,
  line?: { dish_id: string; quantity: number },
) {
  if (!id) return;
  const after = cart ? { id: cart.cart_id, revision: cart.revision } : null;
  const result: EditResult = {
    before,
    after,
    changed: !isDeepStrictEqual(before, after),
    effect,
    at,
    dish_id: line?.dish_id,
    quantity: line?.quantity,
    total: cart?.total ?? null,
  };
  const updated =
    await tx.execute(sql`update cart_operations set status='committed',result=${JSON.stringify(result)},decided=${at}
 where owner=${owner} and id=${id} and status='pending' and registered>${at - day} returning id`);
  if (!updated.rowCount) fail("REQUEST_ID_CONFLICT");
}

export async function resolveOrFence(tx: Tx, owner: string, id: string) {
  await lockProfile(tx, owner);
  const row = await locked(tx, owner, id);
  if (!row) return { status: "unresolved" } as const;
  const now = await clock(tx);
  if (
    row.status === "committed" &&
    row.result &&
    hasProof(now - Number(row.decided))
  )
    return { status: "committed", result: row.result } as const;
  if (row.status === "pending")
    await tx.execute(
      sql`update cart_operations set status='fenced',decided=${now},command=null,binding=null where owner=${owner} and id=${id}`,
    );
  return { status: "closed" } as const;
}

// Public keyed adds keep their original 24-hour behavior. Genie adds store only
// an operation pointer there, never a second copy of the command or receipt.
export async function cleanupOperations() {
  await db.transaction(async (tx) => {
    const now = await clock(tx);
    await tx.execute(sql`update cart_operations set command=null,binding=null,result=null,
     status=case when status='pending' then 'fenced' else status end,decided=coalesce(decided,${now})
     where command is not null and coalesce(decided,registered)<=${now - day}`);
    await tx.execute(sql`delete from receipts r where r.expires<=clock_timestamp()
      and (r.command ? 'expected_selection' or
        (r.command ? 'operation_id' and exists (
          select 1 from cart_operations o where o.owner=r.owner
          and r.command=jsonb_build_object('operation_id',o.id)
        )))`);
  });
}

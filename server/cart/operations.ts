import { sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { db, clock, type Tx } from "../db/client.js";
import { lockProfile, destinationRevision } from "../identity/service.js";
import { fail } from "../values.js";
import { active } from "./draft.js";
import { evaluateCart, loadKitchen, type Cart } from "./policy.js";
import {
  checkSelection,
  revisedLimits,
  revisionCommand,
  type RevisionBinding,
  type ExpectedSelection,
  type SelectionBinding,
} from "./selection.js";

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

// Normalize key order with the same JSONB representation at claim and
// registration. The event ledger keeps no second copy of the proposal.
export function revisionDigest(evidence: RevisionBinding, context: unknown) {
  return sql`sha256(convert_to(${JSON.stringify([evidence, context])}::jsonb::text,'UTF8'))`;
}

async function revisionEvents(
  tx: Tx,
  owner: string,
  id: string,
  evidence: RevisionBinding,
  stage: "register" | "execute",
) {
  const { switch: second, ...first } = evidence;

  // A new prompt, hold or changed request invalidates the old answer.
  const [current] = (
    await tx.execute<{ state: Record<string, unknown> }>(
      sql`select state from conversations where owner=${owner} for update`,
    )
  ).rows;
  if (!current || current.state.pending || current.state.unresolved)
    fail("STALE_OFFER");
  // Both answers are spent by the same transaction. Fencing an operation
  // later cannot restore either answer. A second registration must lose.
  const approvals: RevisionBinding[] = second ? [first, evidence] : [first];
  for (const answer of approvals) {
    const ref = answer.switch ?? answer;
    const prior = !!second && answer === first;
    const match = sql`owner=${owner} and event_id=${ref.event_id} and consumed_prompt=${ref.prompt_id}
      and reply_kind=${answer.switch ? "revision_switch" : "revision"}
      and revision_digest=${revisionDigest(answer, current.state)}`;
    const bound =
      stage === "execute"
        ? await tx.execute(sql`select 1 from genie_events where ${match}
        and phase=${prior ? "done" : "editing"} and operations=array[${id}::uuid] for update`)
        : await tx.execute(sql`update genie_events set
      operations=array_append(operations,${id}::uuid),phase=${prior ? "done" : "editing"}
      where ${match}
      and phase=${prior ? "done" : "claimed"} and cardinality(operations)=0`);
    if (!bound.rowCount) fail("REQUEST_ID_CONFLICT");
  }
}

async function bindRevision(
  tx: Tx,
  owner: string,
  id: string,
  profile: Awaited<ReturnType<typeof lockProfile>>,
  binding: SelectionBinding,
) {
  const evidence = binding.revision!;
  const { cart, quote: q } = evidence.terms;
  const draft = await active(tx, owner);
  if (!draft || draft.id !== cart.cart_id || draft.revision !== cart.revision)
    fail("STALE_CART");
  const limits = revisedLimits(draft.limits, binding);
  await revisionEvents(tx, owner, id, evidence, "register");
  // Check a private projection. Commerce repeats eligibility under write locks.
  const kitchen = await loadKitchen(tx, draft, q.dish_id);
  if (
    !draft.lines.length ||
    kitchen.dish(draft.lines[0].dish_id).restaurant_id !== cart.restaurant_id
  )
    fail("QUOTE_CHANGED");
  const lines = evidence.switch ? [] : structuredClone(draft.lines);
  const line = lines.find((l) => l.dish_id === q.dish_id);
  if (line) line.quantity += q.quantity;
  else lines.push({ dish_id: q.dish_id, quantity: q.quantity, line_id: id });
  const at = await clock(tx);
  const projected = evaluateCart(
    { ...draft, lines, limits },
    profile,
    kitchen,
    at,
  ).requireEligible();
  checkSelection(q, binding, kitchen, projected, at, q.dish_id, q.quantity);
}

export async function registerOperation(
  tx: Tx,
  owner: string,
  method: Method,
  cmd: Command,
  binding?: SelectionBinding,
) {
  if (binding?.revision) {
    binding = structuredClone(binding);
    cmd = structuredClone(cmd);
  }
  const profile = await lockProfile(tx, owner);
  const id = cmd.operation_id;
  if (!id) fail("INVALID_ARGUMENT");
  if (
    binding?.revision &&
    !isDeepStrictEqual({ method, cmd }, revisionCommand(binding, id))
  )
    fail("INVALID_ARGUMENT");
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
  if (binding?.revision) await bindRevision(tx, owner, id, profile, binding);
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
  if (row.binding?.revision) {
    if (
      !isDeepStrictEqual(
        row.command,
        revisionCommand(row.binding, cmd.operation_id),
      )
    )
      fail("REQUEST_ID_CONFLICT");
    await revisionEvents(
      tx,
      owner,
      cmd.operation_id,
      row.binding.revision,
      "execute",
    );
  }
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
  ) {
    // Read approved bounds from the same locked record as the result.
    // No second stored copy, and no offer or consent identifiers on the wire.
    const revision = row.binding?.revision;
    return {
      status: "committed",
      result: row.result,
      ...(revision && {
        revision: {
          request: revision.request,
          changes: revision.terms.changes,
        },
      }),
    } as const;
  }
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
  // A pending switch still holds both disclosures. Purge it separately
  // so cleanup never holds conversation and operation locks together.
  await db.execute(sql`update conversations set state=state-'revisionOffer'
    where state ? 'revisionOffer'
    and jsonb_typeof(state#>'{revisionOffer,question,expires}')='number'
    and state#>'{revisionOffer,question,expires}' <= to_jsonb(floor(extract(epoch from statement_timestamp())*1000)::bigint)`);
}

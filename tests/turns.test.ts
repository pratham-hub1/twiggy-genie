import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  expect,
  test,
  vi,
} from "vitest";
import request from "supertest";
import { once } from "node:events";
import { fork } from "node:child_process";
import { app } from "../server/app.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { scripted, stream } from "./provider.js";
import { base } from "./helpers.js";
import { edit } from "../server/identity/service.js";
import { cleanupOperations } from "../server/cart/operations.js";
import * as turns from "../server/genie/turns.js";

const origin = "http://127.0.0.1:3000";
const server = app.listen(0, "127.0.0.1");
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  process.env.MCP_INTERNAL_URL =
    "http://127.0.0.1:" +
    (server.address() as import("node:net").AddressInfo).port +
    "/mcp";
  process.env.GENIE_PROVIDER = "offline";
});
beforeEach(async () => {
  await seed();
});
afterEach(async () => {
  await seed();
});
afterAll(() => {
  server.close();
});

async function customer(revisions = false) {
  const email = crypto.randomUUID() + "@example.org";
  const signup = await request(app)
    .post("/api/auth/signup")
    .send({
      ...base,
      email,
      password: "secret-pass-123",
      address: "Lake View",
    })
    .expect(201);
  const cookie = signup.get("Set-Cookie")![0].split(";")[0];
  const { owner } = (
    await pool.query("select owner from accounts where email=$1", [email])
  ).rows[0];
  let handler = app;
  const post = (path: string) => {
    const req = request(handler)
      .post(path)
      .set("Cookie", cookie)
      .set("Origin", origin);
    return revisions
      ? req.set("X-Genie-Version", "2").set("X-Genie-Revisions", "1")
      : req;
  };
  const turn = async (
    text: string,
    prompt_id?: string,
    event_id = crypto.randomUUID(),
  ) => {
    const res = await post("/api/chat")
      .send({ text, prompt_id, event_id })
      .expect(200);
    const events = res.text
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    expect(events.at(-1)?.type).toBe("done");
    return {
      ...events.at(-1),
      trace: events.filter((e) => e.type === "tool").map((e) => e.name),
    };
  };
  const ack = (reply: any) =>
    post("/api/chat/offers/display").send({
      offer_id: reply.offer_id,
      prompt_id: reply.prompt.id,
    });
  const orders = async () =>
    (
      await pool.query("select id,confirmation from orders where owner=$1", [
        owner,
      ])
    ).rows;
  const restart = async (check: () => Promise<void>) => {
    vi.resetModules();
    handler = (await import("../server/app.js")).app;
    const fresh = await import("../server/db/client.js");
    try {
      await check();
    } finally {
      handler = app;
      await fresh.pool.end();
    }
  };
  return { owner, post, turn, ack, orders, restart, cookie };
}

test("selection is not approval", async () => {
  const { turn, ack, orders } = await customer();
  const first = await turn("Kadai Paneer under 300");
  expect(first.cart).toBeNull();
  expect(first.prompt.kind).toBe("choice");
  expect(first.options.length).toBeGreaterThan(1);
  await ack(first).expect(200);
  const yes = await turn("yes", first.prompt.id);
  expect(yes.cart).toBeNull();
  expect(yes.preview).toBeUndefined();
  const choice = await turn("choose 1", first.prompt.id);
  expect(choice.outcome).toBe("preview");
  expect(choice.cart.items[0].dish_id).toBe(first.options[0].dish_id);
  expect(await orders()).toHaveLength(0);
  expect(choice.prompt.id).not.toBe(first.prompt.id);
  const result = await turn("yes", choice.prompt.id);
  expect(await orders()).toEqual([
    { id: result.order.order_id, confirmation: choice.preview.confirmation_id },
  ]);
});

test("restart after committed write returns only the winning order", async () => {
  const { turn, restart, orders } = await customer();
  const first = await turn("order D0001");
  const event = crypto.randomUUID();
  // Lose the entire chat response at the client. The restarted handler has no in-memory history.
  await turn("yes", first.prompt.id, event);
  const stored = await orders();
  expect(stored).toHaveLength(1);
  expect(stored[0].confirmation).toBe(first.preview.confirmation_id);
  await restart(async () => {
    const replay = await turn("yes", first.prompt.id, event);
    expect(replay.trace).not.toContain("place_order");
    expect(replay.order?.order_id).toBe(stored[0].id);
    expect(await orders()).toEqual(stored);
  });
});

test("a rotated event ID cannot be reused with a different command", async () => {
  const { owner, turn } = await customer();
  const id = crypto.randomUUID();
  await turn("show me D0618", undefined, id);
  await pool.query(
    "update conversations set state=jsonb_set(state,'{events}',$2::jsonb) where owner=$1",
    [
      owner,
      JSON.stringify(Array.from({ length: 100 }, () => crypto.randomUUID())),
    ],
  );
  const replay = await turn("order D0001", undefined, id);
  expect(replay.trace).not.toContain("add_to_cart");
  expect(replay.cart).toBeNull();
});

test("replay shows the earlier edit separately from the external cart", async () => {
  const { turn, orders, restart, post, owner } = await customer();
  await turn("order D0001");
  const id = crypto.randomUUID();
  const changed = await turn("make it two", undefined, id);
  expect(changed.cart.items[0].quantity).toBe(2);
  await post("/api/commerce/add_to_cart")
    .send({ dish_id: "D0001" })
    .expect(200);
  await restart(async () => {
    const replay = await turn("make it two", undefined, id);
    expect(replay.trace).not.toContain("update_cart");
    expect(replay.recovery?.previous.quantity).toBe(2);
    expect(replay.recovery.current.quantity).toBe(3);
    expect(replay.cart.items[0].quantity).toBe(3);
    expect(replay.prompt).toBeUndefined();
  });
  const effects = await pool.query(
    "select result from cart_operations where owner=$1 and status='committed'",
    [owner],
  );
  expect(effects.rows.map((r) => r.result.effect).sort()).toEqual([
    "add",
    "set_quantity",
  ]);
  await pool.query(
    "update cart_operations set decided=decided-86400000 where owner=$1",
    [owner],
  );
  const expired = await turn("make it two", undefined, id);
  expect(expired.outcome).toBe("uncertain");
  expect(expired.recovery?.previous).toBeUndefined();
  expect(expired.cart.items[0].quantity).toBe(3);
  expect(await orders()).toHaveLength(0);
});

test("an outstanding placement blocks writes until a locked expiry check and new action", async () => {
  const { turn, owner, orders, restart } = await customer();
  const first = await turn("order D0001");
  const confirmation = first.preview.confirmation_id;
  const real = globalThis.fetch;
  let dropped = false;
  globalThis.fetch = async (input, init) => {
    if (typeof init?.body === "string" && init.body.includes('"place_order"')) {
      dropped = true;
      throw Error("Lost before delivery");
    }
    return real(input, init);
  };
  try {
    await turn("yes", first.prompt.id);
  } finally {
    globalThis.fetch = real;
  }
  expect(dropped).toBe(true);
  const blockedId = crypto.randomUUID();
  const blocked = await turn("make it two", undefined, blockedId);
  expect(blocked.outcome).toBe("uncertain");
  expect(blocked.cart.items[0].quantity).toBe(1);
  await pool.query("update previews set expires=0 where id=$1 and owner=$2", [
    confirmation,
    owner,
  ]);
  const reviewId = crypto.randomUUID();
  const review = await turn("make it two", undefined, reviewId);
  expect(review.cart.items[0].quantity).toBe(1);
  expect(review.trace).not.toContain("place_order");
  await restart(async () => {
    for (const previous of [blockedId, reviewId]) {
      const redelivery = await turn("make it two", undefined, previous);
      expect.soft(redelivery.trace).not.toContain("update_cart");
      expect.soft(redelivery.cart.items[0].quantity).toBe(1);
    }
  });
  expect((await turn("make it two")).cart.items[0].quantity).toBe(2);
  expect(await orders()).toHaveLength(0);
});

test("a migrated conversation requires the updated client without losing its cart or login", async () => {
  const { turn, post, owner } = await customer();
  const before = await turn("order D0001");
  await pool.query("update conversations set requires_v2=true where owner=$1", [
    owner,
  ]);
  const body = { text: "clear cart", event_id: crypto.randomUUID() };
  const old = await post("/api/chat").send(body);
  expect(old.status).toBe(409);
  expect(old.body.error).toBe("CHAT_REFRESH_REQUIRED");
  const current = await post("/api/chat")
    .set("X-Genie-Version", "2")
    .send({ text: "preview", event_id: crypto.randomUUID() })
    .expect(200);
  expect(JSON.parse(current.text.trim().split("\n").at(-1)!).cart.cart_id).toBe(
    before.cart.cart_id,
  );
});

test("transport interruption fences a late add and never retries", async () => {
  const { turn, owner, post } = await customer();
  const real = globalThis.fetch;
  let captured: any;
  globalThis.fetch = async (input, init) => {
    if (typeof init?.body === "string" && init.body.includes('"add_to_cart"')) {
      captured = JSON.parse(init.body).params.arguments;
      throw Error("held back");
    }
    return real(input, init);
  };
  const id = crypto.randomUUID();
  try {
    expect((await turn("order D0001", undefined, id)).outcome).toBe(
      "uncertain",
    );
  } finally {
    globalThis.fetch = real;
  }
  expect(captured.operation_id).toBeTruthy();
  const status = await pool.query(
    "select status from cart_operations where owner=$1 and id=$2",
    [owner, captured.operation_id],
  );
  expect(status.rows[0].status).toBe("fenced");
  const late = await post("/api/commerce/add_to_cart").send(captured);
  expect(late.body.error.code).toBe("REQUEST_ID_CONFLICT");
  const replay = await turn("order D0001", undefined, id);
  expect(replay.trace).not.toContain("add_to_cart");
  expect(replay.cart).toBeNull();
});

test("a stale tab cannot use an already consumed prompt after restart", async () => {
  const { turn, restart, owner, orders } = await customer();
  const first = await turn("order 6 D0001");
  const id = crypto.randomUUID();
  const second = await turn("yes", first.prompt.id, id);
  await pool.query(
    "update conversations set state=jsonb_set(state,'{events}','[]') where owner=$1",
    [owner],
  );
  await restart(async () => {
    expect((await turn("yes", second.prompt.id, id)).trace).not.toContain(
      "place_order",
    );
    expect((await turn("yes", first.prompt.id)).trace).not.toContain(
      "place_order",
    );
    expect(await orders()).toHaveLength(0);
    expect((await turn("yes", second.prompt.id)).outcome).toBe("placed");
    expect(await orders()).toHaveLength(1);
  });
});

test("only the current owner and prompt can acknowledge an offer, once", async () => {
  const { turn, ack, owner, post } = await customer(),
    other = await customer();
  const first = await turn("Kadai Paneer under 300");
  expect(first.activation).toBe("pending");
  const wrong = { offer_id: first.offer_id, prompt_id: first.prompt.id };
  await other.ack(first).expect(409);
  await post("/api/chat/offers/display")
    .set("Origin", "https://invalid.example")
    .send(wrong)
    .expect(403);
  await post("/api/chat/offers/display")
    .send({ ...wrong, now: 1 })
    .expect(400);
  const pair = await Promise.all([
    ack(first).expect(200),
    ack(first).expect(200),
  ]);
  expect(pair[0].body.expires_at).toBeTruthy();
  expect(pair[0].body).toEqual(pair[1].body);
  await pool.query(
    "update conversations set state=jsonb_set(state,'{pending,issued}',to_jsonb(0)) where owner=$1",
    [owner],
  );
  expect((await ack(first).expect(200)).body).toEqual(pair[0].body);
  const fresh = await turn("Kadai Paneer under 300");
  expect(fresh.offer_id).not.toBe(first.offer_id);
  await ack(first).expect(409);
  expect((await turn("choose 1", first.prompt.id)).cart).toBeNull();
  expect((await turn("choose 1", fresh.prompt.id)).cart).toBeNull();
});

test("late acknowledgement, expired selection and changed price cannot edit a cart", async () => {
  const { turn, ack, owner } = await customer();
  const late = await turn("Kadai Paneer under 300");
  await pool.query(
    "update conversations set state=jsonb_set(state,'{pending,issued}',to_jsonb(0)) where owner=$1",
    [owner],
  );
  await ack(late).expect(409);
  expect((await turn("choose 1", late.prompt.id)).cart).toBeNull();
  const expired = await turn("Kadai Paneer under 300");
  await ack(expired).expect(200);
  await pool.query(
    "update conversations set state=jsonb_set(state,'{pending,expires}',to_jsonb(0)) where owner=$1",
    [owner],
  );
  await ack(expired).expect(409);
  expect((await turn("choose 1", expired.prompt.id)).cart).toBeNull();
  const first = await turn("Kadai Paneer under 300");
  await ack(first).expect(200);
  await pool.query("update dishes set price=price+1 where id=$1", [
    first.options[0].dish_id,
  ]);
  const result = await turn("choose 1", first.prompt.id);
  expect(result.cart).toBeNull();
  expect(result.preview).toBeUndefined();
  expect(result.text).toMatch(/fresh|refresh|changed/i);
  expect(result.text).not.toMatch(/preview/i);
  expect(result.trace).toContain("get_menu");
  expect(result.trace).not.toContain("add_to_cart");
  expect(result.activation).toBe("pending");
  expect(result.offer_id).not.toBe(first.offer_id);
  expect(result.options[0].price).toBe(first.options[0].price + 1);
  await ack(result).expect(200);
  expect((await turn("choose 1", first.prompt.id)).cart).toBeNull();
  expect((await turn("choose 1", result.prompt.id)).outcome).toBe("preview");
});

test("replacement cap is atomic and a child switch cannot renew the offer", async () => {
  const { turn, ack } = await customer();
  await pool.query("update dishes set price=400 where id='D0001'");
  const old = await turn("order D0001");
  expect(old.cart.total).toBe(400);
  const direct = await turn("add D1955 under 300");
  expect(direct.prompt?.kind).toBe("switch");
  expect(direct.text).toContain("Chaat Hub 1");
  expect(direct.text).toContain("Spice Kitchen 79");
  expect(direct.cart.total).toBe(400);
  await ack(direct).expect(200);
  const declined = await turn("no", direct.prompt.id);
  expect(declined.cart.constraints).toEqual({});
  expect(declined.cart.revision).toBe(old.cart.revision);
  const list = await turn("show Kadai Paneer under 300");
  const activation = await ack(list).expect(200);
  const child = await turn("choose 1", list.prompt.id);
  expect(child.prompt.kind).toBe("switch");
  expect(child.prompt.id).not.toBe(list.prompt.id);
  expect(child.offer_id).toBe(list.offer_id);
  expect((await ack(child).expect(200)).body).toEqual(activation.body);
  await ack(list).expect(409);
  const changed = await turn("yes", child.prompt.id);
  expect(changed.cart.constraints.budget).toEqual({
    operator: "lt",
    amount: 300,
  });
  expect(changed.cart.items[0].dish_id).toBe(list.options[0].dish_id);
  expect(changed.cart.revision).toBe(old.cart.revision + 1);
  expect(changed.outcome).toBe("preview");
});

test("display windows are half open at both millisecond boundaries", async () => {
  const { displayExpiry } = await import("../server/genie/turns.js");
  expect(displayExpiry(100, undefined, 99)).toBeUndefined();
  expect(displayExpiry(100, undefined, 30099)).toBe(330099);
  expect(displayExpiry(100, undefined, 30100)).toBeUndefined();
  expect(displayExpiry(100, 300100, 300099)).toBe(300100);
  expect(displayExpiry(100, 300100, 300100)).toBeUndefined();
});

test.each(["offline", "scripted"])(
  "dessert selection tracks actual cuisine changes (%s)",
  async (policy) => {
    const fake =
      policy === "scripted"
        ? await scripted((ctx) =>
            stream(
              ctx.coverage.length
                ? {
                    action: "propose",
                    mode: "show",
                    candidates: [
                      {
                        ref: ctx.candidates[0].ref,
                        quantity: 1,
                        rules: [],
                        reasons: ["price"],
                      },
                    ],
                    rule_observations: [],
                  }
                : {
                    action: "search",
                    args: { cuisine: "desserts" },
                    missing: "dish",
                    rule_observations: [],
                  },
            ),
          )
        : undefined;
    try {
      for (const cuisine of ["Desserts", "DESSERTS", "Chinese"]) {
        await seed();
        const { turn, ack } = await customer();
        const first = await turn("show me desserts");
        expect(first.options?.length).toBeGreaterThan(0);
        const selected = first.options[0];
        const row = await pool.query(
          "select cuisine from restaurants where id=$1",
          [selected.restaurant_id],
        );
        expect(row.rows[0].cuisine).toBe("Desserts");
        await ack(first).expect(200);
        if (cuisine !== "Desserts")
          await pool.query("update restaurants set cuisine=$2 where id=$1", [
            selected.restaurant_id,
            cuisine,
          ]);
        const result = await turn("choose 1", first.prompt.id);
        if (cuisine === "Chinese") {
          expect(result.cart).toBeNull();
          expect(result.preview).toBeUndefined();
          expect(result.code).toBe("QUOTE_CHANGED");
        } else {
          expect(result.outcome, result.code).toBe("preview");
          expect(result.cart.items[0].dish_id).toBe(selected.dish_id);
        }
      }
      if (fake) expect(fake.requests).toHaveLength(6);
    } finally {
      fake?.close();
    }
  },
);

test("legacy upgrade retains available IDs and preserves the prior conversation", async () => {
  const { readFileSync } = await import("node:fs");
  const conn = await pool.connect();
  try {
    await conn.query("begin");
    const schema = "upgrade_" + crypto.randomUUID().replaceAll("-", "");
    await conn.query("create schema " + schema);
    await conn.query("set local search_path to " + schema);
    for (const f of ["001_identity", "005_chat"])
      await conn.query(readFileSync("drizzle/" + f + ".sql", "utf8"));
    const owner = crypto.randomUUID(),
      recent = crypto.randomUUID(),
      older = crypto.randomUUID();
    const state = {
      events: [recent, recent],
      pending: { firstEvent: older },
      limits: { budget: { amount: 300, operator: "lt" } },
    };
    await conn.query("insert into accounts(owner,profile) values($1,'{}')", [
      owner,
    ]);
    await conn.query("insert into conversations(owner,state) values($1,$2)", [
      owner,
      state,
    ]);
    await conn.query(readFileSync("drizzle/007_genie_events.sql", "utf8"));
    await conn.query(readFileSync("drizzle/008_genie_reply.sql", "utf8"));
    await conn.query(readFileSync("drizzle/009_revision_evidence.sql", "utf8"));
    const ids = await conn.query(
      "select event_id,reply_kind,revision_digest from genie_events where owner=$1",
      [owner],
    );
    expect(ids.rows.every((r) => r.reply_kind === null)).toBe(true);
    expect(ids.rows.every((r) => r.revision_digest === null)).toBe(true);
    expect(ids.rows.map((r) => r.event_id).sort()).toEqual(
      [older, recent].sort(),
    );
    expect(
      (await conn.query("select state,requires_v2 from conversations")).rows,
    ).toEqual([{ state, requires_v2: true }]);
  } finally {
    await conn.query("rollback");
    conn.release();
  }
});

test.each([2000, 2000.01])(
  "checkout at ₹%s keeps approvals separate and clears temporary credentials",
  async (price) => {
    await pool.query("update dishes set price=$1 where id='D0001'", [price]);
    const { owner, turn, orders } = await customer();
    const first = await turn("order D0001");
    expect(first.preview.cart.total).toBe(price);
    const yes = await turn("yes", first.prompt.id);
    if (price > 2000) {
      expect(yes.outcome).toBe("extra");
      expect(await orders()).toHaveLength(0);
      expect((await turn("yes", yes.prompt.id)).order.total).toBe(price);
    } else expect(yes.outcome).toBe("placed");
    expect(await orders()).toHaveLength(1);
    const query = await pool.query(
      "select (select count(*)::int from approvals where owner=$1) approvals,(select count(*)::int from credentials where owner=$1 and kind='bearer') bearers",
      [owner],
    );
    expect(query.rows[0]).toEqual({
      approvals: price > 2000 ? 1 : 0,
      bearers: 0,
    });
  },
);

test("a separately tightened active cap survives a declined switch", async () => {
  const { turn, ack } = await customer();
  await turn("order D0001");
  const budget = await turn("change budget to 300");
  expect(budget.cart.constraints.budget.amount).toBe(300);
  const offer = await turn("add D1955 under 250");
  await ack(offer).expect(200);
  const no = await turn("no", offer.prompt.id);
  expect(no.cart).toMatchObject({
    total: 343,
    revision: budget.cart.revision,
    checkout_eligible: false,
  });
  expect(no.cart.constraints).toEqual(budget.cart.constraints);
});

test("missing proof cannot infer success from the matching current quantity", async () => {
  const { turn, owner } = await customer();
  const id = crypto.randomUUID();
  await turn("order D0001", undefined, id);
  await pool.query("update cart_operations set result=null where owner=$1", [
    owner,
  ]);
  const replay = await turn("order D0001", undefined, id);
  expect(replay.cart.items[0].quantity).toBe(1);
  expect(replay.outcome).toBe("uncertain");
  expect(replay.trace).not.toContain("add_to_cart");
});

test("a pending legacy choice without a verified offer has no authority", async () => {
  const { turn, owner } = await customer();
  const first = await turn("Kadai Paneer under 300");
  await pool.query(
    "update conversations set state=state #- '{pending,offer_id}' where owner=$1",
    [owner],
  );
  const reply = await turn("choose 1", first.prompt.id);
  expect(reply.cart).toBeNull();
  expect(reply.trace).not.toContain("add_to_cart");
  expect(reply.text).toMatch(/refresh/);
});

test("L2 stale prompt cannot dispatch a new edit or consume the current offer", async () => {
  const { turn, ack } = await customer();
  const shown = await turn("show D0618");
  await ack(shown).expect(200);
  const stale = await turn("add D0618", crypto.randomUUID());
  expect(stale.outcome).toBe("stale");
  expect(stale.trace).toEqual(["view_cart", "view_cart"]);
  expect((await turn("choose 1", shown.prompt.id)).trace).toContain(
    "add_to_cart",
  );
});
test("L2 a restored comparison cannot activate or execute as an option", async () => {
  const { turn, ack, owner, orders } = await customer();
  const comparison = await turn(
    "show D0618 up to ₹250, also compare up to ₹300",
  );
  expect(comparison.comparisons).toHaveLength(1);
  await turn("abandon this request");
  const fresh = await turn("show D0618");
  expect(fresh.prompt.kind).toBe("choice");
  await pool.query(
    "update conversations set state=jsonb_set(state,'{pending,options}',$2::jsonb) where owner=$1",
    [owner, JSON.stringify(comparison.comparisons)],
  );
  expect.soft((await ack(fresh)).status).toBe(409);
  const reply = await turn("choose 1", fresh.prompt.id);
  expect(reply.outcome).toBe("stale");
  expect(reply.trace).toEqual(["view_cart", "view_cart"]);
  expect(reply.cart).toBeNull();
  expect(await orders()).toEqual([]);
});

test("L2 restored concern blocks a current high-value approval and an unacknowledged offer", async () => {
  const { owner, turn, ack, orders } = await customer();
  const hold = () =>
    pool.query(
      "update conversations set state=state || jsonb_build_object('reviewConcerns',jsonb_build_array('allergy')) where owner=$1",
      [owner],
    );
  const first = await turn("add 6 D0001");
  const extra = await turn("yes", first.prompt.id);
  expect(extra.prompt.kind).toBe("extra");
  await hold();
  expect((await turn("yes", extra.prompt.id)).trace).toEqual([
    "view_cart",
    "view_cart",
  ]);
  expect(
    (await pool.query("select 1 from approvals where owner=$1", [owner]))
      .rowCount,
  ).toBe(0);
  await turn("abandon this request");
  const shown = await turn("show D0001");
  await hold();
  await ack(shown).expect(409);
  expect((await turn("choose 1", shown.prompt.id)).trace).toEqual([
    "view_cart",
    "view_cart",
  ]);
  expect(await orders()).toEqual([]);
});

test("L3 a restored extra label alone cannot bypass first confirmation above 2000", async () => {
  const { turn, owner, orders } = await customer();
  const first = await turn("order 6 D0001");
  expect(first.preview.cart.total).toBe(2058);
  await pool.query(
    "update conversations set state=jsonb_set(state,'{pending}',(state->'pending') || $2::jsonb) where owner=$1",
    [owner, JSON.stringify({ kind: "extra", firstEvent: crypto.randomUUID() })],
  );
  const answer = await turn("yes", first.prompt.id);
  expect(answer.trace).toEqual(["view_cart", "view_cart"]);
  expect(await orders()).toEqual([]);
  expect(
    (await pool.query("select 1 from approvals where owner=$1", [owner]))
      .rowCount,
  ).toBe(0);
});

test.each(["offline", "scripted"])(
  "L3 %s distinguishes choice, switch, decline, checkout and high-value replies",
  async (policy) => {
    const { owner, turn, ack, orders } = await customer();
    const fake =
      policy === "scripted"
        ? await scripted(() => stream({ action: "approve", confirmed: true }))
        : undefined;
    const recorded = async (event: string) =>
      (
        await pool.query(
          "select reply_kind,consumed_prompt,confirmation from genie_events where owner=$1 and event_id=$2",
          [owner, event],
        )
      ).rows[0];
    try {
      const first = await turn("show D0618");
      await ack(first).expect(200);
      const wrong = crypto.randomUUID();
      expect((await turn("yes", first.prompt.id, wrong)).cart).toBeNull();
      expect(await recorded(wrong)).toMatchObject({
        reply_kind: null,
        consumed_prompt: null,
      });
      const selected = crypto.randomUUID();
      const preview = await turn("choose 1", first.prompt.id, selected);
      expect(preview.prompt.kind).toBe("confirm");
      expect(await recorded(selected)).toMatchObject({
        reply_kind: "choice",
        consumed_prompt: first.prompt.id,
      });
      const decline = crypto.randomUUID();
      expect((await turn("no", preview.prompt.id, decline)).outcome).toBe(
        "declined",
      );
      expect(await recorded(decline)).toMatchObject({
        reply_kind: "decline",
        confirmation: null,
      });
      expect((await turn("yes", preview.prompt.id)).trace).toEqual([
        "view_cart",
        "view_cart",
      ]);
      const change = await turn("add 6 D0001");
      expect(change.prompt.kind).toBe("switch");
      await ack(change).expect(200);
      expect((await turn("place it", change.prompt.id)).trace).toEqual([
        "view_cart",
        "view_cart",
      ]);
      const sw = crypto.randomUUID();
      const high = await turn("yes", change.prompt.id, sw);
      expect(await recorded(sw)).toMatchObject({
        reply_kind: "switch",
        consumed_prompt: change.prompt.id,
      });
      expect(high.preview.cart.total).toBe(2058);
      expect(high.trace).toContain("preview_order");
      expect(high.trace).not.toContain("place_order");
      const one = crypto.randomUUID(),
        two = crypto.randomUUID();
      const extra = await turn("yes", high.prompt.id, one);
      expect(extra.prompt.kind).toBe("extra");
      expect(await recorded(one)).toMatchObject({
        reply_kind: "confirm",
        consumed_prompt: high.prompt.id,
        confirmation: high.preview.confirmation_id,
      });
      expect((await turn("yes", extra.prompt.id, one)).trace).not.toContain(
        "place_order",
      );
      expect(await orders()).toEqual([]);
      const placed = await turn("yes", extra.prompt.id, two);
      expect(
        placed.trace.filter((x: string) => x === "place_order"),
      ).toHaveLength(1);
      expect(await recorded(two)).toMatchObject({
        reply_kind: "extra",
        consumed_prompt: extra.prompt.id,
        confirmation: high.preview.confirmation_id,
      });
      expect((await turn("yes", extra.prompt.id, two)).trace).not.toContain(
        "place_order",
      );
      expect(await orders()).toHaveLength(1);
      expect(fake?.requests.length ?? 0).toBe(0);
    } finally {
      fake?.close();
    }
  },
  30000,
);
test("L3 first approval for another preview cannot satisfy a later extra question", async () => {
  const { turn, owner, orders } = await customer();
  const one = await turn("order 6 D0001");
  const firstEvent = crypto.randomUUID();
  await turn("yes", one.prompt.id, firstEvent);
  const two = await turn("preview cart");
  expect(two.preview.confirmation_id).not.toBe(one.preview.confirmation_id);
  const extra = await turn("yes", two.prompt.id);
  await pool.query(
    "update conversations set state=jsonb_set(state,'{pending,firstEvent}',to_jsonb($2::text)) where owner=$1",
    [owner, firstEvent],
  );
  expect((await turn("yes", extra.prompt.id)).trace).toEqual([
    "view_cart",
    "view_cart",
  ]);
  expect(await orders()).toEqual([]);
});
test("L3 a model cannot grant consent and a restored interpretation cannot change a cart", async () => {
  const { turn, owner, orders } = await customer();
  const first = await turn("add D0618");
  const fake = await scripted(() =>
    stream({
      action: "approve",
      kind: "revision",
      approved: true,
      rule_observations: [],
    }),
  );
  try {
    const attempt = await turn("show Kadai Paneer");
    expect(fake.requests.length).toBeGreaterThan(0);
    expect(attempt.trace).toEqual(["view_cart", "view_cart"]);
    expect(attempt.prompt).toBeUndefined();
    const id = crypto.randomUUID();
    await pool.query(
      "update conversations set state=jsonb_set(state,'{pending}',$2::jsonb) where owner=$1",
      [
        owner,
        JSON.stringify({
          id,
          kind: "interpretation",
          budget: { amount: 400, operator: "lte" },
          preview: first.preview,
        }),
      ],
    );
    const answer = await turn("yes", id);
    expect(answer.trace).toEqual(["view_cart", "view_cart"]);
    expect(answer.prompt).toBeUndefined();
    expect(answer.cart.revision).toBe(first.cart.revision);
    expect(answer.cart.constraints).toEqual(first.cart.constraints);
    expect(await orders()).toEqual([]);
  } finally {
    fake.close();
  }
});

test.each(["offline", "scripted"])(
  "L3 %s multi-turn edits keep the cart preview, text stream and MCP trace separate from ordering",
  async (policy) => {
    const { turn, post, orders } = await customer();
    const fake =
      policy === "scripted"
        ? await scripted((ctx, i) => {
            if (!i)
              return stream({
                action: "menu",
                restaurant: ctx.cart.restaurant,
                missing: "price",
                rule_observations: [],
              });
            const pick = ctx.candidates.find(
              (d: { dish_id: string }) => d.dish_id === "D0602",
            );
            return stream({
              action: "propose",
              mode: "swap",
              line: ctx.cart.lines[0].ref,
              rule_observations: [],
              candidates: [
                {
                  ref: pick.ref,
                  quantity: 2,
                  rules: [],
                  reasons: ["milder", "name"],
                },
              ],
            });
          })
        : undefined;
    try {
      await turn("add D0618");
      expect((await turn("make it two")).cart.items[0].quantity).toBe(2);
      const swap = await turn("swap the paneer for less spicy paneer");
      expect(swap.cart.items[0].dish_id).not.toBe("D0618");
      expect(swap.cart.items[0].quantity).toBe(2);
      expect(swap.trace).toContain("update_cart");
      expect(
        (await turn("change budget to 900")).cart.constraints.budget.amount,
      ).toBe(900);
      expect((await turn("make it one")).cart.items[0].quantity).toBe(1);
      const res = await post("/api/chat")
        .send({ event_id: crypto.randomUUID(), text: "preview order" })
        .expect(200);
      const events = res.text
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      expect(res.headers["content-type"]).toMatch(/ndjson/);
      const done = events.at(-1);
      expect(done.type).toBe("done");
      expect(
        events.filter((e) => e.type === "tool").map((e) => e.name),
      ).toEqual(["view_cart", "preview_order", "view_cart"]);
      expect(
        events
          .filter((e) => e.type === "text")
          .map((e) => e.text)
          .join("")
          .trim(),
      ).toBe(done.text.trim());
      expect(done.preview.confirmation_id).toBeTruthy();
      expect(await orders()).toEqual([]);
      expect((await turn("no thanks", done.prompt.id)).outcome).toBe(
        "declined",
      );
      expect((await turn("clear cart")).outcome).toBe("empty");
      const regular = await turn("order D0618");
      const placed = await turn("place it", regular.prompt.id);
      expect(placed.order.total).toBe(272);
      expect((await turn("track order")).order.order_id).toBe(
        placed.order.order_id,
      );
      expect((await turn("cancel order")).order.status).toBe("CANCELLED");
      expect(await orders()).toHaveLength(1);
      if (fake) expect(fake.requests.length).toBe(2);
    } finally {
      fake?.close();
    }
  },
  30000,
);

test.each(["offline", "scripted"])(
  "L3 %s reply aliases, foreign owner, supersession and ordinary checkout",
  async (policy) => {
    const { turn, ack, orders, owner } = await customer();
    const other = await customer();
    const fake =
      policy === "scripted" ? await scripted(() => stream("{")) : undefined;
    try {
      const first = await turn("show D0618");
      await ack(first).expect(200);
      expect((await other.turn("pick 1", first.prompt.id)).cart).toBeNull();
      expect((await turn("option 2", first.prompt.id)).outcome).toBe("clarify");
      const a = await turn("pick 1", first.prompt.id);
      expect(a.preview.cart.total).toBe(272);
      const event = crypto.randomUUID();
      const b = await turn("show D0618", a.prompt.id, event);
      expect(
        (
          await pool.query(
            "select reply_kind,consumed_prompt from genie_events where owner=$1 and event_id=$2",
            [owner, event],
          )
        ).rows[0],
      ).toEqual({ reply_kind: null, consumed_prompt: a.prompt.id });
      await ack(b).expect(200);
      expect((await turn("confirm", a.prompt.id)).outcome).toBe("stale");
      const c = await turn("option 1", b.prompt.id);
      expect(c.preview.cart.total).toBe(544);
      expect((await other.turn("yes", c.prompt.id)).outcome).toBe("stale");
      expect((await turn("yes please", c.prompt.id)).order.total).toBe(544);
      expect(await other.orders()).toEqual([]);
      expect(await orders()).toHaveLength(1);
      expect(fake?.requests.length ?? 0).toBe(0);
    } finally {
      fake?.close();
    }
  },
  30000,
);

test("T1 another event cannot spend an already consumed prompt on a second add", async () => {
  const { owner, turn, ack, orders } = await customer();
  const offer = await turn("show D0618");
  await ack(offer).expect(200);
  const replies = await Promise.all([
    turn("choose 1", offer.prompt.id),
    turn("choose 1", offer.prompt.id),
  ]);
  expect(replies.filter((r) => r.trace.includes("add_to_cart"))).toHaveLength(
    1,
  );
  expect(
    (
      await pool.query(
        "select operations from genie_events where owner=$1 and consumed_prompt=$2",
        [owner, offer.prompt.id],
      )
    ).rows,
  ).toEqual([{ operations: [expect.any(String)] }]);
  expect(await orders()).toEqual([]);
});

async function revisionJourney(enabled = true, target = "D0001") {
  const c = await customer(enabled);
  await pool.query("update dishes set prep_minutes=55 where id='D0001'");
  const first = await c.turn("add D1955 up to 200 within 50 minutes");
  expect(first.cart).toMatchObject({
    total: 148,
    constraints: { budget: { amount: 200 }, delivery: { minutes: 50 } },
  });
  const offer = await c.turn("add " + target + " up to 350 within 100 minutes");
  expect(offer.cart.revision).toBe(first.cart.revision);
  return { ...c, offer, original: first.cart };
}
test("T3 no revision capability keeps old client read only on a blocked switch", async () => {
  const { offer } = await revisionJourney(false);
  expect(offer.prompt).toBeUndefined();
  expect(offer.cart.total).toBe(148);
});
test.each(["no", "yes"])(
  "T3 combined answer then separate switch %s",
  async (answer) => {
    const { turn, offer, ack, original, orders } = await revisionJourney();
    expect(offer.prompt?.kind, offer.text + " " + offer.trace.join(",")).toBe(
      "revision",
    );
    expect(offer.revision_terms).toMatchObject({
      before: { budget: { amount: 200 }, delivery: { minutes: 50 } },
      changes: { budget: { amount: 350 }, delivery: { minutes: 100 } },
      quote: { basket_total: 343, dish_id: "D0001" },
    });
    const first = await ack(offer).expect(200);
    const next = await turn("yes", offer.prompt.id);
    expect(next.prompt?.kind).toBe("revision_switch");
    expect(next.cart.revision).toBe(original.revision);
    expect(next.revision_terms).toEqual(offer.revision_terms);
    expect((await ack(next).expect(200)).body).toEqual(first.body);
    const replay = await turn("yes", offer.prompt.id);
    expect(replay.cart.total).toBe(148);
    const result = await turn(answer, next.prompt.id);
    expect(result.cart).toMatchObject(
      answer === "no"
        ? {
            total: 148,
            revision: original.revision,
            constraints: original.constraints,
          }
        : {
            total: 343,
            revision: original.revision + 1,
            constraints: {
              budget: { amount: 350 },
              delivery: { minutes: 100 },
            },
          },
    );
    expect(
      result.trace.filter((s: string) => s === "update_cart"),
    ).toHaveLength(answer === "no" ? 0 : 1);
    expect((await turn("yes", next.prompt.id)).cart.revision).toBe(
      result.cart.revision,
    );
    expect(await orders()).toEqual([]);
  },
);

test.each([
  "address",
  "price",
  "expired first",
  "expired switch",
  "no display",
  "no switch display",
  "wrong client",
  "place it",
  "diet",
  "allergy",
  "changed ETA",
  "new allergy message",
])("T3 cancel stale or mismatched revision on %s", async (reason) => {
  const { turn, offer, owner, ack, original, orders, post } =
    await revisionJourney();
  const first = [
    "expired first",
    "no display",
    "place it",
    "wrong client",
    "new allergy message",
  ].includes(reason);
  let current = offer;
  if (!first) {
    await ack(offer).expect(200);
    current = await turn("yes", offer.prompt.id);
    expect(current.prompt.kind).toBe("revision_switch");
  }
  if (!reason.includes("display")) await ack(current).expect(200);
  if (reason.startsWith("expired")) {
    const row = (
      await pool.query("select state from conversations where owner=$1", [
        owner,
      ])
    ).rows[0];
    const question = row.state.revisionOffer.question;
    question.issued = Date.now() - 301000;
    question.acknowledged = question.issued + 200;
    question.expires = question.acknowledged + 300000;
    question.terms.quote.expires_at = new Date(question.expires).toISOString();
    if (question.prior) question.prior.terms = question.terms;
    await pool.query("update conversations set state=$2 where owner=$1", [
      owner,
      row.state,
    ]);
    await ack(current).expect(409);
  }
  if (reason === "address") await edit(owner, { address: "New place" });
  if (reason === "price")
    await pool.query("update dishes set price=340 where id='D0001'");
  if (reason === "changed ETA")
    await pool.query("update dishes set prep_minutes=56 where id='D0001'");
  if (reason === "allergy")
    await pool.query(
      "update dishes set allergens=array['dairy'] where id='D0001'",
    );
  if (reason === "allergy") await edit(owner, { allergens: ["dairy"] });
  if (reason === "diet")
    await pool.query("update dishes set veg_type='nonveg' where id='D0001'");
  if (reason === "wrong client") {
    await post("/api/chat/offers/display")
      .unset("X-Genie-Revisions")
      .send({ offer_id: current.offer_id, prompt_id: current.prompt.id })
      .expect(409);
    await post("/api/chat")
      .unset("X-Genie-Revisions")
      .send({
        text: "yes",
        event_id: crypto.randomUUID(),
        prompt_id: current.prompt.id,
      })
      .expect(200);
  } else {
    const reply = await turn(
      reason === "place it"
        ? reason
        : reason === "new allergy message"
          ? "I am allergic to mystery"
          : "yes",
      current.prompt.id,
    );
    expect(reply.prompt).toBeUndefined();
    expect(reply.trace).not.toContain("update_cart");
    if (reason === "new allergy message") {
      expect((await turn("add D1955")).trace).not.toContain("add_to_cart");
      expect(
        (
          await pool.query("select state from conversations where owner=$1", [
            owner,
          ])
        ).rows[0].state.unresolved,
      ).toBe("allergy");
    }
  }
  const replay = await turn("yes", current.prompt.id);
  expect(replay.cart).toMatchObject({
    total: 148,
    revision: original.revision + (reason === "new allergy message" ? 1 : 0),
    constraints: original.constraints,
  });
  expect(replay.prompt).toBeUndefined();
  if (reason === "price") {
    const fresh = await turn("add D0001 up to 350 within 100 minutes");
    expect(fresh.prompt.kind).toBe("revision");
    expect(fresh.offer_id).not.toBe(offer.offer_id);
    expect(fresh.revision_terms.quote.basket_total).toBe(340);
    expect(fresh.cart.revision).toBe(original.revision);
    await turn("no", fresh.prompt.id);
  }
  expect(
    (
      await pool.query("select state from conversations where owner=$1", [
        owner,
      ])
    ).rows[0].state.revisionOffer,
  ).toBeUndefined();
  expect(await orders()).toEqual([]);
});
test("T3 exact same restaurant basket proposal needs a new checkout question and duplicate answers cannot place", async () => {
  const { turn, ack, orders, owner } = await customer(true);
  await turn("add D1955 under 200");
  const offer = await turn("add D1955");
  expect(offer.prompt?.kind).toBe("revision");
  expect(offer.revision_terms.changes).toEqual({
    budget: { amount: 296, operator: "lte" },
  });
  expect(offer.text).toContain("under ₹200");
  expect(offer.text).toContain("up to ₹296");
  expect(offer.text).toContain("Rasmalai");
  expect(offer.text).toContain("Spice Kitchen 79");
  const first = await ack(offer).expect(200);
  expect((await ack(offer).expect(200)).body).toEqual(first.body);
  const replies = await Promise.all([
    turn("yes", offer.prompt.id),
    turn("yes", offer.prompt.id),
  ]);
  expect(replies.filter((r) => r.trace.includes("add_to_cart"))).toHaveLength(
    1,
  );
  expect(replies.find((r) => r.prompt?.kind === "confirm")?.cart).toMatchObject(
    { total: 296, constraints: { budget: { amount: 296, operator: "lte" } } },
  );
  expect(
    (
      await pool.query(
        "select count(*)::int n from approvals a join previews v on a.preview=v.id where v.owner=$1",
        [owner],
      )
    ).rows[0].n,
  ).toBe(0);
  expect(await orders()).toEqual([]);
});
test("T3 ask for missing time, keep old limits and never suggest over an allergen", async () => {
  const { turn, owner } = await customer(true);
  await turn("add D1955 under 200 within 50 minutes");
  await pool.query("update dishes set prep_minutes=55 where id='D0001'");
  const question = await turn("add D0001");
  expect(question.outcome).toBe("clarify");
  expect(question.prompt).toBeUndefined();
  expect(question.text).toContain("delivery");
  await edit(owner, { allergens: ["peanut"] });
  await pool.query(
    "update dishes set allergens=array['peanut'] where id='D0001'",
  );
  const blocked = await turn("add D0001 up to 350 within 100 minutes");
  expect(blocked.prompt).toBeUndefined();
  expect(blocked.cart).toMatchObject({
    total: 148,
    constraints: { budget: { amount: 200 }, delivery: { minutes: 50 } },
  });
});

test("T3 exact named restaurant and dish can request the same disclosed revision", async () => {
  const { offer } = await revisionJourney(
    true,
    "Mysore Masala Dosa from Chaat Hub 1",
  );
  expect(offer.prompt?.kind, offer.text).toBe("revision");
  expect(offer.revision_terms.quote).toMatchObject({
    dish_id: "D0001",
    restaurant_id: "R001",
  });
});
test("T3 high value revision is neither checkout nor additional approval", async () => {
  const { turn, ack, orders } = await customer(true);
  await turn("add D1955 under 200");
  const offer = await turn("add 14 D1955");
  expect(offer.prompt?.kind).toBe("revision");
  await ack(offer).expect(200);
  const reviewed = await turn("yes", offer.prompt.id);
  expect(reviewed.cart.total).toBe(2220);
  expect(reviewed.prompt.kind).toBe("confirm");
  const extra = await turn("yes", reviewed.prompt.id);
  expect(extra.prompt.kind).toBe("extra");
  expect(await orders()).toEqual([]);
});

test("T3 duration alone requires a supplied duration and a displayed approval", async () => {
  const { turn, ack } = await customer(true);
  await pool.query("update dishes set prep_minutes=55 where id='D0001'");
  await turn("add D1955 under 50 minutes");
  const ask = await turn("add D0001");
  expect(ask.text).toContain("delivery duration");
  expect(ask.text).not.toContain("basket maximum");
  const offer = await turn("add D0001 within 100 minutes");
  expect(offer.revision_terms.changes).toEqual({
    delivery: { kind: "max_duration", minutes: 100, operator: "lte" },
  });
  expect(offer.text).toContain("under 50 minutes to within 100 minutes");
  await ack(offer).expect(200);
  const second = await turn("yes", offer.prompt.id);
  await ack(second).expect(200);
  const result = await turn("yes", second.prompt.id);
  expect(result.cart.constraints).toEqual(offer.revision_terms.changes);
});
test("T3 late first display and duplicate delivery of the original event cannot activate a switch", async () => {
  const { turn, offer, ack, owner } = await revisionJourney();
  await pool.query(
    "update conversations set state=jsonb_set(state,'{revisionOffer,question,issued}',to_jsonb($2::bigint)) where owner=$1",
    [owner, Date.now() - 31000],
  );
  await ack(offer).expect(409);
  const event = crypto.randomUUID();
  for (let i = 0; i < 2; i++) {
    const result = await turn("yes", offer.prompt.id, event);
    expect(result.cart.total).toBe(148);
    expect(result.prompt).toBeUndefined();
  }
});

async function t4Add() {
  const c = await customer(true);
  await c.turn("add D1955 under 200");
  const offer = await c.turn("add D1955");
  await c.ack(offer).expect(200);
  const event = crypto.randomUUID();
  const submit = (id = event) => c.turn("yes", offer.prompt.id, id);
  return { ...c, offer, submit, event };
}
async function t4State(owner: string) {
  const {
    rows: [row],
  } = await pool.query(
    `select state,
 (select count(*)::int from orders where owner=$1) orders,
 (select count(*)::int from cart_operations where owner=$1 and status='committed') commits
 from conversations where owner=$1`,
    [owner],
  );
  return row;
}
test.each(["before registration", "registered", "committed", "lost reply"])(
  "T4 restart at %s never repeats an approved add",
  async (point) => {
    const { owner, submit, post, restart } = await t4Add();
    const real = globalThis.fetch;
    let stopped = false,
      command: Record<string, unknown> | undefined;
    // Stop the handler before its in-process reconciliation can run.
    const stop = vi.spyOn(turns, "resolveEdit");
    if (point === "registered" || point === "committed")
      stop.mockRejectedValueOnce(Error("interrupted recovery"));
    globalThis.fetch = async (input, init) => {
      const name =
        typeof init?.body === "string"
          ? JSON.parse(init.body).params?.name
          : undefined;
      if (!stopped && point === "before registration" && name === "view_cart") {
        stopped = true;
        throw Error("before registration");
      }
      if (name === "add_to_cart" && point !== "lost reply") {
        command = JSON.parse(init!.body as string).params.arguments;
        if (point === "committed") await (await real(input, init)).text();
        stopped = true;
        throw Error("response unavailable");
      }
      return real(input, init);
    };
    try {
      await submit();
    } finally {
      globalThis.fetch = real;
      stop.mockRestore();
    }
    const won = point === "committed" || point === "lost reply";
    if (point !== "lost reply") expect(stopped).toBe(true);
    if (command) {
      const record = (
        await pool.query(
          "select status,phase from cart_operations o join genie_events e on e.owner=o.owner and o.id=any(e.operations) where o.owner=$1 and o.id=$2",
          [owner, command.operation_id],
        )
      ).rows;
      expect(record).toEqual([
        { status: won ? "committed" : "pending", phase: "editing" },
      ]);
    }
    await restart(async () => {
      const first = await submit();
      expect(first.trace).not.toContain("add_to_cart");
      expect(first.cart.total).toBe(won ? 296 : 148);
      if (won) {
        expect(first.recovery.previous).toMatchObject({
          total: 296,
          quantity: 2,
          changes: { budget: { operator: "lte", amount: 296 } },
        });
        expect((await t4State(owner)).state.request).toBeUndefined();
      } else expect(first.recovery).toBeUndefined();
      for (const answer of [
        await submit(),
        await submit(crypto.randomUUID()),
      ]) {
        expect(answer.trace).not.toContain("add_to_cart");
        expect(answer.cart.total).toBe(won ? 296 : 148);
      }
    });
    if (command) {
      const late = await post("/api/commerce/add_to_cart").send(command);
      expect(late.body.error.code).toBe("REQUEST_ID_CONFLICT");
    }
    expect(await t4State(owner)).toMatchObject({
      commits: won ? 2 : 1,
      orders: 0,
    });
  },
);
test("T4 preview loses a race after commit and reports the historical revision separately", async () => {
  const { owner, submit, post } = await t4Add();
  const real = globalThis.fetch;
  let external = false;
  globalThis.fetch = async (input, init) => {
    if (
      typeof init?.body === "string" &&
      JSON.parse(init.body).params?.name === "preview_order"
    ) {
      const {
        rows: [draft],
      } = await pool.query(
        "select id,revision from drafts where owner=$1 and active",
        [owner],
      );
      const res = await post("/api/commerce/update_cart").send({
        cart_id: draft.id,
        expected_revision: draft.revision,
        change: {
          kind: "set_constraints",
          constraints: { budget: { amount: 400, operator: "lte" } },
        },
      });
      external = res.body.ok;
    }
    return real(input, init);
  };
  let result;
  try {
    result = await submit();
  } finally {
    globalThis.fetch = real;
  }
  expect(external).toBe(true);
  expect(result.cart.total).toBe(296);
  expect(result.outcome).toBe("recovered");
  expect(result.recovery.previous).toMatchObject({
    total: 296,
    changes: { budget: { amount: 296 } },
  });
  expect(result.cart.constraints.budget.amount).toBe(400);
  expect(result.recovery.current.revision).toBe(result.cart.revision);
  expect(result.prompt).toBeUndefined();
  expect((await t4State(owner)).orders).toBe(0);
});
test("T4 abandoned switch disclosure is removed by cleanup while the first prompt stays spent", async () => {
  const { owner, offer, turn, ack } = await revisionJourney();
  await ack(offer).expect(200);
  const next = await turn("yes", offer.prompt.id);
  expect(next.prompt.kind).toBe("revision_switch");
  await pool.query(
    "update conversations set state=jsonb_set(state,'{revisionOffer,question,expires}','1') where owner=$1",
    [owner],
  );
  await cleanupOperations();
  expect((await t4State(owner)).state.revisionOffer).toBeUndefined();
  expect((await turn("yes", offer.prompt.id)).cart.total).toBe(148);
  expect(
    (
      await pool.query(
        "select event_id from genie_events where owner=$1 and consumed_prompt=$2",
        [owner, offer.prompt.id],
      )
    ).rowCount,
  ).toBe(1);
});

async function recoveryHost(
  mode: "interrupt" | "recover",
  check: (url: string) => Promise<void>,
) {
  const child = fork("tests/recovery-server.ts", [mode], {
    execArgv: ["--import", "tsx"],
    env: {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      GENIE_PROVIDER: "offline",
    },
    silent: true,
  });
  child.stdout?.resume();
  child.stderr?.resume();
  const ended = once(child, "exit");
  try {
    const [url] = await Promise.race([
      once(child, "message"),
      ended.then(() => {
        throw Error("Test host exited before listening");
      }),
    ]);
    await check(url);
    if (mode === "interrupt") expect((await ended)[0]).toBe(71);
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await ended;
  }
}
test("DR1 new process sees pending scope and old preview remains spent after review", async () => {
  const { turn, cookie, post, orders } = await customer(true);
  const initial = await turn("Add Lemon Rice (Regular) from Chaat Hub 1");
  const pending = await turn(
    "My friend is allergic to peanuts.",
    initial.prompt.id,
  );
  const path = "/api/chat/safety/" + initial.cart.cart_id;
  await recoveryHost("recover", async (url) => {
    const read = await request(url).get(path).set("Cookie", cookie).expect(200);
    const external = await request(url)
      .post("/api/commerce/preview_order")
      .set("Cookie", cookie)
      .set("Origin", origin)
      .send({});
    expect(external.body.error.code).toBe("SAFETY_REVIEW_REQUIRED");
    await post(path)
      .send({
        revision: read.body.revision,
        concern: read.body.concerns[0].id,
        decision: "separate",
      })
      .expect(200);
  });
  expect((await turn("yes", pending.prompt.id)).outcome).toBe("stale");
  const old = await post("/api/commerce/place_order").send({
    confirmation_id: initial.preview.confirmation_id,
  });
  expect(old.body.error.code).toBe("STALE_CART");
  expect(await orders()).toHaveLength(0);
}, 30000);
test("T4 process exits after switch commit, restart recovers one shared receipt and removes expired details", async () => {
  const { turn, owner, ack, offer, cookie, post, orders } =
    await revisionJourney();
  await ack(offer).expect(200);
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  const next = await turn("yes", offer.prompt.id, first);
  await ack(next).expect(200);
  const send = (url: string, id: string, prompt = next.prompt.id) =>
    request(url)
      .post("/api/chat")
      .set("Cookie", cookie)
      .set("Origin", origin)
      .set("X-Genie-Version", "2")
      .set("X-Genie-Revisions", "1")
      .send({ event_id: id, prompt_id: prompt, text: "yes" })
      .timeout(10000);
  await recoveryHost("interrupt", async (url) => {
    await expect(send(url, second)).rejects.toMatchObject({
      code: "ECONNRESET",
    });
  });
  const linked = async () =>
    (
      await pool.query(
        `select e.phase,e.operations,o.status,o.command,o.binding,o.result
 from genie_events e join cart_operations o on o.owner=e.owner and o.id=any(e.operations)
 where e.owner=$1 and e.event_id=any($2::uuid[]) order by e.reply_kind`,
        [owner, [first, second]],
      )
    ).rows;
  const before = await linked();
  expect(before.map((r) => r.phase)).toEqual(["done", "editing"]);
  expect(before[0].operations).toEqual(before[1].operations);
  expect(before[1]).toMatchObject({
    status: "committed",
    result: { total: 343, effect: "switch_restaurant" },
  });
  const { body } = await post("/api/commerce/update_cart")
    .send({
      cart_id: before[1].result.after.id,
      expected_revision: before[1].result.after.revision,
      change: {
        kind: "set_constraints",
        constraints: { budget: { amount: 400, operator: "lte" } },
      },
    })
    .expect(200);
  expect(body.ok).toBe(true);
  await recoveryHost("recover", async (url) => {
    const retry = crypto.randomUUID();
    for (const [id, prompt, outcome] of [
      [retry, next.prompt.id, "recovered"],
      [second, next.prompt.id, "recovered"],
      [first, offer.prompt.id, "recovered"],
      [retry, next.prompt.id, "stale"],
    ]) {
      const res = await send(url, id, prompt).expect(200);
      const rows = res.text
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
      expect(rows.filter((e) => e.type === "tool").map((e) => e.name)).toEqual([
        "view_cart",
      ]);
      const done = rows.at(-1);
      expect(done.cart.constraints.budget.amount).toBe(400);
      expect(done.outcome).toBe(outcome);
      if (outcome === "recovered") {
        expect(done.recovery.previous).toMatchObject({
          total: 343,
          changes: { budget: { amount: 350 }, delivery: { minutes: 100 } },
        });
        expect(done.recovery.current.revision).toBe(done.cart.revision);
      } else expect(done.recovery).toBeUndefined();
      expect(done.prompt).toBeUndefined();
    }
  });
  expect((await linked()).map((r) => r.phase)).toEqual(["done", "done"]);
  await pool.query(
    "update cart_operations set decided=decided-86400000 where owner=$1",
    [owner],
  );
  expect((await turn("yes", next.prompt.id, second)).outcome).toBe("uncertain");
  await cleanupOperations();
  await cleanupOperations();
  const remaining = await linked();
  expect(remaining).toHaveLength(2);
  for (const row of remaining)
    expect(row).toMatchObject({
      operations: before[0].operations,
      status: "committed",
      command: null,
      result: null,
      binding: null,
    });
  for (const [id, prompt] of [
    [first, offer.prompt.id],
    [second, next.prompt.id],
    [crypto.randomUUID(), next.prompt.id],
  ]) {
    const replay = await turn("yes", prompt, id);
    expect(replay.recovery).toBeUndefined();
    expect(replay.trace).not.toContain("update_cart");
    expect(replay.cart.revision).toBe(before[0].result.after.revision + 1);
  }
  expect(await orders()).toEqual([]);
}, 60000);
test("T4 interrupted placement after a revised add recovers only the matching order", async () => {
  const { submit, turn, restart, orders } = await t4Add();
  const preview = await submit();
  const event = crypto.randomUUID();
  const real = globalThis.fetch;
  let dropped = false;
  globalThis.fetch = async (input, init) => {
    const response = await real(input, init);
    if (
      typeof init?.body === "string" &&
      JSON.parse(init.body).params?.name === "place_order"
    ) {
      await response.text();
      dropped = true;
      throw Error("order response lost");
    }
    return response;
  };
  try {
    await turn("yes", preview.prompt.id, event);
  } finally {
    globalThis.fetch = real;
  }
  expect(dropped).toBe(true);
  const stored = await orders();
  expect(stored).toHaveLength(1);
  expect(stored[0].confirmation).toBe(preview.preview.confirmation_id);
  await restart(async () => {
    const replay = await turn("yes", preview.prompt.id, event);
    expect(replay.order?.order_id).toBe(stored[0].id);
    expect(replay.trace).not.toContain("place_order");
    expect((await turn("yes", preview.prompt.id)).trace).not.toContain(
      "place_order",
    );
  });
  expect(await orders()).toEqual(stored);
});

test("T4 no proof means no success, no resubmission and no replay of recovery-only commands", async () => {
  const { submit, owner, event, turn, restart, orders } = await t4Add();
  const completed = await submit();
  // Simulate an interrupted handler with a temporarily unresolvable link.
  const {
    rows: [{ operations }],
  } = await pool.query(
    "select operations from genie_events where owner=$1 and event_id=$2",
    [owner, event],
  );
  await pool.query(
    "update genie_events set phase='editing',operations=array[$3::uuid] where owner=$1 and event_id=$2",
    [owner, event, crypto.randomUUID()],
  );
  const held = crypto.randomUUID();
  const blocked = await turn("clear cart", undefined, held);
  expect(blocked.outcome).toBe("uncertain");
  expect(blocked.trace).toEqual(["view_cart"]);
  expect(blocked.recovery).toBeUndefined();
  expect((await submit()).outcome).toBe("uncertain");
  await pool.query(
    "update genie_events set operations=$3 where owner=$1 and event_id=$2",
    [owner, event, operations],
  );
  await restart(async () => {
    const resolved = await submit();
    expect(resolved.outcome).toBe("recovered");
    const stale = await turn("clear cart", undefined, held);
    expect(stale.trace).toEqual(["view_cart"]);
    expect(stale.cart.revision).toBe(completed.cart.revision);
  });
  await pool.query(
    "update cart_operations set result=null where owner=$1 and id=$2",
    [owner, operations[0]],
  );
  const missing = await submit();
  expect(missing.outcome).toBe("uncertain");
  expect(missing.recovery).toBeUndefined();
  expect(missing.trace).toEqual(["view_cart"]);
  expect(await orders()).toEqual([]);
});

async function selectDosa(
  { turn, ack }: Awaited<ReturnType<typeof customer>>,
  text: string,
  verb: "choose" | "option",
) {
  const menu = await turn(text);
  expect(menu.prompt?.kind, menu.text).toBe("choice");
  expect(menu.cart).toBeNull();
  const index = menu.options.findIndex(
    (o: { name: string; restaurant: string }) =>
      o.name === "Mysore Masala Dosa" && o.restaurant === "Chaat Hub 1",
  );
  expect(index).toBeGreaterThanOrEqual(0);
  await ack(menu).expect(200);
  return turn(verb + " " + (index + 1), menu.prompt.id);
}

test.each([2000, 2000.01])(
  "G2 named dishes, combined limits and ₹%s checkout after a lost response",
  async (total) => {
    const session = await customer(true);
    const { turn, ack, owner, orders } = session;
    // Same basket on either side of the one-paise boundary.
    await pool.query("update dishes set price=331.40 where id='D0005'");
    if (total > 2000)
      await pool.query("update dishes set price=343.01 where id='D0001'");
    const first = await selectDosa(
      session,
      "add Mysore Masala Dosa from Chaat Hub 1 under ₹400 within 40 minutes",
      "choose",
    );
    expect(first.cart?.items[0].name, first.text).toBe("Mysore Masala Dosa");
    const offer = await turn(
      "add 5 Idli Sambar from Chaat Hub 1 up to ₹2100 within 60 minutes",
      first.prompt?.id,
    );
    expect(offer.prompt?.kind, offer.text).toBe("revision");
    expect(offer.revision_terms.changes).toMatchObject({
      budget: { amount: 2100 },
      delivery: { minutes: 60 },
    });
    expect(offer.revision_terms.quote).toMatchObject({
      dish_name: "Idli Sambar",
      quantity: 5,
      basket_total: total,
    });
    await ack(offer).expect(200);
    const reviewed = await turn("yes please", offer.prompt.id);
    expect(reviewed.prompt?.kind, reviewed.text).toBe("confirm");
    expect(reviewed.trace).not.toContain("place_order");
    expect(reviewed.preview.requires_additional_approval).toBe(total > 2000);
    expect(reviewed.preview.cart.total).toBe(total);
    const confirmation = reviewed.preview.confirmation_id;
    const approval = async () =>
      (
        await pool.query(
          "select preview,provenance,total::int from approvals where owner=$1",
          [owner],
        )
      ).rows;
    expect(await approval()).toEqual([]);
    expect(await orders()).toEqual([]);
    const initial = crypto.randomUUID();
    let decision = reviewed;
    if (total > 2000) {
      decision = await turn("place it", reviewed.prompt.id, initial);
      expect(decision.prompt?.kind).toBe("extra");
      expect(decision.prompt.id).not.toBe(reviewed.prompt.id);
      expect(decision.text).toContain("₹2000.01");
      expect(await orders()).toEqual([]);
      expect(await approval()).toEqual([]);
    }
    const event = crypto.randomUUID();
    const real = globalThis.fetch;
    let lost = 0;
    globalThis.fetch = async (input, init) => {
      const response = await real(input, init);
      if (
        typeof init?.body === "string" &&
        JSON.parse(init.body).params?.name === "place_order"
      ) {
        await response.text();
        lost++;
        throw Error("G2 lost placement response");
      }
      return response;
    };
    try {
      await turn("confirm", decision.prompt.id, event);
    } finally {
      globalThis.fetch = real;
    }
    expect(lost).toBe(1);
    const stored = await orders();
    expect(stored).toHaveLength(1);
    expect(stored[0].confirmation).toBe(confirmation);
    const replay = await turn("confirm", decision.prompt.id, event);
    expect(replay.order?.order_id).toBe(stored[0].id);
    expect(replay.trace).not.toContain("place_order");
    expect((await turn("yes", decision.prompt.id)).trace).not.toContain(
      "place_order",
    );
    expect(await orders()).toEqual(stored);
    expect(await approval()).toEqual(
      total > 2000
        ? [{ preview: confirmation, provenance: "genie", total: 200001 }]
        : [],
    );
    const events = (
      await pool.query(
        "select event_id,consumed_prompt,reply_kind,phase from genie_events where owner=$1 and confirmation=$2 order by reply_kind",
        [owner, confirmation],
      )
    ).rows;
    expect(events).toEqual([
      {
        event_id: total > 2000 ? initial : event,
        consumed_prompt: reviewed.prompt.id,
        reply_kind: "confirm",
        phase: "done",
      },
      ...(total > 2000
        ? [
            {
              event_id: event,
              consumed_prompt: decision.prompt.id,
              reply_kind: "extra",
              phase: "done",
            },
          ]
        : []),
    ]);
  },
);

test.each(["price", "address", "conditional reply"])(
  "G2 %s between high-value checkout replies cannot approve or place",
  async (change) => {
    const session = await customer(true);
    const { owner, turn, orders } = session;
    const review = await selectDosa(
      session,
      "order 6 Mysore Masala Dosa from Chaat Hub 1",
      "option",
    );
    expect(review.preview?.cart.total, review.text).toBe(2058);
    const extra = await turn("yes please", review.prompt.id);
    expect(extra.prompt.kind).toBe("extra");
    if (change === "price")
      await pool.query("update dishes set price=333 where id='D0001'");
    if (change === "address") await edit(owner, { address: "Another street" });
    const reply = await turn(
      change === "conditional reply"
        ? "haan, par abhi order mat karna"
        : "confirm",
      extra.prompt.id,
    );
    expect(reply.trace).not.toContain("place_order");
    expect(reply.order).toBeUndefined();
    expect(
      (await pool.query("select 1 from approvals where owner=$1", [owner]))
        .rowCount,
    ).toBe(0);
    expect(await orders()).toEqual([]);
    if (change !== "conditional reply") {
      expect(reply.text).toMatch(/fresh preview/i);
      const fresh = await turn("preview my cart");
      expect(fresh.preview?.confirmation_id, fresh.text).toBeTruthy();
      expect(fresh.preview.confirmation_id).not.toBe(
        review.preview.confirmation_id,
      );
      expect(fresh.preview.requires_additional_approval).toBe(
        change === "address",
      );
      expect(fresh.preview.cart.total).toBe(change === "address" ? 2058 : 1998);
    }
  },
);

test.each(["restart", "legacy", "external", "changed menu"] as const)(
  "DR4 displayed subset after %s",
  async (variant) => {
    const { turn, ack, orders, post, owner, restart } = await customer();
    const first = await turn("Show me Kadai Paneer under ₹300");
    await ack(first).expect(200);
    if (variant === "external")
      await post("/api/commerce/add_to_cart")
        .send({ dish_id: "D0601" })
        .expect(200);
    if (variant === "legacy")
      await pool.query(
        "update conversations set state=state #- '{pending,offer_id}' where owner=$1",
        [owner],
      );
    if (variant === "changed menu")
      await pool.query("update dishes set price=301 where id='D0604'");
    await restart(async () => {
      const next = await turn("Only the ones that arrive within 30 minutes");
      if (variant === "restart" || variant === "changed menu") {
        expect(next.options.map((o: any) => o.dish_id)).toEqual(
          variant === "restart" ? ["D0604", "D0618"] : ["D0618"],
        );
        expect(next.offer_id).not.toBe(first.offer_id);
        expect(next.cart).toBeNull();
      } else {
        expect(next.outcome).toBe("stale");
        expect(next.options).toBeUndefined();
        if (variant === "external") expect(next.cart.items[0].quantity).toBe(1);
      }
      expect(next.trace).not.toContain("add_to_cart");
      expect(next.preview).toBeUndefined();
    });
    expect(await orders()).toHaveLength(0);
  },
);

test("DR4 a pending diner answer never selects a superseded list", async () => {
  const { turn, ack, orders } = await customer();
  const first = await turn("Show me Kadai Paneer under ₹300");
  await ack(first).expect(200);
  const question = await turn("My friend is allergic to peanuts.");
  const follow = await turn("Only those within 30 minutes");
  expect(follow.prompt?.kind).toBe("exclusion");
  const answer = await turn("yes", follow.prompt.id);
  expect(question.prompt.kind).toBe("exclusion");
  expect(answer.cart).toBeNull();
  expect(answer.trace).not.toContain("add_to_cart");
  expect((await turn("choose 1", first.prompt.id)).outcome).toBe("stale");
  expect(await orders()).toHaveLength(0);
});

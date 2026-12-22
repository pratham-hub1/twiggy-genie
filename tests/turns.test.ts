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
import { app } from "../server/app.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { scripted, stream } from "./provider.js";
import { base } from "./helpers.js";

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

async function customer() {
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
  const post = (path: string) =>
    request(handler).post(path).set("Cookie", cookie).set("Origin", origin);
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
  return { owner, post, turn, ack, orders, restart };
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
    const ids = await conn.query(
      "select event_id from genie_events where owner=$1",
      [owner],
    );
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

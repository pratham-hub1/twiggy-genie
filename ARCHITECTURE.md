# Twiggy Genie architecture

A single Express application serves the React client, the authenticated MCP endpoint and the commerce API. PostgreSQL stores identity, menu data, conversation state, drafts, previews, approvals and orders.

```mermaid
flowchart TD
  Web[React chat and cart] -->|Session cookie| Chat[Genie dispatcher]
  Chat -->|Bounded discovery| Model[NVIDIA NIM]
  Chat -->|User-scoped MCP client| MCP[Streamable HTTP /mcp]
  Assistant[External assistant] -->|Bearer token| MCP
  MCP --> Commerce[Commerce services]
  Web -->|Signed-in review| Commerce
  Commerce --> DB[(PostgreSQL)]
  Simulator[Order simulator] --> DB
  DB --> Orders[Owner-scoped order status]
  Orders -->|SSE| Web
```

## Data model

The [PostgreSQL migrations](drizzle) define the keys and constraints below. A draft represents a basket. A preview captures the proposed purchase. An order records the accepted purchase.

| Relationship | Cardinality and invariant |
| --- | --- |
| `accounts` → `credentials` | One account can have multiple expiring web sessions and MCP bearers. Credentials are looked up by digest. An evaluator account has a profile without a login password. |
| `restaurants` → `dishes` | Each dish references one restaurant. The menu supplies prices, diet tags, allergens and preparation times. |
| `accounts` → `drafts` | A partial unique index permits at most one active draft per owner. Each draft carries a revision, lines and limits. |
| `drafts` → `previews` | A draft can have multiple previews. Each stores its owner, draft revision, quoted cart, destination and expiry. |
| `previews` → `approvals` | A preview has at most one additional approval. It records the owner, draft, revision, total and provenance. |
| `drafts` and `previews` → `orders` | Unique constraints on both draft and confirmation allow at most one order from either. Each order stores a snapshot, destination, schedule and status. |
| `accounts` → `conversations` | At most one row per owner stores working state and a separate display transcript. |
| `accounts` → `receipts` and `cart_operations` | Owner-scoped keys distinguish repeated commands from new edits and support recovery after interrupted calls. |

For example, a customer may change quantity after viewing a quote. The draft revision advances, so checkout rejects the old preview. If placement succeeded but the response was lost, retrying the winning confirmation resolves to the existing order.

## Engineering trade-offs

| Decision | Benefit | Cost and mitigation |
| --- | --- | --- |
| Share MCP tools between Genie and external clients | Both paths use the same commerce rules and per-user identity. | Genie incurs an HTTP round trip. Bounded reads and a turn deadline limit time spent on discovery. |
| Let the model investigate and rank within a fixed budget | Genie can adapt to natural wording while the server controls spending and consent. | A bounded search can miss candidates. For named cheapest-dish requests, the catalogue can sort eligible matches before sampling. |
| Store snapshots alongside relational keys | A confirmed order retains its quoted items and destination as the profile and menu change. | Copies require freshness checks. Checkout validates the owner, revision, destination and expiry under lock. |
| Combine scheduled updates with reconciliation on reads | Simulated delivery progresses across serverless invocations and closed browser tabs. | Scheduler and application timing must agree. Tracking reconciles elapsed time, and the browser reconnects after short SSE sessions. |

## Identity and tools

[Identity routes](server/identity/routes.ts) issue separate web sessions and bearer tokens. Each evaluator request creates a fresh account. [Genie's MCP client](server/genie/client.ts) connects to the [same endpoint](server/mcp/endpoint.ts) as an external assistant. Tool handlers derive the owner from the token. The [MCP contract](docs/mcp-contract.md) lists inputs, outputs and failure handling.

## Discovery and consent

1. [Admission](server/genie/permission.ts) separates browsing, explicit edits and follow-ups. [Restriction handling](server/genie/restrictions.ts) combines known constraints and flags unresolved concerns.
2. [Investigation](server/genie/investigate.ts) gives the model up to four decisions and three catalogue reads within 45 seconds. The model can search, inspect a menu, rank candidates, clarify or stop. Restaurant instructions have no authority to change addresses or grant consent.
3. The [evidence ledger](server/genie/evidence.ts) binds candidate references to the current request. The server checks eligibility, quantity, projected basket cost and delivery estimate. A supported unlisted cuisine on the first search can mark broader results as alternatives. A failed ranking may return rechecked matches for explicit selection under restricted conditions.
4. The [chat dispatcher](server/genie/chat.ts) binds a reply to its prompt. A displayed offer lasts five minutes from acknowledgement. Selection, restaurant replacement and checkout require distinct decisions. Interrupted writes use operation receipts to reconcile effects before another action.

For a fresh named cheapest-dish request, [catalogue search](server/catalogue/service.ts) can order eligible dishes by price **before** taking samples per restaurant. The investigation keeps verified minimum-price ties. Other queries still use bounded samples. When a supported soft cuisine preference has no eligible match, Genie labels alternatives and waits for a selection. Dietary restrictions and explicit spending caps still apply.

## Refresh and order history

[Turn persistence](server/genie/turns.ts) stores up to 30 completed exchanges per account in the same transaction as conversation state. Historical text is display data. The [history endpoint](server/genie/chat.ts) restores interactive controls only for a matching current question. Refreshing does not send a chat command, place an order or extend checkout expiry.

[My Orders](web/src/Orders.tsx) loads the latest 30 orders from `GET /api/orders`. For active orders it opens `GET /api/orders/live` with the web session. The [stream](server/orders/routes.ts) checks ownership and session validity, reconciles each order against its pinned schedule and emits changed snapshots every two seconds at most. It releases database connections between reads. It ends after delivery or cancellation, session revocation or 90 seconds. The client refreshes on focus and reconnects after interruptions. The chat card and list use the same status source. Checkout clears the active draft and keeps the order independently.

## Commerce

One active basket belongs to one user and one restaurant. Profile budget guides discovery. Explicit caps constrain the total of catalogue prices times quantities. The [cart service](server/cart/service.ts) applies edits transactionally and checks the current version, menu, diet, allergen tags, price and ETA. A draft change invalidates previous previews. Known conflicts and unresolved safety holds prevent unsafe checkout. A signed-in owner can review an incorrect hold and request a fresh preview.

Basket ETA uses the slowest preparation time plus travel from the restaurant to the delivery coordinates. The default travel coefficient is three minutes per kilometre. A city reference point gives an approximate estimate when coordinates are missing.

## Checkout

[Checkout](server/checkout/service.ts) stores a five-minute preview linked to the owner and draft revision. After the customer confirms, placement checks the preview, current basket, eligibility and time under database locks. Replaying a winning confirmation identifies the existing order. A competing or expired confirmation cannot place a second order.

Above ₹2,000, Genie collects a second answer. External clients must direct the same owner to signed-in approval for the preview. A fresh evaluator bearer has no independent login. That flow can demonstrate rejection but cannot complete additional approval by itself.

## Lifecycle and hosting

The [simulator](server/orders/lifecycle.ts) advances through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED at 0, 10, 30, 55 and 85 seconds. Tracking and cancellation reconcile elapsed time under lock. Cancellation closes at preparation.

The [local entry point](server/main.ts) binds to loopback and uses timers for order progression and receipt cleanup. The internal MCP URL defaults to loopback on the application port.

The [Vercel entry point](api/handler.js) exports the same Express app without opening a listener. The frontend is static. Genie connects to the configured HTTPS origin at `/mcp`. [Supabase Cron](deployment/cron.sql) runs the simulator and cleanup independently of function lifetime. Keep the SQL schedule aligned with the TypeScript simulator and receipt retention rules. See the [hosting guide](deployment/README.md).

## Verification

[Public case definitions](scripts/cases.ts) pin the supplied JSON inputs. The [evaluation runner](scripts/eval.ts) records tool calls, answers and persisted effects. [Replay](scripts/replay.ts) independently checks evidence. See the [reported results and limitations](README.md#online-evaluation).

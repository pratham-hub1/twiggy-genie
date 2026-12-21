# Twiggy Genie Implementation Plan

> **Archived baseline.** The original instructions, future tense and unchecked boxes below preserve the pre-implementation plan. For actual local results see [baseline evidence](../../local-verification.md). Use the [revised plan](2026-12-21-genie-investigation.md) and [current decisions](../../../Notebook.md#current-status) for subsequent work.

> **For agentic workers:** Use superpowers:executing-plans for native execution, or superpowers:subagent-driven-development if that execution mode is explicitly selected. Each task has a verification checkpoint. This is the final reviewed plan. The user asked to pause here. Wait for explicit authorization before creating the repository, writing product code, or deploying.

**Goal** — Deliver a live food ordering journey from search to tracking or cancellation through Genie and the same authenticated MCP tools used by external assistants.

**Architecture** — One Express application serves REST, remote MCP, and the React production bundle. Commerce services own all durable state and placement rules in Postgres. Genie translates authenticated chat turns into MCP calls and renders their authoritative results.

**Tech stack** — TypeScript, Express, React/Vite, PostgreSQL/Drizzle, and the official MCP TypeScript SDK. Vitest is the proposed test runner. Genie's provider is server-configured. NIM is the local candidate and the live provider remains open.

**Spec** — [Notebook](../../../Notebook.md), [architecture](../../../ARCHITECTURE.md), [MCP contract](../../mcp-contract.md), [checkout](../../checkout.md), [workflow proofs](../../workflow-proofs.md), [edge cases](../../edge-cases.md), and [visual walkthrough and runtime verification](../../workflow-walkthrough.md#verification-requiring-implementation-or-live-access).

## Global constraints

- Public GitHub repository after the brief unlocks. Start only with explicit authorization. Respect the ₹0 out-of-pocket budget at local and live stages.
- Preserve the supplied restaurant, dish, and intent IDs. Keep eval fixtures unchanged and explain mismatches.
- Serve `/mcp` with Streamable HTTP and per-user bearer auth. Implement the eight required tool names and additional `update_cart`. Keep `POST /api/eval/token` compatible with the published profile and response.
- Store active order constraints with the draft. One restaurant per nonempty draft. Draft identity and revision protect against stale writes and approval reuse.
- Use integer paise and one authoritative total. Explicit user budget and ETA limits apply to the current request. Profile default budget is a recommendation input.
- Check preview expiry five minutes after issuance against fresh server time after required locks. Use one transaction for current eligibility, approval, source draft finalization, and order creation. A worse ETA requires a new preview.
- Extra approval applies only above ₹2,000. The direct MCP token cannot mint that approval. The approval page uses a separate same-owner authenticated web session.
- At least 25 supplied intents must run end to end. Mandatory live behavior, README evidence, architecture, and the walkthrough must all be checked before submission.

## File map

These are proposed paths in the future repository. The existing Markdown specs stay canonical for behavior.

| Path | Responsibility |
| --- | --- |
| `package.json`, `tsconfig.json`, `vite.config.ts`, `.env.example` | Reproducible scripts, TypeScript, React build and local proxy, and documented required configuration without secret values. |
| `server/app.ts`, `server/main.ts`, `server/db/schema.ts`, `server/db/client.ts`, `drizzle/` | Compose adapters and services. Separate an importable application from the runtime listener. Define, migrate, and connect persistent storage. |
| `server/identity/{routes,service}.ts`, `server/catalogue/{seed,service,eta}.ts` | Account sessions, bearer credentials, evaluator profile creation, dataset import, filtering, and ETA. |
| `server/cart/{service,policy}.ts`, `server/checkout/{service,approval}.ts`, `server/orders/{service,lifecycle}.ts` | Domain transitions and eligibility. Entry-point adapters do not write around these services. |
| `server/mcp/{endpoint,tools}.ts`, `server/genie/{chat,provider}.ts` | Shared MCP tool adapter, chat state and confirmation gating, and configurable model integration. |
| `web/src/{App,Chat,Cart,Profile,Approval}.tsx` | Chat and cart presentation, sign-in/profile and confirmation interactions, and the high-value approval page. |
| `tests/{identity,catalogue,cart,checkout,orders,mcp,genie,evals}.test.ts` | Unit and integration fixtures, covering Postgres behavior and normal entry points. |
| `scripts/eval.ts`, `README.md` | Run the original intents, report evidence, and reproduce the submission locally and on the live host. |

## Implementation defaults

- **ETA.** Compute Haversine distance with a spherical radius of 6,371 km. Set `travel_minutes = 3 × distance_km` and `ETA = ceil(max(item_prep_minutes) + travel_minutes)`. The 3 minutes/km factor is configurable and expresses a simulation assumption. Compare the same canonical duration and arrival logic everywhere, and label city-reference estimates approximate.
- **City references.** Take the arithmetic mean of the supplied restaurant latitudes and longitudes grouped by city, rounded to five decimals. Input inspection observed Bengaluru `12.96801, 77.58710`, Chennai `13.06893, 80.27467`, Delhi `28.62248, 77.21457`, Hyderabad `17.38923, 78.48036`, Mumbai `19.05897, 72.87822`, and Pune `18.51159, 73.87447`. Generate these deterministically from the seed records. Use the supported city reference for both eval profiles and ordinary profiles without a confirmed delivery position. Accept optional user-confirmed coordinates associated with the profile's current address, and validate coordinate ranges. Clear stale coordinates on address or city edit.
- **Simulator.** Start with cumulative delays of 0, 10, 30, 55, and 85 seconds from placement for `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, and `DELIVERED`. Store or pin the applied schedule per order so restart or config changes do not move old milestones. Make delays configurable and use a controlled clock in tests. Label the accelerated timeline in Genie tracking, MCP order results, and README. Keep the distance-based ETA as the checkout estimate.
- **Transaction discipline.** Start with Postgres transactions, an owner anchor for creation of the active draft, one active draft per owner enforced by a partial unique index, and a unique non-null source draft on orders. Lock in a consistent sequence: owner and profile, draft, restaurant and affected dishes in ID order, then preview or approval records when present. Read `clock_timestamp()` once after lock acquisition to get the fresh placement decision time. API or model calls stay outside the transaction. [PostgreSQL clock semantics](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT)
- **Request limits.** Use an initial 64 KiB limit for JSON request bodies and the per-field bounds in the MCP contract. Retain successful keyed add receipts for 24 hours. Reject duplicate-key payload changes within that window. After a timeout outside the supported retry window, clients refresh the cart before deciding whether to submit a new add.
- **Deployment decisions.** Hosting and the public model remain open until the live stage. The expected high-value evaluator completion path also remains open. A direct eval bearer call without separate approval still returns approval required.

## Review focus

| Failure case | Owning task and exact expected outcome |
| --- | --- |
| Lost add response followed by a retry after the draft closes | Task 3 and Task 5. A matching keyed retry cannot add to the successor draft. |
| Partial removal after a cap drops below the current cart | Task 3. The intermediate total can fall and remain ineligible. An old preview cannot place. |
| Price or closure changes, or expiry occurs while waiting on a lock | Task 4. A stale or expired placement commits zero orders. |
| Two different previews of one draft are submitted concurrently | Task 4 and Task 5. Exactly one order row. Only replaying the winning ID reports the order for the owner. The losing preview gets `DRAFT_ALREADY_FINALIZED`. |
| Earlier Genie approval is replayed into a new preview, or direct MCP attempts a high-value order | Task 4 and Task 6. Neither path creates an order without the current qualifying approval. |

## Tasks and checkpoints

The commands below are planned script interfaces. Create the scripts when their tasks land. Test commands and pass expectations are future checks. Run database integration tests against an isolated test database, never the demo database.

### 1. Scaffold identity and evaluator tokens

**Files** — Project config, `server/app.ts`, `server/main.ts`, `server/db/*`, `server/identity/*`, and `tests/identity.test.ts`.

**Interface** — Identity resolves `authenticateBearer(token) → Principal | failure` and `authenticateWebSession(cookie) → WebPrincipal | failure`. Use `POST /api/auth/signup` and `POST /api/auth/login` for email/password accounts. A successful login establishes a protected web session. Use `GET /api/profile` and `PATCH /api/profile` for the signed-in user's profile. `POST /api/auth/mcp-token` is a protected web-session action that issues an external MCP token for that user. Genie uses internal issuance for the same owner. `POST /api/eval/token` remains a separate route and returns exactly `{token}`.

- [ ] Once implementation is authorized, create the public repo after brief unlock and scaffold the Node/TypeScript and Vite build. Add `dev`, `build`, `typecheck`, `test`, `db:migrate`, and `db:seed` scripts as their dependencies land. Verify the runtime and module boundaries build.
- [ ] Specify tests for ordinary signup and login, protected profile access, and an external MCP token issued to the signed-in owner. Also cover fresh users with identical eval payloads, all four diet values, invalid credentials, and no exchange from an eval/MCP bearer into web approval authority.
- [ ] Implement migrations and identity with an established password-hashing library and server-issued opaque credentials. Store only verifiable credential representations and keep secrets out of tool results and logs.
- [ ] Implement and test authenticated profile read/write for address, city, diet, allergens, and budget, including optional coordinates tied to the current delivery address. Check that an address change without a newly confirmed coordinate returns to the approximate city fallback.
- [ ] Verify `npm run test -- tests/identity.test.ts`. Both fresh tokens work for distinct users. Invalid or foreign identities never acquire web approval authority.

### 2. Seed the catalogue and implement search plus ETA

**Files** — `server/catalogue/seed.ts`, `server/catalogue/service.ts`, `server/catalogue/eta.ts`, catalogue schema/migration, `tests/catalogue.test.ts`.

**Interface** — `searchRestaurants(principal, filters) → SearchResult`, `getMenu(principal, restaurantId) → MenuResult`, and `estimateEta(restaurant, destination, items, decisionTime) → Eta | unavailable`. Search, cart, and checkout share that estimator.

- [ ] Test 120 restaurants and 3,000 dishes, stable sample IDs and relationships, repeat import, and failed import leaving no partial catalogue. Preserve the 430 level-0 dishes present in both source formats. Verify `get_menu` can serialize a level-0 dish and a maximum-spice filter of zero can return it.
- [ ] Implement the seed as a validated transaction. Search must return a witness dish meeting the whole filter conjunction. Test a cheap unsafe dish plus an expensive safe dish to rule out false matches.
- [ ] Implement the approved maximum-prep model and reviewed numeric defaults. Test zero distance, rounding above a minute boundary, strict vs inclusive equality, fixed deadlines, city reference flags, and missing destination. At 25 minutes exactly, “under 25” fails and “up to 25” passes.
- [ ] Verify `npm run test -- tests/catalogue.test.ts`. A closed restaurant may be viewed without becoming an orderable search result.

### 3. Implement versioned carts and eligibility

**Files** — `server/cart/{service,policy}.ts`, cart/draft and add-receipt migrations, `tests/cart.test.ts`.

**Interface** — `viewCart(principal) → Cart | null`, `addToCart(principal, command) → Result<Cart>`, `updateCart(principal, command) → Result<Cart | null>`, and `evaluateCart(draft, profile, catalogue, decisionTime) → Eligibility`. Commerce receives explicit typed constraints, current authenticated identity, and an optional add precondition.

- [ ] Test a ₹160 line under a ₹300 cap, then quantity two rejected with total and revision preserved. Test cap lowered to ₹250 on a ₹600 cart, then reductions to ₹400 and ₹200. Only the last state can become eligible. Include removal of the last line versus explicit clear.
- [ ] Implement ownership-scoped draft writes, guarded by draft ID and revision where required. Keep constraints across omitted fields. Allow explicit revisions to invalidate earlier previews without removing items. Reject unsafe additions, unverified allergen restrictions, and invalid swaps. Apply a confirmed restaurant switch atomically.
- [ ] Test same-named dishes with different IDs, different-restaurant switches, diet/allergen intersections, an unrecognized exclusion, a foreign line ID, and a stale cart revision. Check that equivalent `peanuts` and `peanut` forms block the same dish. Increase the quantity after a newly declared allergen makes an existing line unsafe. Verify rejection, no state change, and a permitted reduction or removal.
- [ ] Implement optional add idempotency and preconditions. Store the 24-hour receipt atomically with the cart edit. Test identical retry, conflicting reuse, and a late request for an old draft after clear or successful finalize. Publish retry expiry and test the body-size limit before enabling the public endpoint.
- [ ] Verify `npm run test -- tests/cart.test.ts`. Check both error results and exact stored state after rejection.

### 4. Implement checkout, independent approval, and order lifecycle

**Files** — `server/checkout/{service,approval}.ts`, `server/orders/{service,lifecycle}.ts`, preview, approval, and order migrations, `tests/checkout.test.ts`, `tests/orders.test.ts`.

**Interface** — `previewOrder(principal, expectedCart?) → Result<Preview>`, `placeOrder(principal, confirmationId) → Result<Order>`, `recordApproval(webPrincipal, previewId, userAction) → Result<Approval>`, `trackOrder(principal, orderId) → Result<Order>`, and `cancelOrder(principal, orderId) → Result<Order>`.

- [ ] Test preview unchanged, stale revision, changed unit price at the same total, closed restaurant, profile changes, and excess ETA. Test 28-minute preview changing to 29 with a 30-minute cap. It requires renewed review. Test 33 with that cap. It requires a different option or revised limit.
- [ ] Implement the placement conjunction from the workflow proof. Lock authoritative records before reading the decision timestamp. Freeze order content and finalize the draft atomically. Compare stable quote facts separately from the reviewed duration.
- [ ] Use two independent database connections to check order count when preview IDs race on one draft. Replay the winning ID as its owner and try the losing or older preview. When a call waits past expiry, assert rejection. When the locked decision occurs before expiry and commit visibility occurs after, assert placement with the approved decision timestamp. Execute profile or catalogue writes through the same storage rules in concurrency fixtures.
- [ ] Implement high-value approval with a no-side-effect page read and an explicit protected same-owner web action. Bound approval by preview identity, revision, quote, and expiry. Test ₹2,000 and ₹2,000.01, a bearer-only client, wrong-owner web session, duplicate approval, and changed draft after valid approval.
- [ ] Implement the timestamp-driven simulator and atomic cancellation boundary. At a fresh locked time `t`, reconcile all milestones with `scheduled_at <= t` before track or cancel. Use the effective milestone timestamp as `status_updated_at`, and the actual decision timestamp for cancellation. Test an unadvanced row at its preparation cutoff, cancellation just before the cutoff, and restart recovery. A denied cancel can report reconciled progress but cannot cancel.
- [ ] Verify `npm run test -- tests/checkout.test.ts tests/orders.test.ts`. In the database, no denied case adds an order and concurrent same-draft placement adds at most one.

### 5. Expose and verify the shared MCP boundary

**Files** — `server/mcp/{endpoint,tools}.ts`, app route wiring, `tests/mcp.test.ts`, and README test-token instructions.

**Interface** — Advertise the eight required tool names and `update_cart` with typed schemas. Map service outcomes to the documented success or error envelope. The adapter passes the verified principal and preserves omitted constraints and explicit revisions.

- [ ] Test bearer authentication, discovery, invalid arguments, typed tool failures, and unmodified basic caller inputs for `get_menu`, `add_to_cart`, `preview_order`, and `place_order`.
- [ ] Run the [judge-compatibility smoke path](../../mcp-contract.md#judge-compatibility) using only the published eval token request and the eight required tools, without extra mutation fields, a web session, or any Genie credentials. Check that `update_cart` is discoverable without being a prerequisite.
- [ ] Wire the SDK's Streamable HTTP transport at `/mcp`. Apply Origin validation and bounded request controls. Keep the evaluator endpoint field contract unchanged.
- [ ] Run a real local MCP client from a fresh token through search, add, preview, place, track, and cancel. Verify staleness across separate clients and a direct high-value bearer-only denial. Confirm `ALREADY_PLACED` is a typed result for an existing order, never a successful new placement.
- [ ] Verify `npm run test -- tests/mcp.test.ts`, then record the Inspector or other real-client transcript. Record any wire correction required by observed interoperability.

### 6. Connect Genie and the web approval experience

**Files** — `server/genie/{chat,provider}.ts`, `web/src/{App,Chat,Cart,Profile,Approval}.tsx`, `tests/genie.test.ts`.

**Interface** — The signed-in browser sends authenticated user turns to Genie. Chat emits streamed text, tool progress, and authoritative cart or order results. Pending confirmation state associates each accepted user event with the preview shown to that user.

- [ ] Test “make it two” with and without a known target, less-spicy swaps, updated budget/ETA constraints, and user-confirmed restaurant switches. Verify one clarification for an ambiguous reference and no mutation meanwhile. Test a failed first add: retain the request limits in conversation state until a successful initial add persists them in the draft.
- [ ] Wire the server-side configurable provider and same-user MCP client. Gate proposed placement calls in the trusted dispatcher. Issue a second high-value prompt only after accepting the first matching user event. The next event must match that second prompt and the same preview. On that event, persist matching Commerce approval through the web-authorized service before calling MCP placement. Test two rapid affirmative replies to the first prompt, a replayed event, a late reply to a superseded preview, and a failed approval write. Keep the Commerce approval writer outside the model's tool set.
- [ ] Render the preview, live cart, streaming replies, and tool trace. Render the saved destination using an owner-authorized first-party read of the exact preview, and keep the street address and coordinates out of model payloads and tool traces. Test a late stale cart read, duplicate or stale “yes,” injected restaurant data, and a model stream failure after a tool call. Reconcile with Commerce and show order success only when persisted state or typed placement recovery supports it.
- [ ] Verify `npm run test -- tests/genie.test.ts` and a local manual user journey with the configured provider. Ordinary and high-value flows must exercise their respective approval gates.

### 7. Evals, live verification, and submission

**Files** — `scripts/eval.ts`, `tests/evals.test.ts`, README, and the approved deployment configuration.

**Interface** — `npm run eval` consumes the original `intents.json` and emits results with case ID, observed outcome, pass/fail or fixture mismatch, violations, tool count, end-to-end latency, and provider token usage/cost where measurable.

- [ ] Specify outcome rules per supplied `expect` flags. Distinguish safe refusal, clarification, and confirmed ordering. Keep fixture mismatches visible, including the Paneer Biryani and Spice House cases, and separately exercise those mechanisms with valid catalogue records.
- [ ] Run at least 25 original intents end to end through Genie and its MCP tools. Report denominator, task success, constraint violations, average tool calls, latency, and cost. Keep retry and fixture policy reproducible. Report an unavailable metric explicitly if the provider cannot supply the measurement.
- [ ] Confirm authorized ₹0 hosting and model access. Verify a fresh tester token and real-client order journey on the submitted URL after idle. Verify the signed-in high-value approval flow and report evaluator-token compatibility based on observed evidence. Never loosen the approval boundary to pass a guessed evaluator path.
- [ ] Verify `npm run typecheck`, `npm run build`, `npm run test`, and `npm run eval`. Check the public repository creation timing, README and live link, evidence for all mandatory requirements, and one real eval failure explained for the walkthrough.

## Completion evidence

Record source revision, environment, exact command or client steps, expected and observed result, and any remaining gap for each milestone. M1 is covered by Tasks 1, 5, and 6. M2 is covered by Tasks 2–4. M3 is covered by Task 5 and the live checks. M4 and G1 are covered by Task 6. M5 spans the eligibility, checkout, MCP, and Genie tasks. M6 and the live submission are covered by Task 7. The plan provides the tests to perform. It records no product test results yet.

## Final documentation review

Reviewed the official brief, architecture, checkout rules, workflow proofs, wire contract, and task dependencies in this plan. Verify Commerce and MCP locally before connecting Genie. Repeat the MCP client flow on the live host during submission checks. The proof obligations and responsible tasks are linked above. Hosting, live model access, judge-specific wire assumptions, and successful high-value approval for an eval-token identity remain release verification items. No implementation or deployment action is authorized by this review.

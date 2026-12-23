# Twiggy Genie architecture

Local architecture including [Task 8 development checks](docs/local-verification.md#task-8-in-progress). The [Notebook](Notebook.md) records decisions. The [approved design](docs/superpowers/specs/2026-12-21-genie-investigation-design.md) describes the intended integrated system. See the [plan](docs/superpowers/plans/2026-12-21-genie-investigation.md), [verification matrix](docs/correctness-plan.md#verification-matrix), [walkthrough](docs/workflow-walkthrough.md), [conditional proofs](docs/workflow-proofs.md) and [local setup](README.md#local-setup).

## Deployment and request paths

Twiggy runs as one deployable TypeScript application. Express serves the API, the MCP endpoint, and the React/Vite production bundle. PostgreSQL accessed through Drizzle holds durable state. The project uses the official MCP TypeScript SDK. Genie uses a server-configured provider, model ID, endpoint, and credential. Local provider trials, the live model, and ₹0 hosting are separate choices.

```mermaid
flowchart LR
  Visitor["Twiggy user"] --> UI["React/Vite chat and live cart"]
  Visitor --> Approval["Twiggy sign-in and approval page"]
  External["External assistant / MCP Inspector"] --> MCP["Express /mcp"]
  UI --> Genie["Genie server / chat and confirmation"]
  Genie --> Interpreter["Trusted commands or offline discovery"]
  Genie -->|"Configured discovery"| Loop
  Harness["Scripted provider tests"] --> Loop["Bounded investigation"]
  Loop --> Script["Configured provider or local scripted test server"]
  Loop -->|"Search and menu only"| MCP
  Genie -->|"MCP client with user's token"| MCP
  Genie -.->|"After second reply, use signed-in authority"| Identity
  Approval --> Identity["Web identity and approval boundary"]
  MCP --> Commerce["Commerce services and domain rules"]
  Identity --> Commerce
  Commerce --> DB[("PostgreSQL")]
```

Genie and external clients take the same tool path for commerce actions. The Commerce API and web approval boundary are additional entry points to the same domain services. Tool output is projected into Genie chat and the cart panel. Only Commerce can commit a cart or order change.

## Integration boundary during Task 8

- [Signed-in chat](server/genie/chat.ts) resolves bound replies and explicit commands before routing discovery. Offline rules are the default. Configured discovery and swaps use streamed investigation. [Permission](server/genie/permission.ts) bounds what the user authorized. [Options](server/genie/options.ts), [evidence](server/genie/evidence.ts) and [relevance](server/genie/relevance.ts) support verified choices and projected basket terms. Both policies distinguish portions from option count. Ambiguous counts require clarification. A replacement cap commits with the accepted switch.
- [Investigation](server/genie/investigate.ts) runs through chat and has focused [tests](tests/investigate.test.ts). The five structured actions are search, menu, propose, clarify and stop. Only `search_restaurants` and `get_menu` are investigative reads. The loop allows four model attempts, three reads and one repair within those limits and a 30-second monotonic deadline. Each request allows 32 KiB serialized input and asks for at most 1,024 output tokens. Each response has an 8 KiB argument limit and 256 KiB stream limit. The [SDK client](server/genie/client.ts) counts up to ten MCP attempts including trusted calls. A proposed choice grants no permission to edit.
- [Guarded edits](docs/mcp-contract.md#optional-cart-guards) and owner-scoped operation receipts are available in Commerce. A destination revision detects address changes even at equal ETA. Registered edits require trusted evidence for selections. New guarded receipt details expire after 24 hours. Startup and periodic cleanup remove expired details while preserving legacy receipts.
- **Event and offer handling.** The signed-in handler claims events and consumes matching prompts before dispatch. Chat records owner-scoped operation references for edits and checks the exact winning confirmation for interrupted orders. Migrated conversations require `X-Genie-Version: 2` on chat requests. The header distinguishes old tabs and conveys no user authority. The browser displays terms before acknowledging the offer. Chat checks the selected menu again and passes the original approved terms, destination revision and deadline into Commerce.
- **Browser actions.** [Chat](web/src/Chat.tsx) renders the quote separately from the live draft. A choice includes the current prompt ID. Only a completed stream can supply a new action, receipt or approval card. A refresh ticket excludes responses from earlier reads. Preview controls require a current eligible basket with matching revision, lines, price and location basis, no slower ETA and a locally unexpired preview. Commerce checks again under lock. The typed command “preview order” and Review cart request review without authorizing purchase.

## Modules and responsibilities

| Module | Owns | Boundary contract |
| --- | --- | --- |
| **Identity** | Signup, login, sessions, MCP tokens, and fresh evaluator profiles. | Resolve credentials to one authenticated principal. Web approval authority is separate from an MCP bearer token. No caller-supplied owner ID replaces the authenticated principal. |
| **Catalogue and ETA** | Seeded restaurants and dishes, exact catalogue IDs, filtering, restaurant availability, and a shared distance-based ETA calculator. | Search returns dish-level witnesses for combined filters. Menu results represent availability and safety separately. City-reference estimates are explicitly marked approximate. |
| **Cart** | One active draft per user, one restaurant per nonempty draft, quantities, active constraints, and draft revision. | A write validates the proposed change and applies it atomically. Rejected changes leave the draft unchanged. Explicitly tightened limits can leave the existing items visible while blocking checkout. |
| **Checkout and approval** | Preview snapshots, 5-minute expiry, quote checks, and qualifying user approvals. | Create an order only for an eligible current draft and required approval. Above ₹2,000, a verified additional acknowledgement is required. Virtual checkout does not depend on a payment service. |
| **Orders and simulator** | Immutable order contents, current lifecycle status, cancellation, and replay lookup. | Exactly one order per successful draft finalization. Report replay success only for the winning confirmation ID. Apply due stages under the order lock before deciding whether cancellation is available. |
| **MCP adapter** | Streamable HTTP, typed tool inputs and results, and mapping domain failures into tool responses. | Preserve authenticated principal, options, and errors when calling Commerce. Return the authoritative result. [MCP contract](docs/mcp-contract.md) |
| **Genie orchestrator and web UI** | Conversation state, user confirmations, MCP client calls, streamed replies, and presentation of the live cart. | Detect whether context resolves an item reference, otherwise ask one question. An earlier reply or model-produced text cannot advance the current preview's confirmation state. |
| **Eval runner** | Replaying original intents, tracking outcomes and usage, and reporting rubric metrics. | Compare messages, tool outcomes, and persisted order state. Preserve original fixtures and report catalogue mismatches. Separate scenario conformance from measured language-model performance. |

The Commerce API includes identity and profile endpoints and restaurant, menu, cart, and order operations. The required `POST /api/eval/token` is a concrete contract. A signed-in user can issue a user-scoped MCP token for an external client. Genie's server obtains its own scoped credential for the same user and keeps it outside the browser and model context. Neither credential provides web approval authority. REST handlers and MCP handlers call the same services with the same validated values.

The normal profile form captures delivery address text and a supported city. It can also save a delivery coordinate the user explicitly confirms, for example from an optional device-location action. An address or city change discards the previous coordinate unless a new coordinate is confirmed for that address. Without confirmed coordinates, use the saved city's reference point and report an approximate ETA. The city-only evaluator profile uses the same approximate path. Free text is kept as the address and does not imply geocoding.

## Durable state and transaction boundaries

| Record | Identity and state retained |
| --- | --- |
| User and profile | Stable user ID, authentication identities, diet, declared allergens, default budget, and delivery location. Evaluator signup always allocates a fresh owner. |
| Restaurant and dish | Original dataset IDs and relationships, current availability and safe structured attributes. Search and display projections exclude uncontrolled descriptions from the agent-facing tool payload. |
| Draft and lines | Draft ID, owner, revision, restaurant, items, quantities, explicit order constraints, and active/finalized state. An empty draft may retain its limits until explicitly cleared. A successful actual change advances the revision. |
| Preview | Opaque confirmation ID mapped to owner, draft ID, draft revision, reviewed semantic quote, issue timestamp, and expiry. Compare stable reviewed facts such as item identities, quantities, price, restaurant, and fulfillment destination. Store the reviewed ETA duration separately from the moving arrival timestamp. |
| Approval | Owner, preview identity, draft revision, reviewed total, and authenticated approval provenance. The approval expires with its preview and cannot move to a new preview. |
| Order | Order ID, source draft ID, winning confirmation ID, owner, frozen items and prices, reviewed total and destination, pinned simulator milestones, and current simulator status. Order content and the mutable lifecycle state have separate responsibilities. |
| Cart operations | A registered edit binds the owner, operation ID, command and any private selection terms. A committed result is readable for 24 hours. A consumed key survives cleanup. Public keyed adds have their own retry rules. |
| Chat state | Bounded conversation context is separate from durable owner/event IDs and consumed prompts. Operation references point to Commerce receipts. Event records carry an input fingerprint, not raw chat. Pre-upgrade IDs already evicted cannot be reconstructed. |

**Local PostgreSQL approach.** Use a unique, non-null source draft identifier on orders. Serialize modifications to an existing draft through its row, and enforce one active draft per owner in storage. In the placement transaction, lock the draft for writing and hold compatible locks on the authoritative profile, restaurant, dish, and approval records read for the decision. Use a consistent lock order. Any separate record that can change eligibility must be covered by that policy or an equivalent demonstrated transaction strategy. Finalize the draft and insert the order together. Retry only a whole transaction known to have rolled back. Resolve ambiguous client timeouts using the same placement reference and persisted order. [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html) · [PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS)

Read fresh server time after obtaining the required locks. Use it for expiry, delivery-deadline checks, and the placement decision timestamp. Eligibility validation and order creation belong to the same transaction. A delayed network response does not shift that timestamp.

## Normal journeys and failure recovery

| Journey | Successful path and failure boundary |
| --- | --- |
| **Search and menu** | Resolve location, apply typed request and profile filters, and return restaurants backed by matching dishes. A search limit alone does not write to a cart. If no match satisfies all relevant filters, return an empty result and let Genie explain or ask about alternatives. |
| **Add, edit, and switch** | The first add can attach request constraints to the draft. Subsequent actions preserve them unless explicitly revised. Set quantities by exact cart line. Increasing a line's quantity rechecks its current diet and allergen eligibility as an add. Reject a mixed-restaurant add and ask before replacement. An approved switch is one mutation, keeping the old cart if the replacement cannot be committed. |
| **Repair an over-cap cart** | Apply the new cap, retain items, and invalidate the old preview. Removals and quantity decreases can reduce an overage in stages. Preview and placement remain blocked until eligibility is restored. |
| **Ordinary checkout** | Show an eligible preview. Genie waits for the actual user's confirmation. On placement, re-read the current draft and qualifying quote. A stale preview, expired reference, invalid selection, or exceeded deadline creates no order. An authenticated replay can report the existing order. |
| **High-value checkout** | Genie accepts a second authenticated reply only in response to a distinct second prompt issued after the first reply, both for the same preview. The trusted signed-in chat handler then persists matching Commerce approval through the web-authorized service and only then dispatches MCP placement. External MCP obtains the same approval record through the Twiggy page. The first confirmation in an external chat remains the client's responsibility. |
| **Track and cancel** | Track, cancel, and simulator ticks reconcile due transitions under the order lock at a fresh decision time. A cancel at or after the scheduled preparation cutoff cannot succeed even if the stored status was earlier. Return the reconciled snapshot. Mark the tracking timeline as accelerated simulation. Its milestones are separate from the distance-based delivery estimate reviewed at checkout. |
| **Client interruption** | A transport or model error is a failed or uncertain response, not proof of an order. Recover via the recorded checkout reference and authoritative cart/order state. Do not infer success from chat text. |

The first-party preview and approval page fetch and display the immutable delivery snapshot for the exact owner-bound preview. Tool outputs expose only the destination city and location basis. A later profile edit is checked at checkout and can invalidate approval of the earlier destination.

## Verification map

- **Commerce checks** exercise catalogue integrity, paise arithmetic, eligibility, version checks, atomic cart repair and switch, expiry, replay, and cancellation races.
- **MCP checks** exercise discovery, required call shapes, auth isolation, correct tool result mapping, and direct high-value denial without approval. Include two concurrent previews for one draft.
- **Genie checks** exercise actual conversation state, ambiguity, quantity and swap follow-ups, preview rendering, confirmation, and recovery when the provider fails after a tool call. Compare the visible cart and order facts with Commerce state.
- **Live and eval checks** cover fresh evaluator tokens and a real external MCP client, first calls after idle, standard and denied workflows, and at least 25 original intents with the required metrics. See [workflow proofs](docs/workflow-proofs.md) and [edge cases](docs/edge-cases.md).

## Verification and release checks

| Item | What remains |
| --- | --- |
| **MCP wire contract** | The [local SDK flow](docs/local-verification.md#local-client-transcript) exercised the required tools. Verify the deployed contract and judge-specific assumptions independently. The delivery constraint carries the comparison operator so an inclusive limit and strict limit remain distinct across layers. |
| **ETA and simulator** | The cart uses maximum item prep plus estimated travel, rounded conservatively. The defaults are three min/km and 0, 10, 30, 55 and 85 seconds. Repeat boundary checks on the deployed configuration. |
| **Checkout details** | Show a fresh preview if ETA increases, even if the hard delivery limit still passes. The approval page view must have no side effect. Its approval action needs independent same-owner login and a protected explicit submission. Confirm successful evaluator completion above ₹2,000 with that boundary. The documented eval token alone cannot complete that flow. |
| **Deployment and scoring** | Confirm a ₹0 host and eligible live provider and quota. The [scoring decision](Notebook.md#locked-requirements-and-decisions) keeps all original attempts and reports unexercised checks separately. Keep implementation verification separate from design review. |

## Local implementation notes

The compiled listener binds only to 127.0.0.1. The Express app mounts JSON operations at `POST /api/commerce/<tool>` for web sessions and Streamable HTTP at `/mcp` for bearer clients. Both use the same typed tool definitions. The web cart reads the shared view and ignores responses that began before a newer local turn. The UI loads the saved destination separately from `GET /api/approval/<id>`. Only a same-origin authenticated POST with explicit approval records the page decision.

The server keeps a bounded conversation per owner in PostgreSQL. One Express process serializes turns for that owner. The configured model can ask for missing evidence and rank verified options. Offline discovery uses deterministic rules. Genie validates proposals and uses a short-lived same-owner credential for its SDK requests. The model cannot call the approval service or advance a confirmation. The dispatcher persists the authorized placement reference before sending it. After an interrupted response, Commerce can resolve only an exact owner and winning confirmation match. Genie then tracks that order through MCP. Horizontal replication of the chat dispatcher would require shared turn serialization.

The server streams tool progress and server-composed response text to the browser. Stored addresses and private coordinates do not enter the model context or the MCP review payload. The investigation loop screens requests and redacts selected patterns in recent history. Free text may still contain personal details. Keep personal details in the profile form. Delivery uses the city reference by default. The default cost-free flow makes no model request.

### Hosted inference during local testing

The [NIM adapter](server/genie/nim.ts) serializes requests to the NVIDIA chat completions endpoint in one process. It spaces starts by at least three seconds and holds the slot through stream consumption. A 429 or a 503 carrying `Retry-After` blocks new dispatches. A missing or unusable delay on 429 uses a 60-second cooldown. A fresh user turn is necessary after a throttle or timeout. A queued turn consumes the original investigation deadline. Expired jobs cannot start a provider request. The attempt counter charges work before queuing, so a blocked attempt need not correspond to an outbound request.

For Lightning the model chooses among five typed functions. Each [function schema](server/genie/nim.ts) supplies the transmitted parameters and the first local validation. Search exposes query, cuisine, minimum rating, minimum and maximum spice, and limit. The function name selects the action. The [shared validator](server/genie/decisions.ts) checks the reconstructed decision and retains the generic adapter's five-branch union. A rejected argument can produce a fixed diagnostic without copying rejected data. [C1 controls](docs/local-verification.md#c1-search-validation) cover both adapters. [C3 recovery](docs/local-verification.md#c3-failure-recovery) sends the validator’s fixed hint on the single permitted correction. The model has no payment, placement or direct cart tool. See the [prototype observations](docs/local-verification.md#nvidia-prototype-smoke-test).

**Investigation failures.** Each model attempt keeps a private buffer of tool arguments within the 8 KiB cap. A rejected action or interrupted stream grants no authority. If its arguments already form complete JSON, the dispatcher can still check individual warnings against the current user’s wording. A supported unresolved warning ends recovery, revokes candidate references and returns concern categories to chat alongside the original trace reason. A pending C2 citation survives an unsuccessful retry as a budget question. Chat retains the concerns across subsequent edits and checkout attempts. A correction to another ingredient cannot discharge them. The current escape is explicit request abandonment. Fine-grained resolution remains part of L1–L3. No raw rejected argument enters feedback or conversation state.

**Restriction evidence today.** The [scanner](server/genie/restrictions.ts) records source phrases before the [permission parser](server/genie/permission.ts) tightens established limits. The [B2 review helper](docs/local-verification.md#b2-conflict-review) rechecks the bound text and clock against caller-supplied active limits. [Timing review](docs/local-verification.md#b3-timing-review) separates soft goals from duration limits and fixed deadlines. Ranges and extra-time qualifiers remain open for clarification. Review has no authority to change a command, grant a write or set a cart constraint. [Investigation](server/genie/investigate.ts) checks review concerns before provider dispatch and keeps the admitted filters. [C2](docs/local-verification.md#c2-rule-references) issues fresh opaque references to individual verified spans. Search inherits limits even with an empty report. Each proposed item must cite every current reference exactly once. A model can cite a known rule by ref alone or independently report a full current phrase, kind and value. Disagreement or extra restrictions can stop discovery for clarification. One unambiguous numeric budget fragment with matching value and operator may use the shared correction to request a citation. The fragment itself cannot authorize dispatch. Count replies re-admit the saved text at its original timestamp. A legacy prompt without a timestamp requires restatement.

**Search coverage.** [D1 checks](docs/local-verification.md#d1-search-coverage) distinguish a three-dish sample per restaurant from a full menu. Both policies derive a per-unit ceiling in paise before truncation. A city search leaves room for a switch. For a same-restaurant quote the menu supplies fresh prices for all retained lines. A swap removes only the replaced line. A model can spend the reserved read on the requested venue’s full menu when its observed name matches exactly. A full menu only covers that venue. A city-wide negative requires an empty, exhaustive original search without provisional or narrower filters. Every conclusion is scoped to the current customer and observation, with no stock guarantee.

**Cart command coverage.** [B4 readiness](docs/local-verification.md#b4-command-coverage) evaluates the original scope and its bound review. Direct preserves the exact admitted effect, subject to ordinary commerce checks. Review requires further investigation or clarification. Blocked excludes cart authorization and leaves separate read, order management and checkout protocols intact. Existing chat does not yet use this helper. The L2 checklist retains two reproduced dispatcher failures.

### Development evaluation

The [development runner](scripts/eval.ts) uses fresh signed-in owners on the test database. The [frozen scorer](scripts/score.ts) receives raw fixtures. The [run loader](scripts/runs.ts) checks the effective signup budget separately and validates paired inputs. The runner records the initial response, tool observations, scripted display and selection when applicable, distinct replies and independent store observations. It exits nonzero on required failures. [Replay](scripts/replay.ts) checks the public observations against the catalogue and [reference predicates](scripts/reference.ts), including the actual approval before high-value placement. Evidence uses per-case aliases and relative times.

The [blind packet builder](scripts/blind.ts) and [comparison](scripts/compare.ts) both import the run loader. The comparison repeats replay for every public case on both sides. It requires both supplements to be fulfilled with evidence and scores the 40 originals separately. Development captures cannot enter a sealed comparison. [Task 8](docs/superpowers/plans/2026-12-21-genie-investigation.md) still needs eligible sealed collection, private evidence checks and calibrated review. The runner currently refuses model and sealed modes. [Baseline results](docs/local-verification.md#baseline-at-d54f162) apply only to the earlier build.

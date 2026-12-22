# Twiggy Genie baseline design walkthrough

These examples illustrate the original design. Dialogue is illustrative and does not establish supported parser vocabulary. See the [local test record](local-verification.md), [revised customer contract](superpowers/specs/2026-12-21-genie-investigation-design.md#customer-contract) and [verification matrix](correctness-plan.md#verification-matrix).

This walkthrough traces the design through **Genie, MCP, and Commerce**. It uses original catalogue records, calculated values, and isolated state examples. IDs such as `C1`, `P1`, and `O1` label a scenario. No server, database, MCP client, or model was run. See the [architecture](../ARCHITECTURE.md), [wire contract](mcp-contract.md), and [workflow proofs](workflow-proofs.md) for the rules used in each trace.

## Current paths during Task 8

| Example | What the current checkpoint exercises |
| --- | --- |
| “Something nice” on an empty cart | Ask what food the customer wants. Keep the cart empty. A missing quantity target such as “make it two” asks which item instead. |
| Browse two portions of Kadai Paneer under ₹300 versus two options under ₹300 | Offline and scripted model-backed chat price portions together and limit suggestions independently. An unclear count calls for clarification. Browsing leaves the cart unchanged. |
| Find two D1955 under ₹300 | The projection includes both ₹148 units. The ₹296 result fits an empty basket. Any retained lines also count. |
| Request an unfamiliar dish | Configured chat can request evidence and rank verified options. [Signed-in tests](../tests/genie.test.ts) use local scripted responses. No real model was evaluated. |
| Accept a replacement requiring a new cap | The browser shows terms and acknowledges display. A switch from a numbered choice inherits that offer’s deadline. Acceptance binds the cap and the replacement in one edit. Decline preserves the old draft. Checkout still requires confirmation. |
| Recover an earlier edit and review again | The historical receipt shows two D0001 at ₹686. A later edit gives three at ₹1,029. Review cart obtains a new preview. An external fourth unit changes the revision and withdraws the old action after refresh. |

The following journeys retain the original design examples. Use the [checkpoint record](local-verification.md#task-8-in-progress) to identify actual runs.

## Journey A — Genie orders within the user's limits

Use the first [supplied intent](../twiggy_genie_v1/intents.json), with a Bengaluru vegetarian user who excludes peanut, wants a spicy dish under ₹300, and asks for delivery in 30 minutes. Choose a real matching witness from the seed.

| Evidence | Value |
| --- | --- |
| Restaurant | `R025`, Dosa Co 25, Bengaluru, marked open. |
| Dish | `D0618`, Kadai Paneer (Regular), vegetarian, spice 4, with a dairy tag and no peanut tag, ₹272, 15 minutes prep. |
| City-reference estimate | The seed coordinates and Bengaluru reference give Haversine distance approximately 3.8885 km. At the plan's 3 min/km factor, `ceil(15 + 3 × 3.8885) = 27 minutes`. Show it as approximate. |
| Combined-filter check | `D0601` has the same price and restaurant, but 20 minutes prep produces `ceil(20 + 3 × 3.8885) = 32 minutes`. It fails this request's ETA predicate. A restaurant-level match cannot combine one dish's price with another's prep time. |
| Quantity check | One `D0618` costs ₹272 and is below ₹300. Two cost ₹544 and must fail the stored cap. |

### User-visible state and calls

```mermaid
sequenceDiagram
    actor U as User
    participant G as Genie
    participant M as MCP
    participant C as Commerce
    U->>G: Order spicy veg, under 300, within 30 minutes, no peanuts
    G->>M: search_restaurants with typed constraints
    M->>C: Read matching catalogue candidates
    C-->>M: D0618 is a matching candidate
    M-->>G: Typed search result
    G->>M: add_to_cart D0618 with initial constraints
    M->>C: Validate and store C1 revision 1
    C-->>M: Cart total 272, approximate ETA 27 minutes
    M-->>G: Updated cart C1 revision 1
    U->>G: Make it two
    G->>M: update_cart quantity 2 on C1 revision 1
    M->>C: Check proposed total 544
    C-->>M: BUDGET_EXCEEDED, C1 remains revision 1
    M-->>G: Typed rejection with attempted total 544
    U->>G: Preview order
    G->>M: preview_order on C1 revision 1
    M->>C: Record preview P1, no order
    C-->>M: P1, reviewed total, ETA, destination summary
    M-->>G: Typed preview
    G-->>U: Show preview and ask for confirmation
    U->>G: Yes to P1
    G->>M: place_order P1
    M->>C: Validate current state and atomically place O1
    C-->>M: O1 with status PLACED
    M-->>G: Committed order result
    G-->>U: Show actual order ID
```

| Step | Commerce state after the step | What Genie can show |
| --- | --- | --- |
| Search and menu reads | No cart write. Search results are witnesses for one-unit candidates. | A matching option, approximate ETA, and declared allergen information. |
| First successful add | `C1/rev1`, one line, stored `budget < ₹300` and duration limit `≤ 30`. | One item and ₹272 in the live cart. |
| Failed quantity increase | Still `C1/rev1`, one item. | “Two cost ₹544. Your current cart still has one.” |
| Preview | `P1` is bound to `C1/rev1`; order count remains zero. | Exact preview, destination, price and ETA. First-party UI reads the street address from the authorized preview snapshot. |
| Matching “Yes” | The placement guard passes for this example. One order is committed and `C1` is finalized. | Stored order ID and simulated status. |

If the first add fails before any draft is committed, Genie retains the user's limits in the pending conversation and resends them with the next candidate's first add. Search cannot persist them. Once the draft exists, omission on a follow-up preserves the stored values. An external assistant is responsible for transmitting the constraints it inferred from its own conversation. Commerce protects the stored profile and received constraints without relying on free text.

## Journey B — Direct MCP and a high-value order

Use a separate signed-in test account and `D0001` from `R001`, Mysore Masala Dosa at ₹343. Six units cost **₹2,058**. An explicit cap of ₹2,500 passes, and the independent high-value gate applies. This is a viable high-value fixture. Original intent #5 names paneer biryani in Pune, which the supplied Pune menus do not contain.

```mermaid
sequenceDiagram
    actor U as User
    participant E as External assistant
    participant M as MCP
    participant C as Commerce
    participant W as Twiggy web
    E->>M: Add 6 D0001, then preview
    M->>C: Persist eligible cart and preview P2
    C-->>M: P2, total 2058, additional approval required
    M-->>E: Typed preview
    E-->>U: Show preview and ask ordinary confirmation
    U->>E: Confirm P2
    E->>M: place_order P2 using MCP bearer
    M->>C: Check P2 and persisted approval
    C-->>M: APPROVAL_REQUIRED, zero orders
    M-->>E: Typed result with Twiggy approval URL
    E-->>U: Open Twiggy approval page
    U->>W: Sign in and approve the exact preview
    W->>C: Persist approval for P2 using web principal
    W-->>U: Approval recorded, return to assistant
    U->>E: Approval completed
    E->>M: Retry place_order P2
    M->>C: Recheck preview and matching approval
    C-->>M: O2 committed, P2 is winning preview
    M-->>E: Committed order result
    E->>M: Recover a lost response with same P2
    M->>C: Resolve winning preview replay
    C-->>M: ALREADY_PLACED with O2, no new order
    M-->>E: Read-only recovery outcome
```

**Genie counterpart.** If the user orders the same basket in Genie, the first prompt and the second prompt have distinct identities. A second reply to the first prompt writes no approval. A matching second reply to the second prompt lets the signed-in Genie handler persist the same Commerce approval record **before** dispatching the MCP call. If that write fails, no place call proceeds. A browser page visit alone and a direct bearer call cannot write approval.

```mermaid
flowchart LR
    A["First matching user reply"] --> B["Show second prompt for the same preview"]
    B --> C["Second distinct matching user reply"]
    C --> D["Signed-in Genie handler writes Commerce approval"]
    D -->|Approval recorded| E["Dispatch place_order through MCP"]
    D -->|Rejected or uncertain| F["Stop and resolve approval state"]
```

**Evaluator boundary.** A fresh eval-token user can exercise ordinary MCP placement and high-value denial. The supplied brief documents no independent web credential for that eval identity. This walkthrough does not assume a successful evaluator high-value placement. Use an ordinary signed-in account for the positive approval test until the evaluator path can be verified.

## Journey C — Change, retry, and cancellation branches

```mermaid
flowchart TD
    A["Preview for active draft and revision"] --> B{"Current quote and revision still match?"}
    B -->|No| C["Reject placement. Refresh cart or preview."]
    B -->|Yes| D{"Current budget, ETA and safety pass?"}
    D -->|No| E["Reject placement. Explain blocker."]
    D -->|Yes| F{"High-value approval required and missing?"}
    F -->|Yes| G["APPROVAL_REQUIRED. Zero new orders."]
    F -->|No| H["Commit once and finalize draft"]
    H --> I{"Later same-owner call"}
    I -->|Winning ID| J["ALREADY_PLACED and existing order ID"]
    I -->|Different preview| K["DRAFT_ALREADY_FINALIZED and no order ID"]
```

This diagram shows the business gates for a new placement, after identity and expiry. A committed winning-ID recovery is a read-only branch even after expiry. A foreign caller gets no recovery information.

| Alternate trace | Result required by the documents |
| --- | --- |
| User lowers a ₹600 cart to a ₹250 cap. First removal leaves ₹400. | Save the cap and invalidate the old preview. The first removal is allowed and checkout remains blocked. A second removal leaving ₹200 can restore eligibility if all other rules pass. |
| User asks for a dish from another restaurant with items still in the cart. | A bare add leaves the original cart intact. A confirmed switch validates the new restaurant and dish under the same order constraints before replacing the draft items atomically. |
| User asks to swap `D0618` for a less-spicy option in the same cart. | `D0606` is Jeera Rice from the same `R025`, spice 0, veg, ₹272, no seed allergen tags, 15 minutes prep. It passes this example's diet, peanut exclusion, total, and ETA checks. A successful swap advances the revision and any prior preview becomes stale. |
| After preview, user revises the address or newly declares dairy for `D0618`. | A changed destination changes the reviewed quote. Increasing the quantity of the now-ineligible dish is denied; its removal can repair the draft. No previous preview may place it. |
| Preview shows 27 minutes, fresh estimate becomes 28 under a 30-minute limit. | `QUOTE_CHANGED` with a worse ETA. Require a fresh preview and approval. If the estimate becomes 31, return `ETA_EXCEEDED` instead and ask what the user wants to change. |
| Two valid previews for one draft enter placement in either order. | Exactly one may finalize it. The winning ID recovers the committed order. The different ID gets `DRAFT_ALREADY_FINALIZED`, even for the same account. |
| A placement request waits on a lock until the five-minute expiry. | A decision at the expiry timestamp fails. A decision before expiry can commit even if the response arrives later. |
| Cancel is evaluated at 29.999 s or 30.000 s with the initial preparation milestone at 30 s. | At 29.999 s an eligible owner can cancel. At 30 s, a stored `ACCEPTED` row is caught up to `PREPARING` before deciding, so cancellation is denied. The result reports simulated state, not real elapsed delivery ETA. |

## What this audit checked

- Dataset lookup and calculations verified the distinct low-value and high-value witnesses, unit and order totals, and boundary comparisons. The bounded model checked 1,024 combinations of checkout predicates. Only three satisfied every guard, with no high-value acceptance lacking additional approval.
- Fifteen transition assertions exercised the cart rejection, high-value approval gate, expired/stale/foreign requests, both serialized placements of competing previews, winning replay, separate Genie prompt transitions, and terminal cancellation. These are checks of a design model. They do not establish SQL isolation, client interoperability, or behavior of an LLM.
- The walkthrough exposed a missing high-value handoff and an ambiguous destination review. The [checkout](checkout.md), [MCP contract](mcp-contract.md), and [proofs](workflow-proofs.md) now explicitly connect the second Genie reply to a persisted Commerce approval, and bind first-party destination display to the exact preview. The contract also specifies unknown allergen handling and the first-add limit handoff.
- The original [dataset README](../twiggy_genie_v1/README.md) says the spice range starts at 1. Both [seed JSON](../twiggy_genie_v1/dishes.json) and [seed CSV](../twiggy_genie_v1/dishes.csv) contain 430 dishes with level 0. The import, dish output, and filter schemas use the observed 0–5 range and retain original values. The supplied files are unchanged.

## Verification requiring implementation or live access

Use the [matrix](correctness-plan.md#verification-matrix) for current coverage. Local PostgreSQL and SDK tests cover selected races and calls. The original Chrome and smoke runs are [archived](local-verification.md#baseline-at-d54f162). Task 6 adds HTTP recovery and display checks plus a focused Chrome journey. [Task 7](local-verification.md#task-7-checkpoint) repeated the full local Chrome journey and SDK smoke with two fresh clients. [Task 8](local-verification.md#task-8-in-progress) records simulated consent and rechecks the 40 original cases plus two supplements offline. The private paired evaluation remains open.

| Area | Why documents cannot settle it | Required evidence before claiming it works |
| --- | --- | --- |
| **Postgres behavior under races** | A valid transition proof depends on the code using the prescribed locks, database clock, uniqueness, and atomic writes. | Two-connection tests for place/edit, price or profile changes, expiry while waiting, two previews, add replay, and cancellation cutoff. Assert order counts and stored states. |
| **Real wire and client compatibility** | Official MCP conventions describe capabilities and error types. The local SDK journey succeeded. Deployed behavior and judge-specific expectations still require separate evidence. | Inspector or another real client discovers the eight required tools and `update_cart`, then uses a fresh test token through place and track. Check the same sequence on the idle live link. [MCP Inspector](https://github.com/modelcontextprotocol/inspector) · [MCP tool specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) |
| **Browser approval and destination display** | The design requires same-owner approval authority and binding to the shown preview. Browser session, stale-tab handling, and rendering behavior require a real UI. | Browser checks for a correct destination snapshot, no model access to its raw address, one/replayed/valid second reply, successful approval before MCP placement, wrong-user rejection, and expiry after the page is opened. |
| **Evaluator's high-value completion** | The supplied evaluator contract issues only an MCP bearer token. It gives no way to establish separate browser authority for the generated identity. | Organizer/evaluator confirmation of the supported path or an observed successful approved eval journey. Until then verify `APPROVAL_REQUIRED` and zero orders under bearer-only access. |
| **LLM interpretation and recovery** | A model can omit user constraints, select an unintended option, or lose context after a failed tool call. No backend proof establishes fidelity to an unseen prompt. | Run at least 25 original intents plus the described valid high-value fixture. Verify follow-ups, budget retention after a failed first add, prompt-injection resistance, tool-call counts, latency, and reported usage/cost. |
| **Live ₹0 deployment and provider** | Account eligibility, active credit, public-demo terms, tools support, and quotas depend on the actual accounts and chosen host/provider. | Confirm billing protection and quota, verify the provider and real client against a live build without relying on a sleep-free or unlimited service assumption. |

The travel factor and accelerated simulator schedule are documented simulation choices. The dataset can establish the values required by the mathematical checks. It cannot establish real delivery service levels or ingredient guarantees outside the recorded tags.

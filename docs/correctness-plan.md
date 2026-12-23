# Twiggy Genie architecture correctness plan

Prove the deterministic ordering rules in a defined model before locking each critical design. Then verify that the implementation follows that model through Commerce, MCP, and the interfaces users and judges call. The [Notebook](../Notebook.md) remains the brief and decision record.

## Evidence required for critical decisions

For each decision, write the input and state assumptions, permitted transitions, success guarantees, and failure outcomes. Prove the invariant for the initial state and show why each allowed transition preserves it. For a shared boundary, show that the guarantee supplied by one module meets the next module's preconditions. If it does not, identify where information must be carried, checked, or revalidated.

After implementation, link each obligation to a white-box check and a normal-entry-point check where applicable. Cover invalid calls, retries, concurrency, and restarts when they can change the outcome. Mark a proof reviewed separately from implementation evidence. Record counterexamples and remaining assumptions.

## Request constraints and checkout

`User request → Genie or external assistant → typed MCP inputs → Commerce draft → preview → order`

Offline rules or the configured interpreter propose an action. Trusted code bounds that action by user permission. MCP must preserve authenticated identity and every supported constraint in its typed inputs. Commerce owns the draft and applies its rules to proposed cart changes and placement. The profile's default budget guides recommendations, and an explicit request cap is enforced against the full order total. An explicit delivery deadline is checked at search, preview, and placement. If it is exceeded, the user gets a chance to choose a different option or revise the deadline. See [MCP shared data shapes](mcp-contract.md#shared-data-shapes) for the wire format.

Consider “veg, no peanuts, under ₹300” followed by “make it two.” Suppose a suitable dish costs ₹160 and the order has no other charges. The first item fits. Two items cost ₹320, so Commerce rejects the proposed quantity change and preserves the existing cart. If the user intentionally revises the cap enough to allow the new total, the next edit and preview use the revised constraints. The calculation uses the actual cart and comparator on every request.

Under the local contract, allowed dishes satisfy both the profile and request diet rules. Blocked allergens are the union of the profile and request exclusions. An explicit user revision can change an order-specific cap or preference. It cannot weaken profile protections. One authoritative money unit and an explicit comparison operator preserve the difference between “under” and “up to.”

At checkout, evaluate the budget, ETA, and approval predicates for the same draft revision. Suppose an order is within its ₹300 cap and the preview estimates 28 minutes against a 30-minute limit. If placement recomputes 33 minutes, the ETA predicate fails and Commerce creates no order. The budget check and prior confirmation cannot override it. Treat acceptance of a revised deadline as a draft change before issuing a new preview.

Time and budget limits come from the user's order request. A user who gives no delivery limit has no request-specific deadline to enforce. Use confirmed destination coordinates when they are attached to the current address. If they are absent, including on a city-only evaluator profile, use the documented reference point for that city and mark the ETA approximate in MCP results and Genie. Editing the address or city invalidates its previously attached coordinates unless the user confirms a replacement.

The time semantics follow the wording. “Delivery within 25 minutes” is a maximum for the latest delivery-duration estimate. “By 8 PM” is a fixed arrival deadline, and “within 25 minutes from now” is anchored to the request time. Preserve the original stated deadline across turns. Normalize each interpretation so search, preview, and placement compare against the same limit.

For the initial simulator, the total is the sum of the selected catalogue prices multiplied by their quantities. The dataset supplies dish prices. Search and cart estimates, checkout preview, explicit user budget checks, and the ₹2,000 extra-approval check share the same authoritative total where they evaluate the full order.

### Active cart constraints

The active cart holds the explicit budget and delivery limits for the draft. Omitted constraint fields in a follow-up preserve previously supplied limits. The user can explicitly revise those limits. Placing the order or explicitly clearing the cart ends their scope. The eight required tools remain usable with their required inputs. Search can propose matching dishes without editing the active cart.

If a user lowers the cap below the current total, record the new cap and keep the existing items. The draft cannot check out while it violates the cap. Genie tells the user and asks which item to remove or swap. The cart can therefore exist in a state that is ineligible for checkout.

Changing an active constraint advances the draft revision. A preview issued for the old revision fails placement at the version check. A new preview cannot proceed while the retained cart violates the revised constraint. This holds even if the next client sends no cap field, provided MCP preserves omission as no change and Commerce rechecks stored constraints at placement.

### Repairing an ineligible cart

A user with a ₹600 cart who lowers the cap to ₹250 may need multiple removals. Permit removal and quantity reductions that decrease the total for an already over-cap cart, with checkout blocked until the active cap passes. Additions and swaps still need to satisfy the cap in the resulting cart. A successful repair changes the revision. The proof of checkout safety relies on the placement gate checking the active cap against the current total.

### Restaurant scope

Each active cart and checkout covers one restaurant. Users can place another order from a different restaurant after the first order is placed. This follows a documented single-merchant delivery flow. Some services also offer explicit multi-store bundling with additional fulfillment behavior. The single-restaurant model fits Twiggy's one ETA and one lifecycle per checkout. [Uber Eats order help](https://help.uber.com/ubereats/restaurants/article/can-i-order-multiple-meals-or-from-multiple-restaurants-in-the-same-order?nodeId=c91bfe9b-a6e7-4478-a317-37de51499bb8) · [DoorDash DoubleDash](https://about.doordash.com/en-us/news/doordash-features-to-shop-and-save)

Let `R(C)` be the set of restaurant IDs represented by cart `C`. The invariant is `|R(C)| ≤ 1`. An empty cart satisfies it. The first add establishes the restaurant. Same-restaurant adds, swaps, and removals preserve it. A cross-restaurant add leaves the cart unchanged and prompts the user to keep or switch. A confirmed switch validates the complete replacement against the current restaurant status and active constraints, then replaces the cart atomically. A failed or stale switch preserves the old cart. A successful switch advances the cart revision and invalidates the old preview.

## Proof obligations and checks

| Area | Design argument and assumptions | Evidence after implementation |
| --- | --- | --- |
| Identity and isolation | Start with user-owned drafts and orders. Each protected transition derives the principal from verified authentication and reads or changes only that owner's records. Fresh eval tokens address distinct users. The proof assumes all protected entry points use the same ownership checks. | Integration checks using two users and fresh eval tokens across cart, preview, place, track, and cancel. |
| Catalogue and search | Use stable seed IDs and test the conjunction of applicable filters for the same candidate. Derive ETA from the chosen dish's prep time and the distance estimate for the selected address. The proof covers the calculation and filter, and actual delivery time remains an estimate. | Seed/import checks, boundary cases and varying combinations, city-only evaluator cases, and no-match cases. |
| Cart and effective constraints | Check each transition before atomically storing it. Rejected edits preserve the previous state. Changes to cart contents or active limits advance the revision. Constraint, profile, and catalogue changes can make a retained draft ineligible. Recheck current eligibility at preview and placement. | Generated boundary cases for diet, allergens, totals, and quantities. Repeat through authenticated MCP calls and vary mid-turn cart, profile, and constraint changes. |
| Preview, approval, and placement | The preview binds the owner, draft revision, and reviewed quote. The placement transaction checks expiry, revision, current eligibility, and required approvals before creating the order. Concurrent attempts compete for the same draft, even if issued two different preview IDs. A single committed order per draft requires the order insert and draft transition to be atomic. External high-value approval comes from an independently signed-in Twiggy session. | Check cross-user and stale previews, exact and above-₹2,000 totals, concurrent placement with the same and different preview IDs, edit-versus-place races, replay, and order counts. Verify the approved high-value path through both Genie and the direct MCP boundary. Evaluator compatibility is open. |
| Order lifecycle | Reconcile the pinned simulation milestones under the order lock before track or cancel. Cancel only in reconciled `PLACED` or `ACCEPTED`. At the preparation milestone, due reconciliation closes cancellation even if no tick ran. Cancellation before the cutoff is terminal. The local defaults are 0, 10, 30, 55 and 85 seconds from placement. | Controlled clock checks before and at the cutoff, restart checks, and cancel-versus-status races through normal endpoints. |
| Tool authority and UI state | Catalogue text and model output supply data and proposed actions. Authentication, guards, and approval determine what Commerce may commit. Genie derives cart and order status from tool results or authoritative reads. Its confirmation gate accepts a user reply for the current preview. | Injection fixtures exercised across catalogue output and chat, tool failure and malformed-result cases, and E2E tests that compare the shown preview and final order to stored state. |

### What the model can prove

Given verified identity, preserved constraints, current policy data, and atomic transitions, induct over cart changes and placement. A rejected action leaves the protected state unchanged. A successful cart mutation validates its successor. A successful placement commits an eligible order for that user, matching the current approved quote. At-most-once placement is a claim about the order draft, so issuing a second preview for the same draft cannot create a second order.

The proof applies to constraints the server has received. An external assistant can omit a constraint from a tool call, and MCP has no independent view of that conversation. Measure how well Genie extracts constraints and carries them across follow-ups through end-to-end evals. Backend enforcement and model interpretation need separate evidence. Use the public fixtures and vary profiles, limits, quantities, and cart histories in additional checks.

## Baseline and remaining verification

1. Verify the [MCP fields](mcp-contract.md#additional-tool-update_cart) for setting or revising constraints and explicitly confirming a restaurant switch through a real client.
2. The baseline [walkthrough](workflow-walkthrough.md) and [local tests](local-verification.md) cover example calculations and simulator boundaries. Recheck the actual deployment settings when available.
3. Confirm evaluator compatibility for high-value checkout. The documented eval endpoint returns only a bearer token, so successful high-value evaluation with the chosen approval page is still unverified. See [checkout](checkout.md#external-high-value-approval).

## Verification matrix

[C1 search validation](local-verification.md#c1-search-validation) · P3–4, F5–7, F10–11 and F14 have dual-adapter checks for emitted schemas, selected-action validation, redacted correction hints, rejected reads and preserved trusted limits after scripted repair. Live quality and enforcement remain open.

[C2 rule references](local-verification.md#c2-rule-references) · P3, F1–F3 and F12 cover current evidence, inherited filters, missing or replayed proposal citations, parser challenges and repair without authority from partial text. The signed-in controls inspect serialized MCP arguments and the subsequent cart guard.

[C3 failure recovery](local-verification.md#c3-failure-recovery) · P3–4, F5–7 and F12 cover signed-in warning retention, candidate revocation, targeted correction feedback, malformed retries, missing usage, queue cancellation and provider limits. Explicit abandonment remains separate from resolving individual fields. Real-provider usefulness remains open in H3.

[D1 search coverage](local-verification.md#d1-search-coverage) · P2–3, F1–2, F6, F15–16 and F18 cover the R079 fourth dish, retained lines, strict and inclusive paise boundaries, current evidence, final read selection and partial or failed observations. Scoped absence requires an exhaustive original query. A menu applies to its own restaurant only. Independent feedback sign-off and live ranking checks remain open.

[B4 command coverage](local-verification.md#b4-command-coverage) · P1, F3, F12 and F15–17 have direct coverage for command intent, count ambiguity, active limits and altered evidence. The signed-in consumer still accepts an implicit quantity and a one-character removal target. L2 must enforce the review gate before cart writes.

[B3 timing review](local-verification.md#b3-timing-review) · P1, F3–4, F12 and F15–17 have direct duration, deadline, soft preference, correction and flexibility checks. Address, city-reference and absent basis were exercised. Comparison display, command coverage and locked revalidation remain pending.

[B2 conflict review](local-verification.md#b2-conflict-review) · P1, F3–4, F12 and F15–17 have direct helper coverage for overlapping safety language, uncertain ingredients, field-local corrections, unchanged active limits and altered evidence. Live clarification, profile wiring and write gating remain open.

[B1 source observations](local-verification.md#b1-source-observations) · F3–4, F12 and F15–17 have partial coverage for phrase retention, residual wording and read-only browsing with a stored cap. Conflict resolution, timing policy and consent remain open.

[A2 characterization](local-verification.md#a2-lightning-boundary-characterization) · F4–F7, F10–F11, F14 and F16 have scoped evidence from signed-in scripted calls, independent seed checks, stored outcomes and simulated timeouts. This records existing failure behavior. Provider-enforced generation, generalization and new consent rules remain open.

[A1 baseline](local-verification.md#a1-local-baseline) · Local typecheck, build and 210/210 offline tests passed on the recorded working tree. Clean reconstruction, live behavior and new design obligations remain open.

The [locked decisions](../Notebook.md#locked-requirements-and-decisions) govern acceptance. B refers to the [archived plan](superpowers/plans/2026-12-21-twiggy-genie.md), T to the [revised tasks](superpowers/plans/2026-12-21-genie-investigation.md), P to [conditional proofs](genie-investigation-proofs.md) and R/E to [review findings](genie-review-evidence.md). [Task 6 results](local-verification.md#task-6-baseline) cover the local signed-in integration. [Task 7 results](local-verification.md#task-7-checkpoint) cover the browser, SDK and compiled startup. Each final column lists separate obligations.

| Requirement | Proof and task | Local evidence during Task 8 | Remaining check |
| --- | --- | --- | --- |
| M1 · Fresh profiles and isolation | [Identity](workflow-proofs.md#identity-evaluator-access-and-catalogue), B1 | [Identity](../tests/identity.test.ts) and [MCP](../tests/mcp.test.ts) exercise authentication and ownership. [SDK smoke](../scripts/smoke.ts) verifies isolation for two identical profiles. | Repeat against the deployed service. |
| M2 · Eligibility and basket | P2, P3a–d, T3–4 | [Catalogue](../tests/catalogue.test.ts), [cart](../tests/cart.test.ts), [evidence](../tests/evidence.test.ts) and [selection](../tests/selection.test.ts) cover D1955, basket ETA, price, destination and spice races. [Chat tests](../tests/turns.test.ts) and Chrome exercise stale choices. | Check deployed timing. |
| M2 · Lifecycle | [Tracking](workflow-proofs.md#tracking-cancellation-and-restart), B4 | [Orders](../tests/orders.test.ts) cover transitions and cancellation boundaries. Chrome renders recovered edits and cancellation. | Check live lifecycle timing. |
| M3 · Eight required tools | [Placement](workflow-proofs.md#preview-approval-and-placement), P7, B4–5, T4 | [SDK](../tests/mcp.test.ts) and [checkout](../tests/checkout.test.ts) cover the bearer path and required confirmation. [Full transcript](local-verification.md#local-client-transcript) is historical. The [ordinary journey](mcp-contract.md#judge-compatibility) passed SDK smoke without optional arguments. | Verify the deployed client after idle. |
| M4 · F1–F3, F5–F6 · Discovery | P1–P3, T2–3, T5 | [Permission](../tests/permission.test.ts), [signed-in chat](../tests/genie.test.ts) and [scripted investigation](../tests/investigate.test.ts) check intent, counts, relevance, reads and proposal evidence. Chrome rendered choices and open alternatives. [NIM prototype checks](local-verification.md#nvidia-prototype-smoke-test) include a real discovery and a failed budget-qualified lookup. | Verify reliable constrained requests, then measure matched model and baseline outcomes. |
| M4, G1 · Display and stale actions | P3a–d, P7, T4 | [Turn tests](../tests/turns.test.ts) cover acknowledgement, switch expiry and stale terms. [Chrome](../scripts/browser.ts) covers delayed activation, duplicate and late ACKs, switch expiry, tool trace, basket ETA and stale clicks. | Verify deployed behavior after idle. |
| M5 · F4 · Consent | P1, P7, T2, T4 | Chat and checkout tests cover restrictions and signed-in confirmation. [Case 41](../tests/reference.test.ts) checks a persisted high-value order. Chrome exercised two high-value replies and the external approval page. | [High-value evaluator success](checkout.md#external-high-value-approval) remains open. |
| M4–M5 · F7 · Interrupted writes | P4, P4a, P7, T4–6 | [Restart tests](../tests/turns.test.ts) distinguish the earlier receipt from a changed draft, withhold success without proof, fence late edits and keep recovery-only IDs consumed. Chrome displays the historical result separately from the current cart. | Check recovery through the deployed transport. |
| M6 · F8 · Evaluation | P5–P6a, T1, T8 | [Development evidence](local-verification.md#task-8-in-progress) covers 40 originals and both supplements. [Controls](../tests/compare.test.ts) reject unsupported public verdicts and exercise synthetic pairs. | Verify provider access, collect and validate sealed evidence, calibrate review and compare frozen pairs. [Archive](evidence/offline-intents.json) only covers B7. |
| Engineering and submission | [Integration](workflow-proofs.md#end-to-end-traces-and-implementation-evidence), P7 | [Typecheck, build and full suite](../README.md#reproduction) passed locally. | T8 and authorized live verification remain outstanding. |

For each completed checkpoint add commit, environment, exact command, observed counts, failing case, resolution and evidence link to [verification evidence](local-verification.md). Keep historical results immutable. Separate program tests, simulations, model observations and public-host results. G2, G3 and optional bonuses remain [deferred](../Notebook.md#deferred-decisions).

## Reliability review scenarios

The [restriction and consent checklist](superpowers/plans/2026-12-23-genie-restrictions.md#coverage-and-file-ownership) maps the design review to module checks. All new checks are prospective. The independent batch prerequisite remains separate.

These are proposed checks for the [extended checklist](../Notebook.md#reliability-and-evaluation-extension). The [review evidence](genie-review-evidence.md#reliability-and-evaluation-review) records the current gaps. No frozen scorer, benchmark or public contract change is implied.

| Scope | Counterexample to exercise | Independent acceptance check |
| --- | --- | --- |
| F9–F10 | Healthy case, repeated timeout, healthy case. Repeat with an exception during replay. Interrupt before the report is finalized. | Compare issued case IDs with preserved observations. Each started case needs one disposition, including unresolved interruptions. Keep retry traces under the same case. A missing required observation prevents a complete verdict. If isolation fails, stop and mark the batch incomplete. Never replay an uncertain write to repair a report. |
| F11–F12, F14, F16 | Compare malformed nesting, valid syntax with partial evidence, and valid evidence for a ₹300 item under strict and inclusive caps. Vary quantities and existing basket value. | Inspect the transmitted schema, decoded arguments, source phrase, actual tool request and resulting state separately. At a resulting total of ₹300, “under ₹300” fails and “up to ₹300” passes the price check. Other eligibility checks remain independent. |
| F13–F14 | Exercise the [documented setup](../README.md) from a clean revision. Include a fresh bearer user, signed-in browser, offline eval and both review CLIs. | Record dependencies, environment without secrets, build, startup, test counts and exit reasons. Distinguish an expected configuration refusal from a loader failure. Verify default judge access without optional guards. |
| F15–F18 | Replay a switch decline, an expired offer and a lost edit response followed by an external edit. Remove or reorder one required approval in a copy of the trace. | Compare raw profile, active limits, offers, receipts, revisions and orders at each transition. Verify prior outcome separately from current state. A matching final total cannot excuse an unauthorized intermediate transition. |
| F19–F20 | Mix a first-attempt success, corrected success, timeout and missing usage. Include a previous report in the environment. | Recompute metrics solely from the selected run. Count one case per outcome and every actual provider attempt. Label overlapping causes. Report latency percentiles with sample size and scope. Incomplete usage prevents a known aggregate. Keep supplements separate and preserve the original comparison gate. |

## Task 5 documentation audit

Historical counts below apply to the documentation tree at `aec98a8`.

An independent read-only review compared the active guides with `81db085` and the five checkpoint logs. Two corrections passed re-review. A rejected guarded edit requires refreshed choices before checkout. A placement quote change requires a new preview. The Task 5 runner lacked evidence and events and could accept an offline provider with `--model`. The [Task 8 checks](local-verification.md#task-8-in-progress) supersede that observation.

- **Documentation checks.** Scanned 16 tracked Markdown files. All 245 local links, including 111 section targets, resolved. The official brief matched `d54f162`. The approved design, original plan, dataset, archived results and Task 6–8 instructions were unchanged. The revised plan records 30 completed steps and 21 pending.
- **Design checks.** Reran the three unchanged Node examples separately. Assertions passed for 104 states and 1,664 transitions, the timer, basket, receipt and comparison examples, and the destination and grading examples. These are bounded models.
- **Application checks.** Typecheck, production build and all 144 tests passed locally. The audit did not rerun the evaluation, browser or development smoke scripts. No sealed scenario, live endpoint or deployed client was exercised.

## Documentation audit on 22 December 2026

**Pre-implementation audit at `a0a3080`.** The independent read-only review cleared the revised design and plan after corrections to placement ETA, supplemental evidence, proof references, solo review and destination and dish changes. The comparison starts at `e6e4928`. The official brief still matches `d54f162` and the 59-file baseline source fingerprint is unchanged.

- **Document checks** — Checked 16 tracked Markdown files, 205 local links including 76 section targets, eight ordered tasks with 51 steps, F1–F8 and the four script groups covering IDs 1–40 exactly once. Recomputed the stored offline summary from its rows. This verifies the archive's arithmetic only.
- **Design checks** — Ran the three JavaScript blocks in the investigation proofs separately on Node. All assertions held. Seventeen individual in-memory faults triggered assertions. The last six bypassed the final destination check, allowed equal spice, accepted an invented ETA, rejected a faster ETA, ignored the reversed rating or skipped calibration. The preceding eleven are described beside their models.
- **Still open** — No application suite, database race, signed-in journey, deployed client, model or grader was run for this documentation audit. The 24 private cases were sealed later in Task 1. No revised score or release readiness follows from this review.

## Review order

| Stage | What it should demonstrate |
| --- | --- |
| Contract review | Map the locked rules to typed inputs, outcomes, storage invariants, and test fixtures. Resolve exact tool fields, simulator settings, and ETA parameters before their affected code. Keep the live provider, hosting, and evaluator approval compatibility visible as release decisions. |
| Local Commerce and MCP journey | Seed the catalogue, mint an eval token, and complete an order through a real MCP client. Check identity isolation, persistent constraints, price/ETA boundaries, expired previews, and concurrency before adding Genie. |
| Genie and approval flow | Run the same commerce path through chat, then prove confirmation is bound to the latest preview. Cover follow-ups, constraint changes, restaurant switching, and the signed-in Twiggy approval path. |
| Live verification and submission | Verify cold requests and real MCP connectivity. Run at least 25 supplied intents end to end, record observed outcomes, and document the remaining limitations. Confirm the ₹0 hosting/model choices and evaluator treatment of high-value approval before relying on the live demo for that case. |

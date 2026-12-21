# Genie bounded investigation implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Genie investigate unfamiliar requests, propose evidence-backed choices and preserve user authority on every path. Compare model decisions with an independently checked deterministic baseline.

**Architecture:** Keep Commerce authoritative and the existing authenticated MCP endpoint common to both clients. A trusted permission check, scoped observations and finite investigation loop mediate every proposal. Use a separate reference checker over raw input and persisted outcomes.

**Tech Stack:** Node 24, TypeScript, Zod, Express, PostgreSQL 16, Drizzle, official MCP TypeScript SDK, React/Vite, Vitest, Supertest and Playwright Core.

**Spec:** [Approved design](../specs/2026-12-21-genie-investigation-design.md) · [P1–P7 proofs](../../genie-investigation-proofs.md) · [R1–R6 and E1–E4](../../genie-review-evidence.md) · [F1–F8](../../../Notebook.md#feedback-review-checklist)

## Global Constraints

- Execution is a later phase. No product change, push, deployment, provider call or billing action follows from this plan alone. ₹0 ceiling. Keep the original dataset, historical evidence and original plan intact.
- Keep `POST /api/eval/token` and authenticated Streamable HTTP `/mcp`. Preserve all eight required tools and types. No optional field, web cookie or `update_cart` prerequisite for ordinary judging.
- One chat process, per-owner serialization. Retain server-only provider configuration, a five-minute preview, locked decision time, one restaurant and separate approval strictly above ₹2,000. No credentials, address or precise coordinates in model-visible state or evidence artifacts.
- Per turn at most four model attempts, three investigative reads, one corrective retry within those budgets, 30 seconds total for investigation and ten MCP attempts including seven reserved for trusted operations. Cap arguments at 8 KiB per response, output at 1,024 tokens per call and serialized input at 32 KiB per call.
- Use only the dedicated disposable `_test` database for fixtures, including race tests. Seed before each data-changing case and restore in `finally`. Use local fake streams by default. Do not run real inference until a verified free endpoint and usage scope exist.
- Review each task independently. Save the red symptom, green output, negative control, affected proof, commit and remaining unknowns. If a counterexample breaks an assumption, fix the design and recheck dependencies before proceeding. Keep unrelated edits out of each commit.

## Review Focus

1. A familiar ID inside a quotation or negated sentence never grants mutation authority (Task 2).
2. A cheaper fourth row or an existing line makes a single-unit shortlist misleading (Task 3).
3. A profile, price or active cart changes between display and acceptance (Task 4).
4. A valid-looking action arrives before an interrupted stream or a repeat call exhausts the turn (Task 5).
5. A response disappears between committing a change and saving chat state, followed by a retry after restart (Task 6).

---

## File map and sequence

| Tasks | Ownership |
| --- | --- |
| 1, 8 | `scripts/reference.ts` and `scripts/cases.ts` own independent facts. `scripts/score.ts`, `scripts/eval.ts` and `scripts/compare.ts` own verdicts, execution and comparison. |
| 2–3 | `server/genie/permission.ts` and `server/cart/limits.ts` separate user scope from stored rules. `server/genie/evidence.ts` and `options.ts` own bounded projections and ranking evidence. |
| 4 | `server/cart/selection.ts` and `service.ts` own guarded writes. MCP reuses their schemas. |
| 5–6 | `server/genie/decisions.ts`, `provider.ts`, `investigate.ts` and `client.ts` own typed responses and budgets. `chat.ts` and `turns.ts` own trusted effects and durable recovery. |
| 7–8 | `web/src/Chat.tsx` renders verified choices. Browser, SDK, paired eval and database evidence close the loop. |

Use named Vitest cases below. Inline assertions specify outcomes inside the fixture for that step. Reuse the existing `account()`, `user()`, `seed()` and `setup()` patterns. Every red command must exercise the intended fault or missing export. Environment or syntax failures do not count. Repeat the same command after the minimal implementation. Run `npm run typecheck` at every green checkpoint. Stage only each task's named files for the indicated local commit.

### Task 1 — Establish a reference independent of the planner · E1, E2, E3, P5

**Files** — Create `scripts/cases.ts`, `scripts/reference.ts` and `tests/reference.test.ts`. Modify `scripts/score.ts` and `tests/evals.test.ts`.

**Interfaces** — Consume the three original JSON files directly. Export `CaseRule` and `rules: ReadonlyMap<number,CaseRule>` from cases. Export `eligible(id:number): Set<string>`, `expectedMinutes(dishIds:string[], city:string):number` and `checkObservation(id:number, observation:Observation):string[]` from reference. Extend the existing Observation with optional raw evidence, candidate list, question text and ordered events. Preserve the existing runner's call signature until Task 8. Missing required evidence must be visible as unverified.

- [ ] **1.1 Write negative controls.** In “raw eligibility and ETA” assert `expect(expectedMinutes(["D0452"],"Bengaluru")).toBe(41)`, `expect(eligible(1).has("D0452")).toBe(false)` and `expect(eligible(1).has("D0618")).toBe(true)`. In “false pass controls”, inject the two E1 observations and assert `expect(issues).toContain("delivery")` for each. For case 4 use “What is your order ID?” and assert `expect(issues).toContain("clarification")`. Add a relevant question as a positive control. Retain the historical incorrect 30-minute D0255 fixture as a rejection, use 57 for its valid counterpart.
- [ ] **1.2 Reproduce.** Run `npm test -- tests/reference.test.ts tests/evals.test.ts`. Verify the missing independent check or false pass before changing the scorer.
- [ ] **1.3 Build reference facts.** Index the 40 original IDs against hand-reviewed labels using the evidence register's 13 text classes and the design's four response groups. Explicitly record quantity, named target, objective restrictions, permissible response and unknown subjective fields. Assert unique IDs, text/profile correspondence and 13 distinct texts. Freeze the seed fingerprint. Read no runtime filter, ETA, intent parser or ranking implementation.
- [ ] **1.4 Implement verdict predicates.** Use P5 for integer totals and independent spherical distance. For non-city supplements accept supplied test coordinates, time and coefficient in a separate reference context. Validate all candidates, actual draft changes, preview/placement equivalence, forbidden substitutions and required prompt order. Distinguish an unavailable alternative from an original fulfilment. Treat unresolved numerical boundaries as unverified. Keep case-specific labels outside scoring logic.
- [ ] **1.5 Verify.** Repeat 1.2. Check `expect(rules.size).toBe(40)`, `expect(eligible(5).size).toBe(0)`, `expect(eligible(6).size).toBe(0)`. Perturb restaurant, quantity, allergen, destination, early write and unanswered prompt separately. Each must lose success. Existing supplements need explicit labels outside the original map.
- [ ] **1.6 Commit** — `test(evals): establish independent case evidence and reject false positives`.

### Task 2 — Separate permission from interpretation · R1, R2, P1

**Files** — Create `server/genie/permission.ts`, `server/cart/limits.ts`, `tests/permission.test.ts`. Modify `server/genie/chat.ts`, `server/genie/provider.ts` and `tests/genie.test.ts`.

**Interfaces** — Consume existing `Cart`, `Limits` and event text. Export `admit(text:string,cart:Cart|null):Scope` with effect, target, units, rule spans, unresolved field and current-draft versus candidate scope. Export `tighten(active:Limits,incoming:Limits):Limits` with a typed clarification failure for incompatible values. Keep explicit revisions separate.

- [ ] **2.1 Write permission tests.** In “read never adds” send bare D0618, a quoted order, “show me D0618, do not add it” and “show me spicy dishes under 300”. Assert `expect(reply.trace).not.toContain("add_to_cart")`, `expect(after.items).toEqual(before.items)`, `expect(after.revision).toBe(before.revision)` and unchanged limits, excluding moving arrival timestamps. Repeat against an empty cart. In “wording variants” assert `expect(reply.cart).toBeNull()` for R1's two unsafe add requests with no saved exclusions. Split the existing simulated “Kadai Paneer under 300” test into an implicit read-only case and an explicit “order Kadai Paneer under 300” path retaining the existing preview, privacy and no-premature-order assertions.
- [ ] **2.2 Reproduce.** Run `npm test -- tests/permission.test.ts tests/genie.test.ts`. Record the previous add proposal and missing cap.
- [ ] **2.3 Implement the upper bound.** Recognize complete imperative forms and scope rules from the customer contract. Consume the entire command before issuing permission. Treat quoted, negative, conflicting or unknown actions as read-only. Require explicit clear, cancellation and restriction relaxation. Check ambiguous targets before dispatch. Gate current add, find, quantity, swap and removal paths independently of proposal contents. Preserve explicitly delegated orders.
- [ ] **2.4 Implement P1 merging.** Normalize aliases, coordinate exclusions, retain original deadlines, distinguish strict and inclusive amounts and scope filters to their thread. Preserve failed initial limits until a successful add. Keep existing owner/profile restrictions immutable. Clarify incompatible limits. Persist explicit current-cart tightening separately from a candidate-only request. An unresolved field blocks all pending choices.
- [ ] **2.5 Verify.** Repeat 2.2 plus `npm test -- tests/cart.test.ts tests/checkout.test.ts`. Check all 320 bounds and 4,096 exclusion combinations in P1's finite checks. Assert `expect(after.total).toBe(272)` and `expect(after.constraints.budget?.amount).toBe(300)` after a blocked “make it two under 300”. Verify authorized relaxation, stale previews and partial repair.
- [ ] **2.6 Commit** — `fix(genie): separate discovery and write authority and retain restrictions`.

### Task 3 — Verify observations and quantity-aware choices · R3, R4, P2–P3

**Files** — Create `server/genie/evidence.ts` and `tests/evidence.test.ts`. Modify `server/genie/options.ts`, `server/genie/chat.ts` and `tests/genie.test.ts`.

**Interfaces** — Consume Scope, Limits, Cart and the existing typed MCP Call. Export `unitCeiling(capPaise:number, retainedPaise:number, units:number, strict:boolean):number` returning paise, `EvidenceLedger` with `record`, `resolve` and `covers`, and `Offer` with the existing Option fields plus verified identifiers, projected basket total, basis, scope, reference and supported reasons. Keep the old option shape readable by the client during migration.

- [ ] **3.1 Write witness tests.** For “fourth dish” assert `expect(unitCeiling(30000,0,2,true)).toBe(14999)` and `expect(option.dish_id).toBe("D1955")` after the actual R079 chat request. For “named milder swap” assert `expect(next.name).toMatch(/paneer/i)` and `expect(replacement.spice_level).toBeLessThan(4)`. D0606 must fail. Reject a synthetic stale reference and `expect(ledger.covers(extraFilteredScope)).toBe(false)` for an incomplete search.
- [ ] **3.2 Reproduce.** Run `npm test -- tests/evidence.test.ts tests/genie.test.ts`. Confirm the first-three projection and the milder-only mismatch.
- [ ] **3.3 Implement P2.** Compute C by edit type, handle negative headroom without issuing an invalid price, convert paise to the optional rupee `max_price`, then recheck whole-cart eligibility. For mixed same-restaurant and switch discovery use separate projections or a safe broader read with explicit incomplete coverage. Keep the public three-dish projection. Request a full menu when needed and within budget. Reapply new request rules to menu results.
- [ ] **3.4 Implement evidence binding.** Store server-generated turn-scoped references. Enforce each requested predicate independently. Rank verified alternatives separately. Only claim absence under the coverage conditions in the spec. Preserve ambiguous and duplicate names as distinct IDs. Use explicit shared properties for similarities. Keep nutrient claims out of the factual reason vocabulary.
- [ ] **3.5 Verify.** Repeat 3.2 plus `npm test -- tests/catalogue.test.ts tests/mcp.test.ts`. Reproduce the 111,000-pair sweep and the 68,518 P2 boundaries against the new helper. Assert zero mismatches within their scope. Include an existing cart subtotal, same-dish increment, switch, strict ₹300 and inclusive ₹300.
- [ ] **3.6 Commit** — `fix(genie): verify candidate evidence and account for full basket cost`.

### Task 4 — Guard the displayed offer atomically · R2–R4, P3a, P7

**Files** — Create `server/cart/selection.ts` and `tests/selection.test.ts`. Modify `server/cart/service.ts`, `tests/mcp.test.ts` and `docs/mcp-contract.md`. Verify generated definitions in `server/mcp/tools.ts` without duplicating schemas.

**Interfaces** — Export Zod `expectedSelection` and inferred `ExpectedSelection`. Use `restaurant_id`, `restaurant_name`, `dish_id`, `dish_name`, `quantity`, `unit_price`, `basket_total`, `minutes`, `location_basis` and optional `pending_constraints`. Extend add and update with optional `expected_selection` as specified. Reuse existing failure codes and money, label and quantity bounds.

- [ ] **4.1 Write race tests.** In “guarded price race” hold D1955's price update on connection A, start B's guarded add, observe B waiting on an ungranted lock and commit ₹160. Assert `await expect(write).rejects.toMatchObject({code:"QUOTE_CHANGED"})` for a one-unit affordable change and `expect(await viewCart(p)).toBeNull()`. In “declined replacement” compare stable draft revision, original items, constraints and preview validity. For the reverse ordering prove A waits until B finishes.
- [ ] **4.2 Reproduce.** Run `npm test -- tests/selection.test.ts tests/mcp.test.ts`. The original schema rejects the new field. Establish that the unguarded control still works.
- [ ] **4.3 Implement the additive guard.** Validate field applicability and explicit observed version including null. Check keyed receipts against the complete command first. Lock in the existing order. Verify target identity and units against the actual mutation. Intersect pending limits via Task 2, recompute terms and enforce P3a before one save. Reject mismatches without updating limits or revision. Include pending terms on a confirmed switch in the same transaction. Preserve existing omission semantics.
- [ ] **4.4 Verify.** Repeat 4.2 and run `npm test -- tests/cart.test.ts tests/checkout.test.ts`. Test price decrease, eligibility change, changed ETA basis, wrong term, competing edit, absent version, expired receipt and retry conflict. Check the 1,024 abstract switch combinations against the pure predicates. Exercise `add_to_cart({dish_id:"D0001"})` and confirm the original tool discovery and checkout flow need no new input.
- [ ] **4.5 Commit** — `feat(cart): bind selected offers to locked prices and switch terms`.

### Task 5 — Let the model investigate and select · R4–R6, P3–P4

**Files** — Create `server/genie/decisions.ts`, `server/genie/investigate.ts`, `tests/investigate.test.ts` and `tests/provider.ts`. Modify `server/genie/provider.ts` and `server/genie/client.ts`. Keep the existing dispatcher compatible until Task 6.

**Interfaces** — Export strict `decision` schema, inferred `Decision`, `TurnBudget`, `nextDecision(context:DecisionContext,signal:AbortSignal):Promise<Decision>` and `investigate(input:Investigation):Promise<Resolution>`. Investigation carries Scope, sanitized prior turn references, observed cart, authenticated Call, ledger, budget and a decision provider. Resolution is a verified ranked offer list with mode and optional target, a targeted clarification, or a typed stop. Include attempts, read counts, reason, duration and usage in the sanitized trace. Never return an executable raw model command.

- [ ] **5.1 Write tests.** Script an HTTP provider returning search, menu and a proposal selecting the second observed eligible candidate. In “consequential choice” assert `expect(result.offers[0].dish_id).toBe(second.dish_id)` and `expect(reads).toEqual(["search_restaurants","get_menu"])`. Change the selected restaurant to closed on a second run. Require a verified alternative or honest stop. Capture the actual model request. Assert `expect(payload).not.toContain("Lake View")` and verify credentials, private profile and raw injection strings are absent from the body.
- [ ] **5.2 Reproduce.** Run `npm test -- tests/investigate.test.ts`. Show that the old single-call model path cannot consume a second observation.
- [ ] **5.3 Define the model contract.** Implement the five action branches, required rule observations, branch cardinalities and reason predicates in the design. Serialize Zod-derived parameters with Twiggy instructions, remaining budget, tool purpose, side effects and failures. Validate every action against the server schema, user scope, source quotes and ledger. A model-only restriction or unsupported interpretation blocks writes. Never fall through to the first candidate after rejecting a selection.
- [ ] **5.4 Implement bounded streaming.** Count attempts before I/O using a monotonic deadline. Enforce byte lengths in UTF-8, completion marker, single action and token setting. Bound the entire stream and close on interruption. Charge any correction against the same fuel. Reject repeated requests without progress. The model receives only sanitized observations. Preserve coverage metadata during compaction. If the request cannot fit, stop. Never fall back from model mode to offline silently. Pass the same TurnBudget into the MCP client at connect time so initial and final cart reads and error recovery are counted. Give the existing call sites a per-session default until Task 6.
- [ ] **5.5 Verify.** Repeat 5.2 with a fake clock and local HTTP streams. Assert `expect(attempts).toBeLessThanOrEqual(4)`, `expect(reads.length).toBeLessThanOrEqual(3)`, `expect(writes).toEqual([])`. Exercise missing swap target, contradictory quote, foreign reference, unsupported reason, hallucinated approval, fourth read, second correction, byte overflows including multibyte input, timeout at 30 seconds and valid JSON without stream completion. Check cumulative usage and unknown values. No provider key or external network required.
- [ ] **5.6 Commit** — `feat(genie): investigate with bounded reads and verified model choices`.

### Task 6 — Integrate the trusted turn and recovery path · R1–R6, P1–P4, P7

**Files** — Create `server/genie/turns.ts`, `drizzle/006_genie_events.sql` and `tests/turns.test.ts`. Modify `server/genie/chat.ts`, `server/genie/options.ts`, `server/genie/provider.ts` and `tests/genie.test.ts`.

**Interfaces** — Use Tasks 2–5. Export `claimTurn(owner:string,eventId:string):Promise<boolean>` and `saveTurn(owner:string,eventId:string,state:TurnState):Promise<void>`. Persist a unique (owner,event_id) receipt, a pending operation record and consumed prompt identity. Keep conversation JSON backward-readable. On legacy choices missing terms, require a new selection. Expose verified offers, short reasons, typed stop and sanitized attempt counts in the final chat event. Keep existing tool, text and done events.

- [ ] **6.1 Write end-to-end tests.** In “selection is not approval” submit a bare dish request, a plain yes, the numbered selection and a distinct confirmation. Assert `expect(first.cart).toBeNull()`, `expect(choice.outcome).toBe("preview")` and `expect((await counts()).orders).toBe(0)` before valid checkout. In “restart after committed write”, drop the response after commit, recreate chat handling against the same test database and resubmit the event. Assert `expect((await counts()).orders).toBe(1)` and verify the exact winning ID.
- [ ] **6.2 Reproduce.** Run `npm test -- tests/turns.test.ts tests/genie.test.ts`. Inspect the old event eviction and implicit add paths. Preserve the existing wrong-owner, stale, replay, interrupted placement and approval-failure assertions.
- [ ] **6.3 Persist authorization.** Migrate additively through the existing migration runner. Atomically claim event and consume eligible pending replies before dispatch. Save pending operation type, exact input identity, expected version and recovery key before each write. Never hold PostgreSQL locks across model or MCP waits. On restart distinguish claimed-only from attempted writes. Reconcile keyed add, revision-guarded edit and winning placement by exact identity, never by latest order. An inconclusive lookup reports uncertainty and grants no automatic retry. Require a fresh state review and new user action for unresolved edits. Older pending prompts stay consumed after history eviction.
- [ ] **6.4 Connect the loop.** Resolve bound replies and explicit non-selection actions first. Apply independent scope checks. Route other requests through the chosen policy. Keep offline output deterministic, apply the same evidence, permission and budget checks and remove the superseded one-shot model path. Preserve safe direct-ID orders, apply candidate terms atomically and refresh delayed choices. Replace the old fake `plan_order` transcript with observation-dependent valid streams. Verify no mutation for incomplete or contradictory output.
- [ ] **6.5 Verify.** Repeat 6.2 plus `npm test -- tests/mcp.test.ts tests/checkout.test.ts tests/orders.test.ts`. Inspect before/after draft, approval and order rows. Include declined switch with ₹300 candidate cap on ₹400 draft, independently lowered active cap, stale option, interrupted approval, first reply replay after 100 events, ₹2,000 and ₹2,000.01, external revision change, credential cleanup and ten-call ceiling. Confirm one update on retry and blocked bearer-only high-value placement.
- [ ] **6.6 Commit** — `feat(genie): bind chat events to guarded actions and durable recovery`.

### Task 7 — Verify the customer and external client journeys · F1–F7, P7

**Files** — Modify `web/src/Chat.tsx`, `web/src/style.css`, `scripts/browser.ts` and `scripts/smoke.ts`. Reuse `web/src/Cart.tsx` for the actual basket.

**Interfaces** — Consume Task 6's existing stream plus optional verified offers and reasons. Send `choose N` with the exact prompt ID. Keep checkout buttons scoped to the latest valid preview. The external SDK still receives only its own bearer and published inputs.

- [ ] **7.1 Extend the Chrome scenario.** Show two suggestions without changing the live cart, choose one, exercise a decline, and force a stale selection. Assert `await button("Choose 1").waitFor()` and that the cart count and checkout button remain unchanged until the authorized add. Verify price, quantity, total, approximate ETA, reasons, switch terms, one focused clarification and no success banner after interruption.
- [ ] **7.2 Reproduce.** Run `npm run build` then `npm run test:browser`. Confirm the prior UI lacks the required evidence or choice behavior.
- [ ] **7.3 Render and reconcile.** Keep suggestions distinct from the live basket. Show the understood restrictions. Disable past actions, use fresh event IDs, retain the active prompt reference and guard delayed refreshes. Render only server-supported facts. Reuse owner-only preview address retrieval. Preserve streaming progress, cancellation, high-value double replies and mobile usability at 390 px.
- [ ] **7.4 Verify normal entry points.** Extend the smoke runner to use a second fresh bearer for the identical profile and check `assert.equal(otherCart.cart,null)` after the first owner's add. Never print either token. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run test:browser` and `npm run smoke`. The smoke script writes a simulated development order. Use the seeded local development database only. Assert discovery and the eight-tool R001/D0001 journey with a valid preview, no optional fields and cancellation before preparation. Confirm the compiled `npm start` route separately on loopback, with offline mode and no provider dependency.
- [ ] **7.5 Commit** — `feat(web): separate recommendations from confirmed cart actions`.

### Task 8 — Compare the policies and report actual evidence · E1–E4, P5–P7

**Files** — Create `scripts/compare.ts`, `tests/compare.test.ts`. Modify `scripts/eval.ts`, `scripts/score.ts`, `tests/evals.test.ts`, `package.json`, `README.md`, `ARCHITECTURE.md`, `Notebook.md`, `docs/local-verification.md`, `docs/edge-cases.md` and affected workflow documentation. Keep versioned sanitized evidence in `docs/evidence/` without overwriting the historical run.

**Interfaces** — Export `compare(baseline:Run,candidate:Run):Comparison`. Run includes policy, provider evidence, seed and scoring versions, case IDs, outcomes, scripted actions, ordered tool observations, usage, timing and costs. Comparison includes per-ID differences, strict pass counts, first-choice accuracy, grouped rates, disagreement flags and P6 win/loss partitions. Add `eval:compare` as `tsx scripts/compare.ts` with two explicit input paths.

- [ ] **8.1 Write negative controls.** Assert `expect(()=>compare(offline,offline)).toThrow()`, `expect(()=>compare(offline,missingCase)).toThrow()` and `expect(result.wins+result.losses+result.bothPassed+result.neither).toBe(40)` on valid synthetic pairs. Reject duplicate IDs, mismatched rules, missing model participation and a script choosing option 2 after a wrong option 1. An incorrect required observation must set a failing exit status even on HTTP 200.
- [ ] **8.2 Reproduce.** Run `npm test -- tests/evals.test.ts tests/compare.test.ts`. Use a subprocess test with provider forced offline to reproduce the `--model` mislabel risk without any real inference.
- [ ] **8.3 Wire the signed-in runner.** Validate mode before signup or seeding. Drive the four scripted groups in the spec through real chat. Capture sanitized questions, first choice, rejection reason, references, actual calls, elapsed time, provider attempts, consent sequence and persisted evidence. Keep all 40 attempts, both supplements separately, and label simulated confirmations. Audit the independent checker against source facts and planted faults. No model self-grading.
- [ ] **8.4 Implement comparisons.** Check matched manifests before pairing. Keep failures and unknowns in the denominator, report unexercised paths, record usage coverage and preserve unknown costs. Validate P6 over all 12,341 partitions. Define a separate unseen set before provider runs, covering paraphrases, negation, changing constraints, unknown restrictions, ranking reversals and interrupted recovery. Blind human preference and clarification review to policy identity. Flag disputed labels.
- [ ] **8.5 Verify locally.** Repeat 8.2 plus all Task 7 checks and `npm run eval`. Require 40 distinct original IDs with no hidden errors, valid supplements and honest failed-case reporting. Keep failed examples for the walkthrough. Re-run both policies after any change to reference rules. A real model score remains open until the next step.
- [ ] **8.6 Verify only when eligible.** With confirmed ₹0 access and authorization run `npm run eval -- --model` and `npm run eval:compare -- eval-results-offline.json eval-results-openai-compatible.json`. Attach the paired table, first-choice changes, blinded disagreements and remaining failures. An unavailable endpoint stays open. Deployment, live client after idle and evaluator high-value success require separate evidence and existing permissions.
- [ ] **8.7 Report and commit** — Update affected documents only with observed behavior and explicit limitations. Label proof, bounded abstraction, local tests, live checks and model runs separately. Review the staged evidence for private data. Commit as `test(evals): compare grounded recommendations against the offline baseline`.

## Review and handoff

| Review criterion | Implementation checkpoint |
| --- | --- |
| F1 decision authority, F2 evidence | Tasks 3, 5, 6 and 8 |
| F3 unfamiliar requests, F4 trusted safety | Tasks 2, 4, 6 and 7 |
| F5 instructions, F6 decision evidence | Tasks 3, 5 and 7 |
| F7 bounded recovery | Tasks 5 and 6 |
| F8 independent comparison | Tasks 1 and 8 |

A green design authorizes planning only. For execution review the plan with the user, then select the execution workflow. Each local checkpoint must distinguish intended properties from actual observations. No unrun live check may become a passed gate.

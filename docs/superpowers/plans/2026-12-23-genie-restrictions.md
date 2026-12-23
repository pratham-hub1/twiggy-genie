# Genie restriction and consent implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task after approval. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve user intent through discovery, consent and atomic edits, and measure the model's actual contribution.

**Architecture:** Review model observations against scoped parser evidence. Keep factual investigation and comparison separate from edit authority. Bind precisely disclosed changes to the existing Commerce operation and receipt.

**Tech Stack:** TypeScript, Node 24, Zod, Express, Streamable HTTP MCP, PostgreSQL, Drizzle, React/Vite and Vitest.

**Spec:** [Consolidated design](../specs/2026-12-23-genie-restrictions-design.md) · [decisions](../../../Notebook.md#c2-and-b-discussion-checkpoint) · [findings](../../genie-review-evidence.md#c2-and-b-design-review)

**Status** · Plan and all four defaults approved. Phases A, B, C and card D1 verified locally at their planned scope. Stop for discussion before D2. L2 dispatcher failures remain open. This extension sits after [Task 8.5](2026-12-21-genie-investigation.md#execution-checkpoint). Earlier checked work stays historical. Do not advance 8.6–8.9 from this document.

## Global Constraints

- ₹0 ceiling. Default offline, stub provider at the network boundary. No real inference, private 24, deployment, billing, push or data publication from this plan. Never log credentials, raw prompts from customers, addresses, precise coordinates or private inputs.
- Preserve the original dataset, historical evidence, frozen scorer, manifests, reference and gate. Use a dedicated disposable `_test` database for tests. Isolate fixtures, restore any modified seed in finally. Smoke only against a separate disposable loopback development environment.
- Preserve authenticated Streamable HTTP `/mcp`, `POST /api/eval/token`, all eight required tools and ordinary external inputs. No mandatory web cookie, update_cart or internal authorization fields for judge access.
- One process, per-owner serialization. At most four model attempts, three investigative reads, one corrective retry within those budgets, 30 seconds total for investigation and ten MCP attempts including seven reserved for trusted operations. Limit arguments to 8 KiB per response, output to 1,024 tokens per call and serialized input to 32 KiB per call.
- 30 seconds to acknowledge first display. Five minutes from acknowledgement shared with a switch. Independent five-minute checkout preview from issuance. Separate approval strictly above ₹2,000. Retain edit details for 24 hours with existing expiry and replay policy.
- Keep one restaurant per cart, integer paise for arithmetic and current locked decision time. No cart mutation from browsing. Never loosen a stored rule through an observation, comparison, missing field, ordinary selection or offline fallback.
- Work in sequence. Where a task supplies a helper, exercise it directly and keep it unreachable from customer writes until its consuming guards pass. If a dependent check fails, reopen its prerequisite. Never ship a partially guarded path.

## Review Focus

1. A local r1 is reused after a different owner, correction or new turn. Reject the old observation (C2).
2. “No earlier” overlaps a false allergy and a real peanut exclusion. Keep the real exclusion (B2).
3. A 19:15 deadline slips while the offer remains valid. Recompute at decision time (B3, H1).
4. A combined yes races an external edit or lands twice after a lost response. Preserve exactly one disposition (T2, T4).
5. A comparison is restored as a numbered choice by an old client. No write or deadline relaxation (L2, G1).

## Using the checklist

**Next pending** · D2, after the D1 discussion. Work on one numbered card at a time. Split its examples into separate test cycles. Run the named test file with `npm test -- tests/<name>.test.ts -t "<case ID>"` using the card ID in new test names. For a regression, record the expected assertion failure before editing. A loader failure or zero discovered tests is not a reproduction. When an existing check already passes, record a characterization and use a negative control. Do not manufacture a red failure. No production edits for a passing characterization.

**Closing a card** · Save the observed red and green results, case IDs, seed, runtime, revision plus local diff, exact commands, exits, counts, skips and residual risk in [local verification](../../local-verification.md). Link the evidence beside its last box. Check the negative case, preserved legacy behavior and consumer boundary independently. Update [proofs](../../genie-investigation-proofs.md), [matrix](../../correctness-plan.md#verification-matrix), [Notebook](../../../Notebook.md), original plan checkpoint and affected contracts/guides. Review only the intended diff, run `git diff --check`, and isolate the task in a commit when authorized. No blanket staging. Keep blocked boxes open. Mark observations Pass, Fail, Open or Unexercised with scope. A card closes only with evidence for every step. A phase closes only after its integration check. Do not turn this draft into a completion report.

## Coverage and file ownership

Paths below are relative to the repository. Test names in commands are the exact suite owners. New internal names are proposals, not public APIs. Keep the original provider, offline policy and MCP contracts compatible.

| Category | Finding → cards | Primary evidence |
| --- | --- | --- |
| Baseline and reproducibility | Local-only NIM files, withdrawn prompt, Qwen timeouts → A1, A2, H2 | F7, F11, F13, F19–20 |
| Meaning and safety | R1–R2, missed budget, false allergy, corrections, duration → B1–B4 | F3–4, F12, F15–17 |
| Provider and evidence | R5–R6, nesting, partial quotes and stale refs → C1–C3 | F5–7, F10–11, F14 |
| Investigation | R3–R4, truncated results and ranking → D1–D3 | F1–3, F6, F12, F16 |
| Continuity and permissions | Provisional scope, shortcuts, comparison → L1–L3 | F3–4, F10, F14–18 |
| Transaction and recovery | Tightening versus revision, stale receipts → T1–T4 | F4, F7, F10, F15–18 |
| Customer and external journeys | Presentation, freshness, judge parity → G1–G3 | F5, F13–18 |
| Verification | E1–E4 historical scorer counterexamples → H1–H3 | F8, F13, F19–20 |
| Separate batch work | [Isolation risk](../../correctness-plan.md#reliability-review-scenarios) → independent gate below | F9–10, F20 |

Card IDs use a letter and digit. F1–F20 refer only to Notebook feedback. Historical R/E findings are [baseline counterexamples](../../genie-review-evidence.md#findings-and-tests-that-would-close-them), not claims that those bugs still reproduce.

## A · Baseline and reproduction

### A1 · Reconstruct the exact starting point

**Files** · Inspect Notebook.md, package.json, tests/setup.ts, server/genie/nim.ts and tests/nim.test.ts. Record in docs/local-verification.md.

- [x] **A1.1 Reproduce** · Record branch, HEAD, staged, unstaged and untracked paths with git status --short and git diff --stat. Confirm the prototype and both repaired-search regressions are present. Base 7600ebb alone omits the adapter.
- [x] **A1.2 Check the boundary** · Record the baseline observation and its scope. Account for every skipped or unavailable check.
- [x] **A1.3 Change or inspect** · Check Node, npm, lockfile, dedicated disposable database and offline mode. Preserve the existing user diff before scoped work. Inventory suite discovery and exits. Keep 184, 208 and 23/23 results scoped to their historical runs.
- [x] **A1.4 Verify** · `npm run typecheck` then `npm run build` then `npm test`. Record actual counts and failures. Separate pre-existing failures from new regressions. Establish which revision can be reproduced before claiming a baseline.
- [x] **A1.5 Close** · Apply the closing checks above. [A1 run, negative controls, review and gaps](../../local-verification.md#a1-local-baseline).

### A2 · Pin the Lightning boundary

**Files** · Extend tests/investigate.test.ts and tests/nim.test.ts with tests/provider.ts scripted streams. Observe server/genie/provider.ts and investigate.ts unchanged.

- [x] **A2.1 Reproduce** · Repeat fresh vegetarian Bengaluru “Show me Kadai Paneer under 300”. Recreate missing nested in args, misplaced exclude_allergens then diet, partial quote 300, exact lt, wrong lte and empty observations separately.
- [x] **A2.2 Check the boundary** · Run `npm test -- tests/investigate.test.ts tests/nim.test.ts -t "A2"` and inspect the failed assertion or recorded negative control.
- [x] **A2.3 Change or inspect** · Capture first call, repair, rejection stage and actual catalogue payload. Two malformed attempts yield invalid_decision, one correction, zero catalogue reads. Exact strict and inclusive yield max_price 299.99 and 300. Preserve partial-quote clarification as historical evidence when C2 changes the expected outcome.
- [x] **A2.4 Verify** · `npm test -- tests/nim.test.ts tests/investigate.test.ts`. Use a no-budget control and synthetic timeout before headers. Assert no writes. Never attribute the invented partial substring to the live model.
- [x] **A2.5 Close** · Apply the closing checks above. [A2 run, controls and gaps](../../local-verification.md#a2-lightning-boundary-characterization).

- [x] **Phase check** · Reproduce or account for each prior symptom on this exact tree. [Scoped results and unrecoverable live details](../../local-verification.md#a2-lightning-boundary-characterization). No feature edits.

## B · Interpretation before policy

### B1 · Retain source meaning before merging

**Files** · Modify server/genie/permission.ts. Create server/genie/restrictions.ts and tests/restrictions.test.ts. Keep admit(text, cart, now) compatible. Exercise persisted cart state and provider input in tests/genie.test.ts.

- [x] **B1.1 Reproduce** · Probe “200rs me under 15 mins kch dikhao”, “teen sau se zyada nahi”, “affordable”, “₹300 preferred, maximum ₹350” and “₹250, actually ₹300”. Assert each original slice, field, normalized value and residual text independently.
- [x] **B1.2 Check the boundary** · Run `npm test -- tests/restrictions.test.ts -t "B1"` and inspect the failed assertion or recorded negative control.
- [x] **B1.3 Change or inspect** · Define Observation with turn, start, end, quote, field, value, scope and relationship. Add extractObservations(text: string, now: number): Observation[]. Match original offsets before merging. Distinguish explicit cap, uncertain scope, preference, correction and negation. Leave unsupported wording visible. Never invent a budget for affordable.
- [x] **B1.4 Verify** · `npm test -- tests/restrictions.test.ts tests/permission.test.ts`. Check decimal paise, Hindi number words, multiple amounts, overlapping phrases, empty text, a split budget and unmatched qualifiers. A provisional ₹200 interpretation never becomes a stored cap.
- [x] **B1.5 Close** · Apply the closing checks above. [B1 evidence, negative controls and open questions](../../local-verification.md#b1-source-observations).

### B2 · Resolve conflicts without erasing safety

**Files** · Modify server/genie/restrictions.ts, permission.ts and tests/restrictions.test.ts. Use existing server/cart/limits.ts tightening for established simultaneous rules.

- [x] **B2.1 Reproduce** · Pair “no earlier than 15 minutes” with “no peanuts, no earlier than 15 minutes”. Repeat with “unless delivery is free” ([B1 counterexample](../../local-verification.md#b1-source-observations)). Add “kaju suit nahi karta”, an unknown ingredient, a profile exclusion, a negated exclusion and a fake model override.
- [x] **B2.2 Check the boundary** · Run `npm test -- tests/restrictions.test.ts -t "B2"` and inspect the failed assertion or recorded negative control.
- [x] **B2.3 Change or inspect** · Define Review with effective limits, preferences, provisional terms, concerns and uncovered qualifiers. resolveReview(scope: Scope, observations: Observation[], active: Limits): Review verifies source and scope. Remove only independently proven non-food overlaps. Keep unresolved allergy, prior exclusions and concurrent budget. Ask when unsupported timing remains.
- [x] **B2.4 Verify** · `npm test -- tests/restrictions.test.ts tests/permission.test.ts`. Assert no spurious allergy for the timing phrase, no invented maximum for an earliest time, real peanuts retained and no safety claim from missing data. Test an independent correction versus a simultaneous tighter limit.
- [x] **B2.5 Close** · Apply the closing checks above. [B2 evidence, negative controls and open questions](../../local-verification.md#b2-conflict-review).

### B3 · Represent deadlines and preferences precisely

**Files** · Modify server/genie/permission.ts and restrictions.ts. Exercise server/catalogue/eta.ts and server/cart/limits.ts via tests/permission.test.ts and tests/catalogue.test.ts.

- [x] **B3.1 Reproduce** · At 19:00 test under 15, within 15, around 15, 15–20, 15 then actually 20, before/by 8 PM and within 15 from now. Check 14, 15, 20, 25 and an estimate of 12 at 19:04.
- [x] **B3.2 Check the boundary** · Run `npm test -- tests/permission.test.ts tests/catalogue.test.ts -t "B3"` and inspect the failed assertion or recorded negative control.
- [x] **B3.3 Change or inspect** · Keep max_duration and arrive_by distinct. Anchor the latter once to the original event using project local time conventions. Classify soft timing separately. Preserve unsupported earliest bounds, two incompatible kinds and ambiguous ranges for clarification. Keep other fields unchanged.
- [x] **B3.4 Verify** · `npm test -- tests/permission.test.ts tests/catalogue.test.ts tests/restrictions.test.ts`. Strict 15 accepts 14 only among those values. Inclusive also accepts 15. Fixed 19:15 rejects 19:16 even after a retry. Include midnight, elapsed time and missing location basis.
- [x] **B3.5 Close** · Apply the closing checks above. [B3 evidence, negative controls and open questions](../../local-verification.md#b3-timing-review).

### B4 · Limit direct commands to fully understood effects

**Files** · Modify server/genie/permission.ts and tests/permission.test.ts. Feed existing Scope to review. Bind the review result in server/genie/restrictions.ts and check the existing consumer independently in tests/genie.test.ts.

- [x] **B4.1 Reproduce** · Contrast “add D0618”, “show D0618, do not add”, “order D0618, I cannot have dairy”, “add D0618, lekin …”, two options, two portions and two diners.
- [x] **B4.2 Check the boundary** · Run `npm test -- tests/permission.test.ts -t "B4"` and inspect the failed assertion or recorded negative control.
- [x] **B4.3 Change or inspect** · Define editReadiness(scope: Scope, review: Review): 'direct' | 'review' | 'blocked'. Require complete command coverage including qualifiers. Preserve locked diner convention, ambiguous count question, allowed effect and exact quantity. Unknown suffix never authorizes direct edit.
- [x] **B4.4 Verify** · `npm test -- tests/permission.test.ts tests/restrictions.test.ts`. Vary only negation, ID, quantity or residual amount. Explicit unambiguous commands remain fast. A provider omission cannot turn review into permission.
- [x] **B4.5 Close** · Apply the closing checks above. [B4 verification and outstanding risks](../../local-verification.md#b4-command-coverage).

- [x] **Phase check** · Run the complete parser, permission and catalogue suites. Review false positives against actual user spans and P1. [226/226, review limits and dispatcher counterexamples](../../local-verification.md#b4-command-coverage).

## C · Provider and evidence

### C1 · Make model search inputs match runtime

**Files** · Modify server/genie/decisions.ts, nim.ts, provider.ts, investigate.ts and tests/nim.test.ts. Keep server/catalogue/service.ts and public tools stable.

- [x] **C1.1 Reproduce** · Capture generic and Lightning request bodies. Probe wrong nesting, null, extra action, empty strings, stringified containers, wrong missing enum, useful query and cuisine or spice refinements.
- [x] **C1.2 Check the boundary** · Run `npm test -- tests/nim.test.ts -t "C1"` and inspect the failed assertion or recorded negative control.
- [x] **C1.3 Change or inspect** · Derive a strict modelSearch schema from the existing search definition with query, cuisine, min_rating, min_spice_level, max_spice_level and limit for Lightning. Preserve the generic decision union and its existing nested Jain-conflict clarification test. Ensure the Lightning parser rejects fields absent from its own transmitted tool before shared validation. Keep verified identity, profile and active constraints server-owned. Explain each action, scope, failure and partial results. Validate the selected action locally before dispatch. Preserve both adapters and the five decisions. Classify rejections with allowlisted field paths and actionable hints. Distinguish a misplaced missing category from server-owned filters. Never echo unknown keys, arbitrary values, user text, credentials or menu instructions.
- [x] **C1.4 Verify** · `npm test -- tests/nim.test.ts tests/genie.test.ts tests/investigate.test.ts`. Check transmitted schemas and runtime separately. Preserve trusted applied limits after repair. Verify single native function, conflicting calls and injection isolation. Do not claim provider-side enforcement from mocks. Replay A2 malformed fields on both adapters. Check the safe diagnostic category, supported correction and redaction of malicious keys.
- [x] **C1.5 Close** · Apply the closing checks above. [C1 validation, diagnostics and open recovery work](../../local-verification.md#c1-search-validation).

### C2 · Separate known citations from independent concerns

**Files** · Modify server/genie/decisions.ts, investigate.ts, restrictions.ts, evidence.ts, provider.ts, nim.ts and tests/investigate.test.ts.

- [x] **C2.1 Reproduce** · Hold amount fixed. Test a valid current rule reference, missing required proposal reference, stale r1, wrong owner, wrong operator, made-up span, unresolved negation, partial quote and empty observations.
- [x] **C2.2 Check the boundary** · Run `npm test -- tests/investigate.test.ts -t "C2"` and inspect the failed assertion or recorded negative control.
- [x] **C2.3 Change or inspect** · Use context-specific opaque refs for known rules. Resolve each against binding and the exact source on the server. Require applicable refs on proposals. Search inherits trusted rules even without citations. Keep independent current-turn observations for extras and disagreements. Never accept a substring as a verified replacement. Make a redundant partial quote repairable by reference within the existing correction budget.
- [x] **C2.4 Verify** · `npm test -- tests/investigate.test.ts tests/evidence.test.ts tests/nim.test.ts`. Assert a valid ref needs no exact quote retranscription. Reject replay across turn, user, changed cart or destination. Empty reports preserve limits and cannot clear uncovered wording. Verify wrong operator never weakens a cap.
- [x] **C2.5 Close** · Apply the closing checks above. [C2 evidence, signed-in controls and remaining risks](../../local-verification.md#c2-rule-references).

### C3 · Carry evidence through failure and recovery

**Files** · Modify server/genie/investigate.ts, provider.ts, decisions.ts and tests/investigate.test.ts. Exercise nim.ts with tests/nim.test.ts.

- [x] **C3.1 Reproduce** · Inject a supported cashew concern then an omitted observation, malformed retry, repeated read, stream truncation, abort while queued, HTTP 429, 503 with Retry-After and deadline exhaustion.
- [x] **C3.2 Check the boundary** · Run `npm test -- tests/investigate.test.ts tests/nim.test.ts -t "C3"` and inspect the failed assertion or recorded negative control.
- [x] **C3.3 Change or inspect** · Accumulate supported concerns within Review. Invalidate affected candidates after new evidence. Return unresolved concerns to chat on every exit including stop. Preserve existing shared NIM queue and limits. Reject incomplete output. Keep transport, invalid_decision, insufficient_evidence and correction counts distinct. Replace the generic correction where a verified C1 category exists. Give one targeted hint for the rejected decision, preserve concerns and use a safe generic fallback for unknown failures.
- [x] **C3.4 Verify** · `npm test -- tests/investigate.test.ts tests/nim.test.ts tests/genie.test.ts`. Assert four attempts, three investigative reads and one correction are ceilings, no hidden retry or write, no call for an expired waiter, trace reconciles reported usage and missing usage remains unknown. Inspect the actual second provider request for safe targeted feedback on the A2 nesting failures. Verify successful correction and repeated failure, no retry on transport or unresolved safety and no increase in budgets. Measure live benefit separately in H3.
- [x] **C3.5 Close** · Apply the closing checks above. [C3 recovery, signed-in controls and open limits](../../local-verification.md#c3-failure-recovery).

- [x] **Phase check** · Diff both provider schemas and actual MCP payloads. Verify P3 and P4 limits under failures. [Adapter comparison and authenticated payloads](../../local-verification.md#c3-failure-recovery).

## D · Evidence gathering and model choices

### D1 · Test coverage before declaring absence

**Files** · Modify server/genie/evidence.ts, options.ts, investigate.ts and tests/evidence.test.ts, tests/investigate.test.ts.

- [x] **D1.1 Reproduce** · Exercise R079 where the fourth dish is affordable as a pair. Compare partial samples, missing restaurant, targeted menu, interrupted menu and a closed restaurant. Check ₹120 retained plus two ₹90 portions.
- [x] **D1.2 Check the boundary** · Run `npm test -- tests/evidence.test.ts tests/investigate.test.ts -t "D1"` and inspect the failed assertion or recorded negative control.
- [x] **D1.3 Change or inspect** · Keep EvidenceLedger owner and turn scoped. Derive unitCeiling in paise from the projected retained basket, excluding only the replaced line. Track coverage per query and full menu. Reserve the last available read for the original target under the existing budget. Let the model choose further useful reads.
- [x] **D1.4 Verify** · `npm test -- tests/evidence.test.ts tests/investigate.test.ts tests/catalogue.test.ts`. ₹300 strict fails, inclusive passes. Zero reads, partial evidence and a provisional filter never prove global absence. No forced addition or fabricated stock claim.
- [x] **D1.5 Close** · Apply the closing checks above. [D1 coverage, basket arithmetic and remaining limits](../../local-verification.md#d1-search-coverage).

### D2 · Verify meaningful ranking and alternatives

**Files** · Modify server/genie/relevance.ts, options.ts, investigate.ts and tests/investigate.test.ts. Reuse tests/provider.ts.

- [ ] **D2.1 Reproduce** · Hold the same spicy paneer request fixed. Close the verified fast restaurant, then vary only price priority. Probe R025 D0618 to D0602 versus wrong D0606 rice and a restaurant named Biryani serving Gulab Jamun.
- [ ] **D2.2 Check the boundary** · Run `npm test -- tests/investigate.test.ts -t "D2"` and inspect the failed assertion or recorded negative control.
- [ ] **D2.3 Change or inspect** · Enforce intersecting predicates and observed IDs, not a fixed ranking score. Preserve model order among eligible items. Check each reason against the candidate and basket. Label alternatives separately, wait for choice, and show requested quantities, verified price and ETA.
- [ ] **D2.4 Verify** · `npm test -- tests/investigate.test.ts tests/evidence.test.ts tests/genie.test.ts`. Compare observed read sequence, candidates, selected IDs and stated basis. Reject fabricated nutrition, serving guarantees and cross-contact claims. Scripted changes prove opportunity for choice only. Real quality is H3.
- [ ] **D2.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### D3 · Separate broader comparisons from offers

**Files** · Modify server/genie/options.ts, evidence.ts, investigate.ts and tests/investigate.test.ts. Keep normal projectOffer strict.

- [ ] **D3.1 Reproduce** · Use ₹200 maximum and under 15 with ₹180/14, ₹200/15, ₹190/20 and ₹220/10. Vary soft timing, strict timing, permission for time only, explicit price range and verified allergy conflict.
- [ ] **D3.2 Check the boundary** · Run `npm test -- tests/investigate.test.ts -t "D3"` and inspect the failed assertion or recorded negative control.
- [ ] **D3.3 Change or inspect** · Define ComparisonFact as a display-only projection with verified name, restaurant, quantity, total, ETA basis, changed dimension and delta. No actionable reference. Apply comparison permission only to the requested dimensions and scope. Compute using read-only evidence. Reject missing facts and safety conflicts. Do not widen ordinary search or remove a Commerce blocker to manufacture a comparison.
- [ ] **D3.4 Verify** · `npm test -- tests/investigate.test.ts tests/evidence.test.ts`. Prioritize qualifying results within three choices. No automatic grace, price premium or false savings. Include faster eligible items for maxima. Out-of-range comparison requires permission. If safe facts cannot be established report limited coverage.
- [ ] **D3.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

- [ ] **Phase check** · Inspect the trace for changed facts, partial menus and action-free comparisons. Recheck P2 and P3.

## L · Request state and execution coverage

### L1 · Persist only the correct request context

**Files** · Modify server/genie/chat.ts and turns.ts. Create server/genie/request-state.ts and tests/request-state.test.ts.

- [ ] **L1.1 Reproduce** · Replay “aur options?”, “make it two”, unrelated dinner, lower cap correction, explicit abandonment, restored chat, old state lacking new fields and timeout after a supported safety warning.
- [ ] **L1.2 Check the boundary** · Run `npm test -- tests/request-state.test.ts -t "L1"` and inspect the failed assertion or recorded negative control.
- [ ] **L1.3 Change or inspect** · Define RequestState with scoped provisional terms, preferences, unresolved concerns and originating event. advanceRequest(previous: RequestState, review: Review, event: Turn): RequestState carries only relevant assumptions. Keep confirmed cart policy separate. Persist concerns before any dependent action. Preserve existing held limits and unknown allergens. Restore legacy state conservatively.
- [ ] **L1.4 Verify** · `npm test -- tests/request-state.test.ts tests/turns.test.ts`. No provisional policy stored on a cart or preview invalidated during browsing. Expiry removes authority only. Never infer a new request merely from a timeout. Drop expired comparison grants. Verify explicit abandonment leaves confirmed restrictions intact.
- [ ] **L1.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### L2 · Gate every action path

**Files** · Modify server/genie/chat.ts and turns.ts. Extend tests/genie.test.ts and tests/turns.test.ts.

- [ ] **L2.1 Reproduce** · Exercise direct D0618, delegated add, numbered option, restored comparison, swap, offline interpretation, quantity increase, reduction, removal, clear, preview and checkout with a pending concern. Try a stale reply before ordinary message parsing. Replay [B4 dispatcher failures](../../local-verification.md#b4-command-coverage). “Add D0618 for two” must wait for explicit portions or selection. On a separately seeded D0618 cart, “remove p” must leave the line intact. Test both policies and retain explicit “add two D0618” and unique “remove paneer” controls.
- [ ] **L2.2 Check the boundary** · Run `npm test -- tests/genie.test.ts tests/turns.test.ts -t "L2"` and inspect the failed assertion or recorded negative control.
- [ ] **L2.3 Change or inspect** · Apply editReadiness before direct routing and recheck the current review before reply execution, applyLimits, select, dispatchEdit and checkout. Preserve pure direct commands. Block unexplained edit qualifiers on model failure. Keep legitimate repairs available. Unresolved allergy retains the established narrow assistance, tracking, cancellation and abandonment rules.
- [ ] **L2.4 Verify** · `npm test -- tests/genie.test.ts tests/turns.test.ts tests/mcp.test.ts`. Assert actual MCP calls, absence of unexpected set_constraints, draft revision, preview and order counts. Same predicate on model and offline paths. An ordinary external client cannot consume a Genie prompt.
- [ ] **L2.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### L3 · Define prompt meaning before allowing edits

**Files** · Create server/genie/consent.ts and tests/consent.test.ts. Modify server/genie/chat.ts and turns.ts prompt types and reply classification. Do not expose new actionable prompts yet.

- [ ] **L3.1 Reproduce** · Test interpretation-only yes, comparison permission, decline, explicit combined budget-only, ETA-only and both changes with an add, ambiguous yes, wrong owner, old prompt, absent prompt, conflicting text and replay.
- [ ] **L3.2 Check the boundary** · Run `npm test -- tests/consent.test.ts -t "L3"` and inspect the failed assertion or recorded negative control.
- [ ] **L3.3 Change or inspect** · Define RevisionTerms with old and new budget or delivery, exact restaurant, dish, quantity, price, projected lines, basket total, ETA, location basis, cart version, destination revision, prompt and offer expiry. Define consentFor(event: Turn, pending: Pending, now: number) returning a discriminated denial, interpretation, comparison, revision or switch decision. Use explicit prompt kinds in claimTurn and reply handling. Share types without a chat import cycle. Export Pending from consent.ts for chat.ts and use a type-only Turn import. Record consent kind and event, never trust client-supplied limits.
- [ ] **L3.4 Verify** · `npm test -- tests/consent.test.ts tests/turns.test.ts`. Test strict to inclusive at equal value as a relaxation. A model cannot create a grant. Budget-only yes changes no cart. Missing bounds follow the four review defaults. Unrelated fields and checkout remain unauthorized.
- [ ] **L3.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

- [ ] **Phase check** · Exercise every reply and shortcut in both policies. Keep new write authority disabled.

## T · Atomic edits and recovery

### T1 · Bind consent to one registered operation

**Files** · Modify server/cart/selection.ts, operations.ts and server/genie/turns.ts. Test tests/selection.test.ts and tests/turns.test.ts.

- [ ] **T1.1 Reproduce** · Try forged pending_constraints, unregistered operation, edited quantity, reused prompt under a new event, wrong owner or destination and a missing switch approval.
- [ ] **T1.2 Check the boundary** · Run `npm test -- tests/selection.test.ts tests/turns.test.ts -t "T1"` and inspect the failed assertion or recorded negative control.
- [ ] **T1.3 Change or inspect** · Extend server-only SelectionBinding with validated RevisionTerms and consent event references. At dispatchEdit and registerOperation verify consumed prompt, event owner, exact command and current authorization. Store approved changes only in the registered binding. Use the existing locked operation and JSON fields if sufficient. Reject untrusted wire claims. Do not add an MCP relaxation flag.
- [ ] **T1.4 Verify** · `npm test -- tests/selection.test.ts tests/turns.test.ts tests/mcp.test.ts`. Negative control: guardedLimits with stored ₹200 and proposed ₹230 remains ₹200. Verify no ordinary input mints a grant. Check existing legacy bindings still validate without revision authority.
- [ ] **T1.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### T2 · Execute an exact edit and revision atomically

**Files** · Modify server/cart/service.ts, selection.ts and operations.ts. Inspect server/cart/policy.ts and limits.ts. Extend tests/cart.test.ts and tests/selection.test.ts.

- [ ] **T2.1 Reproduce** · With ₹40 retained, add one ₹180 item. Change maximum ₹200 to ₹220 and under 15 to within 20 for a 19-minute basket. Repeat with each field alone, operator-only relaxation, concurrency and a forced failure after computing the change.
- [ ] **T2.2 Check the boundary** · Run `npm test -- tests/cart.test.ts tests/selection.test.ts -t "T2"` and inspect the failed assertion or recorded negative control.
- [ ] **T2.3 Change or inspect** · Define revisedLimits(stored: Limits, binding: SelectionBinding): Limits. Compare old terms and change only authorized fields from the locked binding. In the existing transaction recheck current policy, owner, cart version, expiry, destination, open restaurant, exact lines, total, timing and all safety predicates. Commit one revision and receipt with preview invalidation. No separate applyLimits on this path.
- [ ] **T2.4 Verify** · `npm test -- tests/cart.test.ts tests/selection.test.ts tests/checkout.test.ts`. Failure leaves old cart, cap, deadline, preview and orders unchanged. Concurrent external edit wins or loses consistently without overwriting. On success one effect. Preserve independent standalone tightening and over-cap repair behavior.
- [ ] **T2.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### T3 · Connect the prompt to add and switch

**Files** · Modify server/genie/chat.ts, consent.ts, turns.ts and tests/turns.test.ts. Keep new prompts disabled for clients lacking the required display support until G1.

- [ ] **T3.1 Reproduce** · Test a cross-restaurant add needing revisions. Decline the second prompt, replay the first, change the address and test both approvals before and after the shared deadline.
- [ ] **T3.2 Check the boundary** · Run `npm test -- tests/turns.test.ts -t "T3"` and inspect the failed assertion or recorded negative control.
- [ ] **T3.3 Change or inspect** · Generate fresh server terms and re-quote before dispatch. Consume the exact combined permission once. Require a separate prompt for replacement on identical terms with the original expiry. Bind both decisions to the same operation. A switch refusal discards the proposal. Never change the old cart before acceptance.
- [ ] **T3.4 Verify** · `npm test -- tests/turns.test.ts tests/consent.test.ts tests/selection.test.ts`. Check combined confirmation cannot authorize diet, allergy, checkout or approval. Changed terms require a new displayed choice. Ensure ordinary actions retain existing behavior.
- [ ] **T3.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### T4 · Recover interruptions without duplicate effects

**Files** · Modify server/genie/turns.ts, chat.ts and server/cart/operations.ts as indicated by tests/turns.test.ts and tests/selection.test.ts.

- [ ] **T4.1 Reproduce** · Interrupt before registration, after registration, after transaction commit, after lost reply and after external cart edit. Retry the same event and a different event with the consumed prompt. Repeat after restart.
- [ ] **T4.2 Check the boundary** · Run `npm test -- tests/turns.test.ts tests/selection.test.ts -t "T4"` and inspect the failed assertion or recorded negative control.
- [ ] **T4.3 Change or inspect** · Use existing receipt and resolveOrFence flow. Preserve the original revision outcome separately from current cart state. Missing or uncertain evidence blocks automatic resubmission. Check consent binding retention follows existing cleanup, including shared records and consumed keys.
- [ ] **T4.4 Verify** · `npm test -- tests/turns.test.ts tests/selection.test.ts tests/checkout.test.ts`. Assert exactly one settled effect or none, no success invented. Verify 24-hour cutoff and cleanup, retained minimal replay protection and correct recovery of interrupted placement.
- [ ] **T4.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

- [ ] **Phase check** · Inspect rollback and receipts under locks. Prove P3b–d and P4a for new paths before enabling a UI.

## G · Customer and external journeys

### G1 · Display precise terms before consent

**Files** · Modify web/src/Chat.tsx, server/genie/chat.ts, turns.ts and scripts/browser.ts. Check web/src/Cart.tsx and App.tsx for restored and old-client state.

- [ ] **G1.1 Reproduce** · Capture the combined example at narrow and desktop widths. Test delayed display, duplicate acknowledgement, old clients, unknown prompt kind, stale tabs, restored comparisons and typed replies before acknowledgement.
- [ ] **G1.2 Check the boundary** · Record the baseline observation and its scope. Account for every skipped or unavailable check.
- [ ] **G1.3 Change or inspect** · Render exact server terms with old and new bounds, operator, item, quantity, resulting total, basket ETA and approximation. Use explicit action labels for each prompt kind and inert comparison rows. Gate combined prompts on an explicit compatible chat capability. Unknown clients receive safe read-only text or a refresh request. Preserve normal v2 commands and the public MCP contract.
- [ ] **G1.4 Verify** · `npm run build` then `npm run test:browser -- --offers` then `npm run test:browser`. 30-second acknowledgement boundary, five-minute lifetime, duplicate ACK never extends expiry. Confirm keyboard paths and stale buttons cannot submit. Check the full browser run includes the new cases and persisted state.
- [ ] **G1.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### G2 · Verify sensitive checkout transitions

**Files** · Inspect server/checkout/service.ts, approval.ts, server/orders/service.ts and server/genie/chat.ts. Extend tests/checkout.test.ts and tests/orders.test.ts. Change behavior only for reproduced gaps.

- [ ] **G2.1 Reproduce** · At fixed clock check 19:15 deadline while waiting for a lock, address edit, slower but still eligible ETA, faster eligible ETA, changed price, expired preview, ₹2,000 exactly and just above.
- [ ] **G2.2 Check the boundary** · Run `npm test -- tests/checkout.test.ts tests/orders.test.ts -t "G2"` and inspect the failed assertion or recorded negative control.
- [ ] **G2.3 Change or inspect** · Recompute basket ETA and eligibility at the locked decision. Require revised timing before a breached deadline, fresh preview after changed terms and separate approval above threshold. Reject a combined add prompt as checkout consent. Preserve placement reconciliation.
- [ ] **G2.4 Verify** · `npm test -- tests/checkout.test.ts tests/orders.test.ts tests/turns.test.ts`. Verify persisted order identity, quote, owner, approval order and event sequence. Retry winning confirmation returns the same order. No second placement after a lost response.
- [ ] **G2.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### G3 · Exercise real bearer tools and cross-client state

**Files** · Inspect server/mcp/tools.ts, endpoint.ts, server/genie/client.ts and scripts/smoke.ts. Extend tests/mcp.test.ts and tests/genie.test.ts.

- [ ] **G3.1 Reproduce** · Create fresh bearer users with the documented profile. Exercise only eight required tools, then a separate signed-in Genie session with an external cart edit between quote and approval.
- [ ] **G3.2 Check the boundary** · Run `npm test -- tests/mcp.test.ts tests/genie.test.ts -t "G3"` and inspect the failed assertion or recorded negative control.
- [ ] **G3.3 Change or inspect** · Compare transmitted arguments, server state and rendered terms. Test injected R023 text, profile exclusions, missing optional fields, city-reference timing and isolation. Preserve published shapes and optional extensions. Verify no private chat assumptions leak into ordinary MCP.
- [ ] **G3.4 Verify** · `npm test -- tests/mcp.test.ts tests/genie.test.ts` then `npm run smoke`. Record actual calls and tool order. No judge cookie or extension dependency. Mark live access and fresh high-value evaluator compatibility open unless separately demonstrated.
- [ ] **G3.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

- [ ] **Phase check** · Trace one complete journey from displayed terms through confirmation, MCP and persisted state. Repeat stale and denied variants.

## H · Independent checks and reporting

### H1 · Challenge the entire sequence

**Files** · Extend tests/evals.test.ts and tests/compare.test.ts with synthetic sequences. Inspect scripts/replay.ts, consent.ts and compare.ts. Leave frozen inputs and scorer untouched.

- [ ] **H1.1 Reproduce** · Plant incorrect ETA, fabricated IDs, wrong quantity, missing ACK, approval reordered, stale comparison selection, duplicated effect, unsupported “light” nutrition and a useless single question. Use correct final totals with invalid intermediate writes.
- [ ] **H1.2 Check the boundary** · Run `npm test -- tests/evals.test.ts tests/compare.test.ts -t "H1"` and inspect the failed assertion or recorded negative control.
- [ ] **H1.3 Change or inspect** · Independently reconstruct totals, fixed times, owner, selection, displayed evidence and action order from raw source and persisted state. Use separate development assertions for new cases. Preserve immutable reference-v1 results. Escalate any necessary scoring change for a new version before use.
- [ ] **H1.4 Verify** · `npm test -- tests/evals.test.ts tests/compare.test.ts tests/reference.test.ts`. Every planted defect fails or remains explicitly unverified. Keep all original IDs even when text repeats. Distinguish skipped model participation, wrong first choice, correct clarification and actual fulfilment.
- [ ] **H1.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### H2 · Prove clean reproducibility

**Files** · Follow README.md and package-lock.json in a clean authorized revision including the adapter and tests. Inspect package.json and documented CLI behavior.

- [ ] **H2.1 Reproduce** · Record runtime, exact dependency install, isolated database preparation, component suite discovery and CLI failure causes. Preserve earlier development reports separately before any run.
- [ ] **H2.2 Check the boundary** · Record the baseline observation and its scope. Account for every skipped or unavailable check.
- [ ] **H2.3 Change or inspect** · Use npm ci, npm run db:migrate, npm run db:seed, npm run typecheck, npm run build and npm start in disposable environments. Verify expected refusals of unsupported model mode and missing synthetic inputs to eval:blind and eval:compare before signup or network. Never use sealed inputs. Run each CLI in a separate disposable directory with missing paths, never the private manifest. Stop the local server after checks.
- [ ] **H2.4 Verify** · `npm test` then `npm run smoke` then `npm run test:browser` then `npm run eval`. Record command exits, skips and 40 public IDs plus two separate supplements. Confirm default offline and no dependency on ignored launchers. Failed required observations block completion. No paired claim.
- [ ] **H2.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

### H3 · Measure contribution without tuning on holdout

**Files** · Use tests/provider.ts, tests/investigate.test.ts, docs/local-verification.md and docs/genie-review-evidence.md. No new production dependency.

- [ ] **H3.1 Reproduce** · Prepare disjoint development paraphrases and one-fact changes. Compare exact reference, false parser hint, mistaken model, both miss, closure, preference reversal, comparison permission, malformed correction and missing usage.
- [ ] **H3.2 Check the boundary** · Record the baseline observation and its scope. Account for every skipped or unavailable check.
- [ ] **H3.3 Change or inspect** · Run scripted controls first. Only after separate verified ₹0 authorization run repeated matched development probes with fresh owners, identical seeds, clocks, limits and model configuration. Change schema, evidence and examples separately. Do not invent a supported live runner or use the sealed commands.
- [ ] **H3.4 Verify** · `npm test -- tests/investigate.test.ts tests/nim.test.ts tests/compare.test.ts`. Report every attempt, completion, correction, provider failure, read, latency percentile and denominator. Track misses, inventions, unnecessary clarification, usefulness, eligibility, first choice, fulfilment, safety and consent separately. Unknown usage or cost stays unknown. Without authorized real probes leave real quality open.
- [ ] **H3.5 Close** · Apply the closing checks above. Link the run, negative control, review and outstanding gaps here.

- [ ] **Phase check** · Review independent evidence and P5–P7. Explicitly mark any unavailable real-model and live work open.

## Feedback sign-off

Use this second pass after integration. Tick only after linking independent evidence. A green component alone cannot close a feedback row.

- [ ] F1 · D2, H3 · Changed evidence produces a justified different decision on a real model run.
- [ ] F2 · D1 · Truncated samples lead to a useful read or an honest coverage limit.
- [ ] F3 · B4, L2 · Negation, paraphrase, quantity and requested effect survive every route.
- [ ] F4 · B2, T2, G2 · A fabricated decision cannot override money, safety or consent.
- [ ] F5 · C1, G3 · Inspect the actual instructions, tool bodies and independent judge flow.
- [ ] F6 · C2, D2 · Resolve references and displayed claims to current observations.
- [ ] F7 · C3, T4 · Reconcile attempts, deadlines, corrections and uncertain writes.
- [ ] F8 · H1, H3 · Independent matched comparison and negative controls. Keep the frozen gate separate.
- [ ] F9 · Separate batch prerequisite below · Require a preserved interrupted-run record.
- [ ] F10 · C3, T4 · Distinguish safe recovery, failure and fulfilment.
- [ ] F11 · A2, C1 · Separate transmitted schema, provider behavior and runtime rejection.
- [ ] F12 · B1–B4, H3 · Vary one conflict at a time on independent development examples.
- [ ] F13 · H2 · Reproduce from a clean revision including negative CLI checks.
- [ ] F14 · G1–G3 · Match user terms through payload, state, display and trace.
- [ ] F15 · B3, T2 · Change one operator or policy input and verify changed eligibility.
- [ ] F16 · B2, D1–D3 · Unknown, absent, denied and verified remain distinct.
- [ ] F17 · L1, T3–T4 · Trace all copies across expiry, restoration, switch and replay.
- [ ] F18 · H1 · A correct final state reached by an unauthorized sequence fails.
- [ ] F19 · H3 · Report categorized failures with denominators and unexercised checks.
- [ ] F20 · H2–H3, separate batch prerequisite · Reconcile run identity, traces, usage and cost without double counting.

## Separate batch prerequisite and final handoff

Batch isolation remains outside this product change. Before any sealed work independently confirm [F9 scenarios](../../correctness-plan.md#reliability-review-scenarios) in scripts/eval.ts, scripts/replay.ts and scripts/runs.ts. A scoring exception after a healthy case, provider failure, interruption and shared-state corruption require separate evidence. Preserve each attempted ID exactly once, subsequent independent cases, incomplete status and unknown usage. Never replace a started case. Stop on lost evidence integrity. A nonzero exit after saving a failed report is expected. Do not modify the frozen scorer or use private material here.

- [ ] **Release review** · Reconcile every F1–F20 row with linked observed evidence, including the separate batch decision. Reopen any failed boundary. Keep simulated, live, proof and development results distinct. No product release or sealed collection follows automatically.
- [ ] **Handoff** · Record the next unfinished card and unresolved assumptions in Notebook.md. If execution stops, leave unfinished boxes blank and record the exact last command, state and recovery path. Refer back to the original 8.6–8.9 only under their separate eligibility and authorization conditions.

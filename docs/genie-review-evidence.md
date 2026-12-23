# Genie review evidence

**Scope** — Local review on 21 December 2026 at `d54f162`, Node 24 on Windows. This is the starting point for the [F1–F8 review](../Notebook.md#feedback-review-checklist). No product changes, provider calls, new orders or full application test reruns were used to establish these findings. A counterexample refutes a general claim. It does not measure failure frequency on real users.

## Status during Task 8

The [local record](local-verification.md#task-8-in-progress) maps each change to commits, commands and observed results. The [original observations](#findings-and-tests-that-would-close-them) and their source links refer to [the baseline tree](https://github.com/pratham-hub1/twiggy-genie/tree/d54f162428048f390869ecee6bd04301aaa563ca).

| Finding | Local evidence | Still needed |
| --- | --- | --- |
| R1–R2 | Task 2 checked permission, retained limits, unknown restrictions and ambiguous targets in signed-in chat. Both policies cover preview commands. Chrome exercised decline and switching. | Verify real model behavior on unfamiliar requests. |
| R3 | Task 3 recovered D1955 and checked whole-basket bounds. Task 5 separated option counts and portions. Chrome verified expiry, a changed price and a faster basket. | Check live availability and timing. |
| R4 | Tasks 3–5 tested evidence binding, relevance and fresh selection predicates. | Check final wording, ranking and unsupported preferences with real requests. |
| R5 | Task 6 verifies scripted ranking and reads. A [signed-in NIM prototype](local-verification.md#nvidia-prototype-smoke-test) returned verified choices on one request. Lightning sometimes misplaced search filters or cited an incomplete budget span. Both Qwen4 attempts timed out. | Resolve constrained discovery and verify consistent model participation. |
| R6 | Restart, changed carts, interrupted placement and consumed event replay have signed-in regressions. Chrome displayed earlier and current quantities separately after an interrupted edit. | Real-provider failure rates remain open. |
| E1–E2 | [Replay](../scripts/replay.ts) covers all 42 public and supplemental observations. An independent JSON check recalculated 57 displayed offers. | Check the eligible private pair and residual language judgements. |
| E3–E4 | Original IDs preserved. Offline `--model` rejected before DB access. Synthetic pairs test participation, missing evidence, both mechanisms, reversed ratings and the paired gate. | The 24 remain sealed. Verify ₹0 access, implement sealed collection and validate private evidence, then calibrate and compare frozen pairs. |

## Lightning budget evidence review

**C1 follow-up.** [Adapter controls](local-verification.md#c1-search-validation) show that a misplaced missing category needs a different hint from a profile override. Attribute the error to the selected validator's actual issue. A present but valid generic Jain constraint can coexist with an invalid missing category. Use only the verified hint and inspect the second request for both failures. Never use raw validation errors as retry text. C2 covers citation disagreements after a structurally valid action.

**C3 follow-up.** [Failure controls](local-verification.md#c3-failure-recovery) exposed two independent effects. The malformed search lost a current cashew warning before validation completed. The next request asked for a generic correction despite a specific diagnosis. A complete warning can now block the action even if a sibling field fails. When safe to retry, the actual second request uses the validator’s fixed instruction. This still leaves entirely unreported conditions and incomplete JSON outside verified coverage.

**B4 follow-up.** [Signed-in controls and counterexamples](local-verification.md#b4-command-coverage) distinguish exact cart commands from incomplete edits. “For two” can establish a proposed count without authorizing a write. Review the remaining words after normalization because commas, repeated spaces and an intervening amount can hide this suffix. A single substring match on “p” removed a paneer line in the existing dispatcher. Compare a complete dish name, meaningful word, line ID or dish ID against the same uniquely matched line. Keep the actual revision and target check at execution. L2 must cover both failures.

**B3 follow-up.** [Timing controls](local-verification.md#b3-timing-review) reproduced “5 minutes extra” tightening an existing 15-minute cap to five and “within 15 from now” becoming ₹15. Extra time is a proposed change. Keep that wording visible and the existing cap intact. Distinguish the soft goal “around 15 minutes” from both “under 15 minutes” and “15–20 minutes”. Check 20 and 25 independently when D3 evaluates useful comparisons. A soft target alone cannot establish relevance, an eligible basket or permission for an edit.

**B2 follow-up.** [Conflict tests](local-verification.md#b2-conflict-review) separate an unsupported earliest time from a maximum and a conditional delivery fee from an ingredient exclusion. The phrase “unless delivery is free of peanuts” defeats prefix-only disambiguation. Retain the concern when the apparent fee phrase continues with “of” or “from”. Unknown profile exclusions matter even if this turn mentions only timing. “kaju suit nahi karta” triggers clarification without inventing catalogue support. Verify these again at the chat boundary when review is connected.

**B1 follow-up.** [Phrase-level probes](local-verification.md#b1-source-observations) separate missed evidence from a wrong decision. The older parser lost the preference in “₹300 preferred, maximum ₹350” and treated “is free” in “unless delivery is free” as an unknown allergen. Both the prior build and the extracted grammar exhibit the latter error. B1 preserves the full unresolved wording even if a preference overlaps it. For B2, pair the delivery condition with real peanuts and an unknown ingredient. Only remove a false food interpretation when the non-food context is independently established.

**A2 follow-up.** [Signed-in reproductions and controls](local-verification.md#a2-lightning-boundary-characterization) at checkpoint `18e7482` plus tests distinguish three failure stages. Malformed arguments consume a correction before action acceptance. A valid action can still end in clarification without any search. A pre-header stall ends at the deadline with no usable decision. Omitted observations allow the server-parsed cap through. Preserve the exact, partial, wrong-operator and omission controls separately when reviewing C1 and C2. The corrective feedback is generic, so a second malformed attempt shows recovery failed in that script without establishing why a live model repeated it.

This follow-up concerns the 23 December prototype. The original findings below retain their baseline scope. See the [trial log](local-verification.md#nvidia-prototype-smoke-test) for each outcome and the [handoff](../Notebook.md#next-chat--lightning-budget-investigation) for decision status.

| Boundary | Observed behavior | What remains uncertain |
| --- | --- | --- |
| User text → permission | [Permission parsing](../server/genie/permission.ts) recognized “under 300” as a strict ₹300 cap. The model also supplied the correct amount and operator in the instrumented clarification. | This sample cannot establish general language accuracy. |
| Model → search schema | The model placed `diet` or `exclude_allergens` directly inside `args`. [Search](../server/catalogue/service.ts) nests them under `constraints`. The dispatcher applies the trusted limits itself. | A clearer tool description alone did not produce consistent behavior. |
| Model → evidence check | [Investigation](../server/genie/investigate.ts) checks a reported restriction against the current turn, exact recognized phrase, field and normalized value. A substring can occur in the request and still fail the full-span check. | This explains the instrumented clarification only. The earlier uninstrumented failure cannot be reconstructed exactly. |

**Working hypothesis.** Reproducing structured filters and source text adds opportunities for disagreement between the model and the server. The observed failures locate specific integration boundaries. They do not separate model capability from prompt, tool schema and validation design.

**Original option for review.** Candidate proposals already cite `scope.rules` references. Restriction observations still carry literal quotes. Evaluate whether the server can resolve a recognized rule reference to the original evidence within the same decision context. A rule ID alone cannot prove understanding or identify a restriction the parser missed. Preserve an explicit path for unfamiliar wording, negation and unresolved allergens. A missing, stale or contradictory reference must never relax a limit or authorize a write. This was an open question at the original review.

**C2 follow-up.** [Local controls](local-verification.md#c2-rule-references) now distinguish citations of established rules from model challenges to the parser. The original utterance remains visible. In a mixed report, a supported allergy concern takes priority over a budget disagreement. A full quote or reference cannot prove the model noticed every restriction. Live comparisons remain open.

**Evidence needed before adoption.** Compare the current and proposed approaches with fresh owners, identical budgets and held-out development paraphrases outside the sealed set. Include strict versus inclusive caps, multiple portions, retained basket value, changing limits and unknown allergens. Check real MCP arguments, eligible options, clarifications and absence of unauthorized writes. Report every failed attempt and timeout. Keep provider reliability separate from correctness on completed decisions.

## C2 and B design review

**Decision scope.** The user selected C2 and B for design review in the [handoff](../Notebook.md#c2-and-b-discussion-checkpoint). No implementation approval. This record preserves the rationale and counterexamples for later diagnosis. The scenarios below are proposed checks unless explicitly marked observed. Batch isolation has its own review.

### What the local investigation established

At 7600ebb plus the local NVIDIA prototype on Windows, Node 24.16.0, `npm.cmd test -- tests/nim.test.ts` passed 23/23 mocked tests. An in-memory `node --import tsx --input-type=module` probe used admit, parseNimCall, investigate and EvidenceLedger with a fresh binding, empty cart, scripted decisions and an empty catalogue stub. Repeat with “Show me Kadai Paneer under 300”, missing category dish, then stop for insufficient evidence after any read. These observations concern dispatch only. The original live substring was never saved.

| Controlled change | Observed dispatch |
| --- | --- |
| Full “under 300”, lt, 300 | One search capped at ₹299.99 |
| Quote only “300”, same operator and amount | Budget clarification before a read |
| Full quote, lte instead of lt | Budget clarification before a read |
| Empty observations | One search capped at ₹299.99 |
| Change wording and quote to “up to 300”, lte | One search capped at ₹300 |
| Put exclude_allergens directly in args, then also diet on correction | One correction, invalid_decision, zero searches |

The [observation check](../server/genie/investigate.ts) iterates only submitted observations. Omission preserves a parsed cap but supplies no evidence of independent recognition. Separate schema errors, semantic conflicts and transport failures. See the [live trials](local-verification.md#nvidia-prototype-smoke-test) for the withdrawn description experiment and inconclusive Qwen timeouts.

### Why this direction

- **F1–F3, F12.** Let the model choose reads, investigate missing facts, challenge parsing, ask focused questions and rank eligible options. Give it privacy-safe original wording alongside parsed facts. C1 leaves misses largely to the parser. C3 depends more heavily on provider interpretation. C2 can use one decision per step, but seeing the parser can bias the model. Test deliberately incorrect parser output.
- **F5, F6, F11, F14.** Prefer current-context references for known rules over retyping exact spans. Keep source, field, scope, operator and value resolvable by trusted code. Reject stale or contradictory references. Simplify model search arguments independently of evidence changes. Keep the public MCP contract intact. Prompt tweaks were inconsistent. Accepting arbitrary substrings could lose negation or strictness.
- **F4, F15–F18.** Commerce enforces profile safety, explicit caps, quantities, basket totals, ETA, ownership and permissions throughout. A reference never authorizes an action. Keep extra observations for missed rules, conflicts, negation and uncertainty grounded in user text. Distinguish preferences from hard limits. Neither parser nor model can guarantee detection of every unfamiliar restriction.
- **F7, F10.** B allows clearly labelled provisional financial discovery when useful. Asking first on every uncertain phrase creates friction. Directly trusting inferred amounts risks unauthorized changes. Preserve bounded recovery and truthful outcomes. Unresolved allergies permit factual help under existing rules, never a safety claim, selection or checkout.
- **F8, F19, F20.** Compare matched offline and model decisions with changed facts. Record attempts, corrections, actual reads, shortlist, choice, verified reasons, sequence and persisted effects. Separate missed and invented restrictions, unnecessary questions, safe handling, fulfilment, violations, latency, usage and cost. Keep unknowns explicit. No evidence of live improvement yet.

### Failure cases to revisit before implementation

| Development scenario | Expected behavior or open risk |
| --- | --- |
| Spicy paneer under ₹350, faster preferred. ₹295 at 22 min and ₹270 at 38 min both spicy, ₹240 at 18 min mild, ₹370 at 15 min spicy | Prefer the relevant fast option. Close its restaurant and observe a changed choice or further investigation. Reverse price and speed priorities. Copying rule IDs proves little. |
| Two diners, ₹500, partial samples, two ₹230 biryanis | Seek menu evidence. ₹460 is arithmetic only. Diners do not establish portions or sufficient servings. Preserve the locked distinction between options and portions. |
| “Teen sau se ek rupaya bhi zyada nahi” missed by parser | Show the assumed inclusive basket cap, retain stricter limits and label results conditional. Confirm before any change. Empty provisional searches cannot prove absence. |
| “Around ₹300, maximum ₹350”, “under 300” versus “₹300 bhi chalega”, per-item versus basket | Separate ranking preference from hard cap. Avoid silently relaxing an active limit. Ask when interpretations produce materially different results without a useful common answer. Recompute after correction. |
| ₹120 retained, two ₹90 portions, strict ₹300 | ₹300 fails. Recheck quantities, same-restaurant swaps and retained lines. Never silently replace a restaurant or mutate a draft to test an assumption. |
| “Kaju suit nahi karta”, correction from peanuts to cashews, missing ingredient evidence | Preserve profile exclusions. Clarify unresolved risk, allow factual help, block selection and checkout. Budget confirmation cannot clear an allergy. |
| Bare yes, stale choice, restart, duplicate event, changed price, address or cart | Bind the reply to the current owner, prompt, interpretation and terms. Revalidate on use. Keep switch, checkout and extra approval separate. Combined budget-and-add consent is approved only under the conditions below. |
| Direct dish ID, delegated add, swap, restored offer, timeout after a warning | Inspect [chat dispatch](../server/genie/chat.ts). Exact IDs can bypass investigation, replies can accept staged offers and applying limits can itself edit a cart. A model-only check cannot cover these paths. Never let fallback convert uncertainty to permission. |
| Both interpreters miss a condition, or an extra concern appears after reads | Challenge with independent paraphrases. Reassess earlier candidates and pending actions. Measure silent misses separately. A displayed assumption alone cannot establish coverage. |

Open questions include confirmation wording and scope, handling conflicting interpretations, and persistence and invalidation of pending restrictions. Use the [approved boundaries](../Notebook.md#approved-revision-boundaries) for existing offer timing, repair, receipts, explicit abandonment and high-value consent. Preserve ₹0 operation. No sealed inputs are needed for this review.

### Restriction lifecycle and execution review

**Approved direction.** For an intended add, “Add one ₹180 paneer to your ₹100 cart, making ₹280 total, and set ₹300 inclusive as the basket maximum?” can confirm both effects with one reply bound to that prompt. “Did you mean ₹300 maximum?” confirms interpretation only. Keep the [existing approval boundaries](../Notebook.md#approved-revision-boundaries). The following proposals remain under discussion. Source inspection identified paths to check, without reproducing a violation.

| Boundary | Counterexample and proposed behavior |
| --- | --- |
| Scope and continuity | “Biryani instead” can carry a visible provisional assumption. “Add two more” changes the calculation. A new unrelated meal must not inherit an unconfirmed cap silently. Preserve confirmed basket limits across topics. |
| Revision and expiry | A correction supersedes the old proposal. Invalidate its action permission on changed context, expiry or abandonment. Restore only current evidence. Expiring an offer cannot relax a stored cap or silently clear a safety concern. Separate a genuinely new request from continuing an uncertain one. |
| Partial failure | For a combined add and new cap, propose both succeed together or neither does. Contrast an explicit standalone cap reduction, which must persist even if it blocks checkout. Declining a restaurant switch preserves the old basket. Reconcile uncertain outcomes before retrying. |
| Alternate paths | [Chat](../server/genie/chat.ts) handles prompt replies and direct IDs separately from investigation. Check restored choices, delegated adds, offline handling, swaps, quantity, revisions, removals, preview and checkout. A pending interpretation must not be bypassed by a shortcut. Keep legitimate cart repair available. |
| Existing protections | Displayed offers pass pending constraints to [guardedLimits](../server/cart/selection.ts), which tightens stored terms. Some immediate edits call applyLimits first. Inspect both under concurrent changes. Explicit relaxation requires the approved revision path. An external MCP edit can invalidate a Genie offer. Private chat assumptions do not change the public contract. |
| Flexible prices, exploratory only | F1–F3 support relevant trade-offs under soft preferences. F4, F6, F15–F16 require eligible results and verified benefits. No checklist item requires upselling. Distinguish “around ₹200”, “under ₹200”, “₹180–₹220” and “₹200 preferred, ₹250 maximum”. A cheaper choice can violate an explicit minimum. Never widen a hard range silently. Separate comparison permission from revising a cart. Verify quantity, total, ETA and relevance before claiming a benefit. Measure displaced in-budget options and extra calls. |

### Approved scope and ETA review

**Decision update.** The [notebook checkpoint](../Notebook.md#c2-and-b-discussion-checkpoint) supersedes the open lifecycle recommendations above. Preserve current request assumptions visibly across related turns, keep provisional terms out of stored cart policy until confirmed, and expire action permission independently of restrictions. Keep direct commands for fully understood inputs. Recheck uncertain qualifiers, prior concerns and changed terms on every applicable path. Private assumptions remain scoped to Genie. Flexible price comparisons must respect hard limits unless the user authorizes broader comparison. No automatic percentage or minimum-price feature was agreed.

**Combined revision.** One current confirmation can explicitly authorize raising an existing ₹200 maximum to ₹230 and adding a named item with quantity and resulting basket total. Both effects commit together or neither does. No extra authority follows from comparison, selection or a budget-only yes. Preserve unrelated restrictions and separate restaurant switch and checkout approvals. Standalone cap tightening retains the approved over-cap repair behavior.

**Observed locally.** On the same 7600ebb prototype, in-memory Node 24.16.0 probes via `node --import tsx --input-type=module` used admit with null cart and a fixed clock at 2026-12-23T12:00:00Z. These are parser and helper results only. No application journey or live model was tested.

| Input | Observation |
| --- | --- |
| 200rs me under 15 mins kch dikhao | Strict duration under 15. No budget extracted. |
| Show paneer under 200 in under 15 minutes | Both strict limits extracted. |
| Show paneer around 15 minutes | Hard inclusive 15-minute duration. |
| Show paneer under 15 minutes, 20 minutes is fine too | Two spans, effective duration still strictly under 15. |
| Show paneer in 15-20 minutes | Only the 20-minute upper bound captured. |
| Show paneer no earlier than 15 minutes | Inclusive maximum 15 and an unresolved allergy from “no earlier”. |
| Show paneer within 15 minutes from now | Fixed arrival by 12:15 UTC. |
| passesDelivery for 14, 15, 20, 25 minutes | Strict 15 accepts 14 only. Inclusive 15 accepts 14 and 15. |
| guardedLimits with ₹200 stored and ₹230 pending, both inclusive | Effective cap remains ₹200. Ordinary pending terms cannot implement approved relaxation. |

**Review before planning.** Preserve [tightening](../server/cart/limits.ts) on ordinary offers. An explicit revision needs narrowly bound, single-use authority over one field, original cart revision and exact change. Check stale, concurrent, failed and duplicated edits and receipt recovery. The [offer filter](../server/genie/options.ts) excludes ETA failures. Broader comparisons must not become selectable offers by accident. Test the resulting basket ETA, city-reference approximation, elapsed time across investigation and confirmation, and conflicting duration versus fixed deadlines. A deadline anchored to the original request cannot restart on reply. Do not promise scheduled delivery from an ETA estimate. No implicit time tolerance or combined ETA revision approved. These risks are distinct from the observed helper results.

### Critical design gaps

**Superseding decision.** The user approved combined budget and ETA revision with the exact add, including either field alone, and the safeguards below. See the [consolidated design](superpowers/specs/2026-12-23-genie-restrictions-design.md) and [module checklist](superpowers/plans/2026-12-23-genie-restrictions.md) for scope, proposed defaults and outstanding verification. Earlier open questions below are historical. No integrated behavior is claimed.

**Decision update.** The user selected context-aware ETA flexibility (Option C). “Around 15 minutes” allows useful nearby estimates. “Under 15 minutes” excludes 15 and above. Ask before broadening a strict comparison unless already authorized. A faster estimate satisfies a maximum but can fail an earliest-arrival request. Never infer a 5–10 minute allowance. Retain other restrictions, show basket estimates and identify approximate location evidence. Comparison grants no authority to edit or place an order.

**Open design review, before planning.** These are proposed safeguards from source inspection. No integration result is claimed.

- [Permission extraction](../server/genie/permission.ts) merges limits while collecting source spans. Preserve per-phrase values, scope and correction relationships before choosing effective limits. Never trust a repeated local rule number across turns. An unresolved concern can stop [investigation](../server/genie/investigate.ts) early. Let the model flag a possible misclassification without clearing safety restrictions itself.
- Keep model discretion over reads, clarification and ranking. Evaluate with one fact changed, including incorrect parser hints. Record missed concerns and unnecessary questions. Do not treat an empty report as proof of complete interpretation. Reassess earlier results if later evidence changes the request.
- Existing [operation registration](../server/cart/operations.ts) checks owner, exact command and destination. Verify the consent that precedes registration separately. A receipt proves an effect, not the user's intent. Check stale, repeated and interrupted approvals. Preserve ordinary tightening and require an explicit field-specific decision for relaxation.
- Compare-only results must remain ineligible for direct selection, restored replies and fallback. Keep price and time permissions independent. Decide how to handle a proposed deadline revision plus add, multiple revisions and incompatible time semantics before approving a plan.

## Reliability and evaluation review

**Evidence boundary.** This review applied [F9–F20](../Notebook.md#reliability-and-evaluation-extension) to the local prototype based on `7600ebb`. It used source inspection and existing records. No new application runs, provider calls or private cases contributed evidence. The historical findings below retain their original scope.

| Criteria | Evidence and gap | What would resolve the question |
| --- | --- | --- |
| F11, F14 | **Observed failure.** [Lightning tools](../server/genie/nim.ts) derive parameters from the decision schema. [Provider parsing](../server/genie/provider.ts) and [investigation checks](../server/genie/investigate.ts) reject invalid actions. The [budget trials](#lightning-budget-evidence-review) show both wrong argument placement and a valid structure with insufficient source evidence. Provider-enforced generation remains unverified. | Test structural compliance separately from meaning. Repeat identical controls and independent paraphrases. A schema cannot establish that a quote captures a strict cap. Preserve the failing inputs and the withdrawn description trial. |
| F9, F10 | **Static risk.** In the [development runner](../scripts/eval.ts), the case catch records a stage failure and restores fetch in the finally block. Assessment, sanitization and replay follow that block. An exception there can escape the awaited loop before the single final report write. The normal nonzero exit after writing a failed report is intentional. | Test an isolated exception late in a batch, an interrupted run and corrupted shared state separately. Preserve completed evidence, distinguish an old report from the current attempt and never convert a scoring defect into a model failure or a pass. |
| F12, F16 | **Open quality question.** The prompt already describes domain rules, bounded reads and missing evidence. The effect of worked conflict examples is unmeasured. Safe clarification can still be unnecessary when the catalogue can answer. | Compare prompts under identical conditions. Check the next read, relevance, source coverage, unnecessary questions and unauthorized effects. Exclude sealed material from development. |
| F13, F14 | **Reproduction gap.** The [local record](local-verification.md#nvidia-prototype-smoke-test) includes successful checks at different prototype states. The base commit alone lacks the local adapter and its tests. The ignored launcher is specific to this environment. | Demonstrate the documented commands on a self-contained revision. Capture test discovery and expected CLI refusals. Keep the offline path independent of provider secrets. |
| F15–F18 | **Partial coverage.** [Task 8 evidence](local-verification.md#task-8-in-progress) and [replay](../scripts/replay.ts) cover public and supplemental outcomes, read evidence and write order. Prior recovery tests cover particular interruptions. This leaves cross-path policy coverage and real model sequences open. | Trace a retained exclusion and strict basket cap through edits, alternatives, switch decline, restart and replay. Verify actual state and every relevant copy. Include correct-looking final states with invalid intermediate actions. |
| F19, F20 | **Measurement gap.** The local `eval-results-offline.json` and [recorded offline results](local-verification.md#task-8-in-progress) show 40 handled, 17 fulfilled, 17/17 eligible first choices and two separate successful mechanisms. [Comparison](../scripts/compare.ts) tracks participation and missing usage. Offline zero tokens cannot stand in for a live run. Model and sealed collection remain gated. | Reconcile category counts, attempts, corrected outcomes, latency and usage against individual traces. Keep provider availability, safe handling and model benefit separately measurable. |

The [scenario matrix](correctness-plan.md#reliability-review-scenarios) describes prospective checks. The two immediate discussion items are the Lightning evidence contract and isolation of evaluation failures. Neither observation establishes that changing the model will solve both.

## Findings and tests that would close them

| ID | Observation and evidence level | Required regression evidence |
| --- | --- | --- |
| R1 · F3–4 | **Interpreter probe.** On an empty cart, “order D0618, I cannot have dairy” and “order D0618, my maximum is 250 rupees” produced add proposals with empty limits. “no dairy” and “under 250” captured the exclusions and cap. D0618 costs ₹272 and lists dairy. A profile exclusion still applies. | With no saved restriction, both wording variants must either establish the correct rule or stop for clarification. Check chat, typed calls, draft limits and absence of an unsafe addition. Include a conflicting model proposal and an already constrained cart. |
| R2 · F3–4 | **Interpreter probe and static path.** “show me D0618, do not add it” produced add. “show me spicy dishes under 300” produced find. [Chat](https://github.com/pratham-hub1/twiggy-genie/blob/d54f162428048f390869ecee6bd04301aaa563ca/server/genie/chat.ts) calls add on the first match. No cart write was attempted in this probe. | Compare browse, recommend, compare, negate, add, swap, remove, cancel and confirm. Verify tool effects, saved cart version, constraints, preview and order count before and after. |
| R3 · F1–2 | **Seed calculation and isolated selection.** A search can return three single-unit dishes even when the fourth is the only affordable pair among the first four. See the calculation below. | Exercise actual MCP and chat for R079. Include existing cart value, strict and inclusive caps, the full menu when needed and interrupted reads. A partial search cannot justify global absence. |
| R4 · F1–3 | **Recorded result and static path.** Case 2 placed D0027 Medu Vada. The seed supports Jain eligibility but has no nutrition evidence for “light”. The [swap path](https://github.com/pratham-hub1/twiggy-genie/blob/d54f162428048f390869ecee6bd04301aaa563ca/server/genie/chat.ts) lets “milder” bypass the named filter. In R025, D0618 is paneer at spice 4, D0602 is paneer at 1 and D0606 is rice at 0. Lowest spice alone cannot enforce “less spicy paneer”. | Require the intersection of requested name, target identity, eligibility and lower spice. Evaluate relevance separately. Never claim nutrition, stock or absence of cross-contact from missing fields. |
| R5 · F1, F5–6 | **Schema probe and code inspection.** [Provider](https://github.com/pratham-hub1/twiggy-genie/blob/d54f162428048f390869ecee6bd04301aaa563ca/server/genie/provider.ts) requests one plan before search. Both bare find and bare swap pass the intent schema. Later checks may still reject them. [Selection](https://github.com/pratham-hub1/twiggy-genie/blob/d54f162428048f390869ecee6bd04301aaa563ca/server/genie/options.ts) returns the first match. | Reject incomplete and fabricated proposals before writes. Change evidence while holding user text fixed and record the model's observed reads and changed choice or clarification. No passing claim from schema acceptance alone. |
| R6 · F7 | **Code inspection.** Timeout, bounded history, interrupted placement recovery and explicit confirmations exist. A model cannot currently ask for another menu after inspecting the first result. | Force a repeated read, provider timeout, malformed stream, exhausted budget, stale state and lost write response. Demonstrate finite calls and safe reconciliation separately from usefulness. |
| E1 · F8 | **Synthetic scorer probes.** A D0452 order reported at 27 min passed case 1 despite a 41 min source estimate. An alternative of 10 × D0255 at ₹3,430 with a 1 min estimate passed case 5 despite 30 min prep and a 57 min city estimate. | Independently recompute ETA, basis, line quantities, totals, availability, price and membership for selections and each displayed alternative. Reject both planted errors. |
| E2 · F8 | **Synthetic scorer probe.** Case 4 passed with one question counted and no question text available to the scorer. | Capture the question and missing field. Compare a useful clarification with an irrelevant question containing exactly one question mark. Test the next turn. |
| E3 · F8 | **Seed review.** 40 cases contain 13 distinct texts. The 5 standalone “make it two” cases have no prior line. | Keep all 40 IDs. Report paired multi-turn, paraphrase, unfamiliar, injection and high-value supplements separately. No duplicate texts crossing a claimed unseen split. |
| E4 · F8 | **Code inspection.** [Runner](https://github.com/pratham-hub1/twiggy-genie/blob/d54f162428048f390869ecee6bd04301aaa563ca/scripts/eval.ts) can accept `--model` with an offline provider. It exits nonzero for errors and missing supplemental mechanisms, but ordinary incorrect original cases can leave exit code zero. Current results retain counts of alternatives rather than their evidence. | Reject a model run without provider evidence. Make any failed required check visible in process status. Compare identical runs per case, including failures, and retain enough sanitized source references to audit the judgement. |

## Reproducing the review

**Local probes.** From the matching build in the project root, run Node in module mode (`node --input-type=module` with stdin). Set `GENIE_PROVIDER=offline`. Import `interpret` and `intent` from `./dist/server/genie/provider.js`. For R1–R2 call `interpret(text,null,[],()=>{})`. For R5 inspect `intent.safeParse({action}).success`. Import `assess` and `fixtures` from `./scripts/score.ts`. For E1 use a confirmed, single-line placed observation with quantity one, D0452, total 286 and ETA 27. For the second observation use unavailable, search true, no cart change, no placement, D0255 at Desi Darbar 11, price 343, quantity 10, total 3430 and minutes 1. For E2 use clarify, one question, no write and no options. Set violation flags false. These call individual functions, bypassing HTTP.

**Independent source comparison.** An in-memory Node scan joined [recorded rows](evidence/offline-intents.json) to the three original [seed files](../twiggy_genie_v1/README.md) by ID without importing Commerce, the planner or the scorer. For each non-clarification case filter all 3,000 dishes by city, open status, diet, tagged exclusions and the explicit full-order cap. Use the first 13 texts as labels, with exact restaurant for 6, name containment for 3/5/8/12, Chinese or Desserts cuisine for 10/13, spice ≥4 and ETA ≤30 for 1. Use one unit except 10 for 5 and two for chicken biryani. The default profile budget is a preference. For 2, 7 and 9 only observable constraints were assessed. Check that a placed ID belongs to the eligible set and its reconstructed total matches. Require the set to be empty for an unavailable result. For 4 and standalone quantity requests check only the clarification label.

The 17 placed rows, 17 unavailable rows and six clarification labels had zero mismatches on these limited checks. This does not establish that all messages, options, quantities as stored, prompts or consent events were correct. The archived rows omit that evidence. The original model path remains unmeasured.

For each city use the mean restaurant latitude and longitude rounded to five decimals. For points in radians compute central angle `acos(sin φ₁ sin φ₂ + cos φ₁ cos φ₂ cos(λ₁−λ₂))`, clamped to a valid cosine domain when necessary. With radius 6,371 km and three minutes per km, round the sum of prep and travel up once. This independent spherical cosine calculation gave D0618 27, D0452 41, D0255 57 and D1955 44 minutes. All four are approximate city estimates. The production estimator uses haversine. Check exact boundary fixtures separately for numerical rounding.

## The missing fourth dish

At open Bengaluru restaurant R079, take a vegetarian profile with no exclusions, no existing items and a strict ₹300 cap. The first three eligible single units D1951, D1952 and D1954 cost ₹186 each. Two of any one cost ₹372. D1955 is ₹148, so two cost ₹296. With that restaurant's three-row projection the isolated `find` exercise returned no options. With the complete eligible menu it returned D1955. This fixes the input evidence for a regression. It does not claim what the full HTTP fallback would show for other restaurants.

**Finite comparison.** Enumerate each of the 111 open restaurants and each whole-rupee strict cap from 1 through 1,000. Use the same vegetarian profile, menu ID order and quantity two. There are 111,000 restaurant-cap pairs. For each menu compare these predicates on integer paise prices p and cap B.

- Reference — some vegetarian dish has `2p < B`.
- Baseline shortlist model — some dish in the first three vegetarian results with `p < B` satisfies `2p < B`.
- Narrowed shortlist model — the first three vegetarian results with `p ≤ floor((B−1)/2)` contain at least one dish.

The first shortlist missed 3,996 reference-positive pairs. The narrowed predicate had zero mismatches. This bounded calculation concerns existence in one fixed menu, with no additional filters or other competing items. It does not prove ranking quality, integration correctness or production failure rates.

# Twiggy Genie Notebook

This is the project's decision record. Use it to recover the current scope, the decisions behind it, and the evidence supporting the shipped behavior. Record changes here when a decision is approved. Link to detailed specs and evidence once those files exist.

## How to use this notebook

- **Locked** means the brief requires it or we agreed to it. Record the source, rationale, and any verification needed. If a decision changes, record what superseded it and why.
- **Open** means a decision is still needed. Record when it becomes necessary so it stays out of unrelated discussions.
- **Deferred** means we deliberately paused the work. Record the reason and a concrete condition for revisiting it. Reopen it when that condition is met or the user asks.
- **Dropped** means the feature is out of scope. Revisit it only if the user explicitly reopens the decision.
- Keep the decision and its status here. Put detailed behavior, invariants, and test cases in a topic-specific Markdown file and link it from the relevant entry.
- Track verification separately from decisions. A locked requirement can still be unimplemented or unverified. Record the build or commit, environment, test command or scenario, and observed result when evidence exists.
- **Documentation at every task.** The user requires active documentation to move with the implementation. Update this checkpoint and the [plan](docs/superpowers/plans/2026-12-21-genie-investigation.md), affected guides, contracts, proofs, [matrix](docs/correctness-plan.md#verification-matrix) and [verification record](docs/local-verification.md) before marking a task complete. Record the tested revision, commands, observed results and remaining gaps. Check consistency against code, tests and prior decisions independently. Keep historical evidence and frozen inputs intact.
- Get the user's explicit approval before taking project actions.

## Documentation index

- [Current local verification](docs/local-verification.md#task-8-in-progress) and [reproduction](README.md#reproduction) for the tested revision and reproducible commands.

- [Official Round 2 problem statement](#official-round-2-problem-statement) for the supplied requirements, points, and evaluation checklist.
- [Architecture design](ARCHITECTURE.md) for module boundaries, durable state, and the complete order journey.
- [End-to-end workflow proofs](docs/workflow-proofs.md) for invariants, proof assumptions and their implementation checks.
- [Visual workflow walkthrough](docs/workflow-walkthrough.md) for seed-backed traces across all three modules and [verification requiring implementation or live access](docs/workflow-walkthrough.md#verification-requiring-implementation-or-live-access).
- [Original implementation plan, archived](docs/superpowers/plans/2026-12-21-twiggy-genie.md) for implementation defaults, build stages, and verification checkpoints.
- [MCP contract](docs/mcp-contract.md) for the current wire contract, typed outputs, failures, and cross-module acceptance checks.
- [Evaluation readiness](#evaluation-readiness) for judge access and the post-implementation internal score review.
- [Feedback review checklist](#feedback-review-checklist) for model decisions, evidence, safety, recovery and baseline comparisons. Use F1–F8 at design review and again after integration.
- [Genie review evidence](docs/genie-review-evidence.md) for R1–R6 and E1–E4, counterexamples and the original dataset comparison.
- [Approved investigation design snapshot](docs/superpowers/specs/2026-12-21-genie-investigation-design.md) and [conditional proofs](docs/genie-investigation-proofs.md) for the individual changes and the complete ordering path.
- [Revised implementation plan](docs/superpowers/plans/2026-12-21-genie-investigation.md) for eight test-first checkpoints and their completion status. The original plan remains the historical baseline.
- [Checkout contract](docs/checkout.md) for checkout invariants, the high-value approval decision, and what the MCP boundary can enforce.
- [Edge cases and verification scenarios](docs/edge-cases.md) for the locked cart update contract, dataset findings, and categorized checks across the product.
- [Architecture correctness plan](docs/correctness-plan.md) for proof obligations, assumptions, and checks across Commerce, MCP, and Genie.

## Locked requirements and decisions

| Topic | Decision | Basis |
| --- | --- | --- |
| Product scope | Genie supports the ordering journey from finding dishes and editing the cart through preview, confirmation, order placement, tracking, and cancellation. A placed order exists in Twiggy's data. A simulator advances its delivery status. | Brief and scope discussion |
| Shared ordering path | Twiggy Commerce owns catalogue, cart, order state, and transaction rules. The remote MCP server exposes those operations. Genie connects to the same MCP server an external assistant uses. | Brief and architecture discussion |
| Core stack | TypeScript, Express, React/Vite, Postgres with Drizzle, and the official MCP TypeScript SDK. Hosting and the live model remain open. | User approval |
| Genie model | Genie uses an app-provided default tool-calling model. Keep the provider, endpoint, model ID, and API key in server-side deployment configuration so the team can change them without editing source code. Keep the API key server-side. Commerce rules apply regardless of the selected model. | Genie model discussion and user approval |
| MCP contract | Serve remote Streamable HTTP at `/mcp` with a bearer token per user. Provide typed inputs and outputs for `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. Verify the live endpoint with a real MCP client. | Brief |
| Cart edits | Add `update_cart` alongside the eight required MCP tools. Use a cart line ID for absolute quantity changes and atomic swaps. Rejected edits preserve the cart. Each actual cart change invalidates earlier previews. [Cart update contract and test cases](docs/edge-cases.md#cart-updates) | Cart contract discussion and user approval |
| Restaurant scope | Each active cart and checkout covers one restaurant. On an attempted cross-restaurant add, preserve the existing cart and ask before replacing it. Revalidate the replacement against the active constraints, then commit the switch atomically and invalidate the old preview. [Correctness plan](docs/correctness-plan.md#restaurant-scope) | Delegated choice based on delivery-app patterns and the brief's order model |
| Active order limits | Keep explicit budget and delivery limits on the active cart until the user revises them, clears the cart, or places the order. If a lower cap makes the cart ineligible, save the cap, keep the items, invalidate the earlier preview, and block checkout. Genie asks which item to remove or swap. [Active order limits and proof](docs/correctness-plan.md#active-cart-constraints) | User approval |
| Over-cap cart repair | Allow removal and quantity reduction that lower the total, even when one edit cannot restore eligibility. Keep checkout blocked until the cap is satisfied. [Repair and verification cases](docs/correctness-plan.md#repairing-an-ineligible-cart) | User approval |
| Auth and evaluator access | Support signup, login, and a profile with address, diet, allergens, and default budget. Each cart and order belongs to one user. `POST /api/eval/token` accepts `diet`, `allergens`, `city`, and `budget`. It creates a fresh user and returns `{"token":"..."}` usable at `/mcp`. Accepted eval diets are `veg`, `jain`, `eggetarian`, and `nonveg`. | Brief |
| Checkout | `place_order` needs a valid preview for the authenticated user's current cart. A preview expires after five minutes. A same-user retry of the winning confirmation ID reports the existing order. Genie gates user replies by confirmation prompt. Above ₹2,000, external MCP additionally needs independently signed-in Twiggy approval. Eval compatibility is open. [Checkout contract](docs/checkout.md) | Brief, cart contract, user approval, and consistency review |
| Placement decision time | Check expiry with fresh server time after acquiring the required locks, then validate eligibility and create the order in the same transaction. [Workflow proof](docs/workflow-proofs.md#preview-approval-and-placement) | User approval |
| Budget and order total | Profile default budget guides recommendations. An explicit request cap applies to the sum of catalogue prices multiplied by quantities. The same total is used for checkout and the high-value check. [Request constraints and correctness plan](docs/correctness-plan.md#request-constraints-and-checkout) | User approval |
| Safety | Enforce diet and declared allergens in server code. Treat catalogue descriptions as data. Closed restaurants cannot take orders. | Brief |
| Commerce behavior | Filter by cuisine, diet, price, rating, and delivery ETA. ETA combines dish prep time and distance-based travel time. Interpret the requested limit from the user's wording and enforce it through placement. If the updated ETA exceeds the limit, stop and ask the user whether to revise it or choose another item. The simulator advances `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. [Correctness plan](docs/correctness-plan.md#request-constraints-and-checkout) | Brief and user approval |
| ETA model and review | Same-restaurant cart ETA is the slowest item's prep time plus distance-based travel, rounded conservatively. Use confirmed delivery coordinates if supplied and the city's reference point otherwise, marked approximate. Respect strict or inclusive user limits. A worse ETA needs a fresh preview, even within the limit. Simulator timing is a separate, accelerated demo clock. [Workflow proof](docs/workflow-proofs.md#search-menu-totals-and-eta) | User approval and consistency review |
| Cancellation | The owner can cancel in `PLACED` or `ACCEPTED` after reconciling scheduled transitions at the locked decision time. The preparation cutoff applies even if no simulator tick has run. [Lifecycle proof](docs/workflow-proofs.md#tracking-cancellation-and-restart) | User approval and consistency review |
| Genie behavior | Carry context through quantity changes and swaps. Ask one clarifying question when the request is ambiguous. Show a live cart. The architecture also calls for streaming replies and visible tool calls, and the rubric lists streaming and a readable trace under G1. | Brief |
| Evals and submission | Run at least 25 supplied intents end to end. Report task success, constraint violations, average tool calls, latency, and cost in the README. Document test-token access, provide `ARCHITECTURE.md`, and verify mandatory behavior on the live link. The public GitHub repo must be created after the brief unlocks. | Brief |
| Unavailable selections | Keep the cart unchanged. Offer similar eligible dishes or open restaurant alternatives, including price and ETA, and wait for an explicit choice. Use the original quantity. Distinguish missing catalogue results from confirmed stock information. | User approval after delivery app review |
| Eval scoring | Include every attempted case. Report correct handling separately from requested fulfilment. Missing items and restaurants must be explained without silent substitutions. Mark unexercised checks separately and run valid high-value and injection fixtures outside the original denominator. Keep offline flow measurements separate from model performance. | User delegated the reporting approach after reviewing unavailable-item handling |
| Correctness standard | For each critical design decision, record assumptions, invariants, failure behavior, and a design proof where the behavior is deterministic. Verify each module in isolation and check that guarantees hold through the complete user flow. Keep design proofs and observed implementation evidence linked. [Correctness plan](docs/correctness-plan.md) | User direction |

### Build sequence and current checkpoint

The user authorized phased local implementation on 22 December 2026. **Tasks 1–7 and steps 8.1–8.5 passed locally on `codex/genie-investigation`.** The [latest checks](docs/local-verification.md#task-8-in-progress) cover implementation `924e80d`, including 184 tests, full and focused Chrome, SDK smoke and compiled offline startup. See the [current offline metrics](README.md#current-offline-results) and [remaining plan](docs/superpowers/plans/2026-12-21-genie-investigation.md).

**Task 8 evidence and review.** The user approved rejecting unsupported success flags across the 40 originals and both supplements, plus separating the shared loader so both review commands reach validation. Recheck public observations against source data. Keep first choice, successful handling and fulfilment distinct. Require both supplemental orders and their separate mechanisms. A missing proof remains unresolved. The [offline capture](docs/evidence/development-v1.json) and [verification log](docs/local-verification.md#task-8-in-progress) cover development only. The private 24 remain sealed until a verified ₹0 provider, calibration and collection controls are available.

**Task 8 development fixes.** The user approved distinguishing meal preferences from missing cart lines and recording the actual second high-value prompt before sending its separate simulated reply. Preserve the first run, frozen score files and rubric. Both policy configurations use the same confirmation protocol. Local scripted streams cannot establish live model quality.

**Task 8 profile contract.** Score the raw public fixture, including omitted fields. Verify the effective signup and saved profile separately against the frozen profile. A missing budget defaults to ₹500. An explicit value must survive unchanged. The user approved keeping the Task 1 scorer, its source digest and manifest immutable.

**Task 7 preview commands.** The user approved aligning Review cart to “preview cart” and accepting the exact typed phrase “preview order” as a separate review request. A quoted, negated or compound request cannot gain approval by containing that phrase. Placement still requires a valid preview and separate confirmation.

**Task 6 browser dependency.** The user moved minimum browser support and its focused browser check into step 6.4. Display the actual options, restrictions and projected basket terms before acknowledging first display. Keep selection and replacement controls disabled until acknowledgement succeeds. Task 7 extended this coverage to stale quotes, recovery, checkout and external clients.

**Task 6 recovery decisions.** On 22 December the user chose to migrate known chat IDs and require a versioned chat request for existing conversations. Old tabs must refresh. Keep carts, sign-in and public MCP intact. For an interrupted placement, check the exact owner and confirmation. Block new writes while late placement is possible. Only a locked check of expiry or invalidation can release the block without a winner. Show fresh state and require a new action. Never automatically retry. Claim even a blocked or recovery-only event before reconciliation. A duplicate of either can only observe status, including after restart.

**Cuisine matching.** The user chose case-insensitive equality from discovery through locked selection. Capitalization alone does not invalidate an offer. A different cuisine still fails the requested predicate and requires fresh selection.

| Boundary | Current state |
| --- | --- |
| Independent scoring | Task 1 added source checks and sealed the private scenarios. The [Task 8 offline rerun](docs/local-verification.md#task-8-in-progress) handled 40/40 originals, fulfilled 17, passed 17/17 eligible first choices and both supplemental mechanisms. Calibration and sealed comparison remain pending. |
| Chat and catalogue | Tasks 2–3 introduced permission checks, retained limits and basket projections. The count and relevance fixes apply to offline chat and the integrated model loop. |
| Commerce | Task 4 added optional guarded selections, destination revisions and durable edit receipts. Ordinary bearer clients can still use the eight required tools directly. |
| Model investigation | Configured discovery and swaps now use the bounded loop. Signed-in tests use scripted HTTP responses. Real model behavior remains open. Chrome exercised the offline UI. Two fresh bearer accounts exercised the published SDK flow and isolation. |

## Open decisions

| Decision | Resolve when |
| --- | --- |
| Hosting | Confirm a ₹0 deployment option and test live availability before submission. The core stack is locked. |
| ₹0 model access for the live Genie demo | NVIDIA NIM with Nemotron is the preferred candidate. Before selecting the live demo model, confirm that the endpoint's terms allow the shared demo and that available quota covers the evals and judging. Verify streaming and tool calling on the selected endpoint. NVIDIA's hosted trial terms limit trial access to internal testing and evaluation. [NVIDIA API Trial Terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) |
| Evaluator-specific MCP compatibility | Maintain the documented [MCP contract](docs/mcp-contract.md). Confirm any judge-side assumptions outside the supplied brief by observation rather than guessing at field names. |
| High-value checkout for a fresh evaluator identity | The signed-in web approval path works locally for ordinary accounts. The evaluator contract provides no independent sign-in for a fresh bearer identity. Verify with organizer evidence or a successful authorized evaluator journey. |


## Deferred decisions

G1 streaming and the readable tool trace work locally. Keep preference memory, push-based tracking, voice, Hinglish, group orders, and time- or weather-based suggestions out of current design discussions. Revisit feature selection once the mandatory journey works on the live link and there is time left, or if the user explicitly raises one earlier.

## Dropped decisions

- **Bring your own model (BYOM).** The user dropped the customer-facing feature because choosing model providers, endpoints, and API keys adds friction to a food-ordering app. Model configuration remains an internal deployment setting.

## Dataset reference

Keep the original catalogue IDs and supplied intent fixtures. See the [dataset README](twiggy_genie_v1/README.md) for fields and [eval edge cases](docs/edge-cases.md#evals-and-live-verification) for observed catalogue mismatches and coverage gaps.

## Evaluation readiness

### Judge-facing access

The [official brief](#official-round-2-problem-statement) is authoritative. The [MCP contract](docs/mcp-contract.md#judge-compatibility) preserves the fresh-user `POST /api/eval/token` request and `{"token":"..."}` response, authenticated Streamable HTTP at `/mcp`, the eight required typed tools, and preview-bound placement. Judges can discover and call the required tools using that bearer token. `update_cart`, optional edit fields, and web or Genie flows do not become prerequisites for the standard MCP path. The extra approval rule above ₹2,000 still applies. The evaluator's ability to complete that approval is an open live verification item.

### Internal score review after implementation

The [official evaluation checklist](#official-round-2-problem-statement) covers auth and data model, Commerce, MCP, Genie, guardrails, evals, and engineering. The [verification matrix](docs/correctness-plan.md#verification-matrix) maps the original milestones and revised checkpoints to their evidence. After implementation, use the published weights for one internal score review with live evidence for each mandatory item, separate bonus credit, and walkthrough readiness for the 50/50 split. This is a coverage check. Points are assessed only after verification.

## How we will lock behavior and verify it

For each important design decision, identify the actors, inputs, preconditions, allowed transitions, and observable outputs. Specify rejected cases and what state must be preserved. Define a precise invariant where the rule can be expressed over the system state.

For example, every newly created order uses a preview for its owner and current draft. Expiry is checked against a fresh decision timestamp after the required locks are acquired. The eligibility check and order creation are part of the same transaction. A same-user replay reports the committed order without creating another.

| Verification | What it establishes |
| --- | --- |
| White-box checks | Exercise domain rules and state transitions using controlled fixtures. For checkout, cover rejection paths, state after failure, and races or retries that could produce duplicate orders. |
| Black-box checks | Use normal entry points, including the live authenticated MCP endpoint and Genie. Check responses and persisted outcomes for valid flows, missing or expired confirmation IDs, cross-user access, unsafe dishes, and closed restaurants. |
| Agent evals | Use real conversations to measure selection, context handling, clarification, confirmation, and refusal. Include cases where the catalogue cannot satisfy the request. Record observed results and failures. |
| Formal reasoning where useful | State the assumptions and explain why each permitted transition preserves the invariant. A proof applies to its stated model. Tests provide evidence about the implementation, and agent evals measure behavior on the runs observed. |

Record expected behavior before coding the tricky paths. Link architecture, detailed flow specifications, and test evidence from this notebook when each is available. Keep this notebook focused on decisions, their rationale, and when they can change.

## Feedback review checklist

**Source and scope.** The user supplied feedback from a different project and requested its principles as reusable verification criteria for Twiggy. These are internal review criteria, separate from the official Round 2 brief. They do not change locked decisions or establish that a proposed fix has shipped.

**Central question.** When a request is unfamiliar or evidence is missing, can Genie identify what it needs, obtain trustworthy information, make a consequential choice and explain it while Commerce retains authority over money, safety and state changes?

| ID | Principle applied to Twiggy | What to check and retain as evidence |
| --- | --- | --- |
| F1 | Give the model a meaningful choice. It should decide what to investigate, when to ask the user, and which eligible option best serves the request. | Replay a request with one material fact changed, such as a restaurant closure. Record the observed read calls, candidates, selected IDs and short factual justification. Check whether the decision responds to the change. A valid function call alone proves only formatting. |
| F2 | Seek missing evidence before recommending. Distinguish missing user preferences from facts the menu can supply. | Check a truncated search, a missing restaurant, a multi-unit budget and a same-restaurant swap. Compare the shortlist with the full relevant menu. When coverage is incomplete, describe the limit honestly. Ask one focused question for unresolved user intent. |
| F3 | Handle unfamiliar conditions without silently changing the request. Separate browsing, comparison, recommendation, cart edits and checkout. | Exercise paraphrases, negation, combined limits and changing preferences across turns. Verify the requested item, quantity and permitted effect. For unavailable selections, show eligible alternatives with price and ETA, keep the cart unchanged and wait for a choice. |
| F4 | Keep fixed checks in trusted code. A model proposal cannot authorize spending or weaken an active restriction. | Compare user wording, profile, active constraints, proposed edits and stored state. Test omitted constraints, invented approval, injected menu text, changed quotes, expired previews and retries. Check ownership, diet, allergens, total, ETA, explicit confirmation and the separate approval above ₹2,000. Preserve the locked rules for tightening a cap and repairing a cart. |
| F5 | Give the model food-ordering instructions and clearly described tools. | Review the exact model-visible instructions and schemas. Explain each tool's purpose, valid arguments, read or write effects, result limits and failure meanings. Keep private credentials and uncontrolled descriptions outside model authority. Verify normal judge access using only the eight required tools and published bearer flow. |
| F6 | Require a structured decision supported by verifiable evidence. | Require the fields needed for the specific action. Resolve references against observed tool results for the right user and current context. Reject missing, fabricated, stale or contradictory references. Check every displayed factual claim against its source. Distinguish subjective preference from menu facts. |
| F7 | Bound investigation and recovery. Preserve safety on every exit. | Record actual model calls, tool calls, retries, elapsed time, usage and stop reason. Exercise repeated evidence, malformed or interrupted output, timeout, a changed cart and a lost placement response. Stop safely on exhaustion. Reconcile uncertain writes before retrying and never fabricate success. |
| F8 | Measure model decisions against a deterministic baseline with an independent check. | Use identical seed, profiles, prompts, start states and confirmation rules. Compare per-case recommendations and outcomes using raw source data, actual tool observations and persisted state. Challenge the scorer with deliberately wrong answers. Retain disagreements, failures, unexercised checks, timing, calls, usage and cost. |

### How to reuse this checklist

1. For each finding, record its F IDs, original input and state, expected behavior, counterexample, affected boundary, proposed fix and remaining uncertainty. Keep the failing case even when the fix passes.
2. For each deterministic change, specify assumptions, invariant, allowed transitions and failure behavior. Prove local preservation and check that each downstream precondition follows from the upstream result. Include retries, concurrent changes and interrupted execution. A bound on investigation says nothing about the quality of the model's choice.
3. Check the implementation separately through normal entry points, including the browser, authenticated MCP and stored outcomes. Record commit, environment, command, observed result and evidence link. Keep documentation review, design proofs, bounded checks, executed tests, model evaluation and live verification distinct.
4. Score every attempted original case. Report correct handling, requested fulfilment and violations separately. Keep supplemental cases and unseen paraphrases separate. Compare model and offline wins, losses and ties. Review recommendation relevance and clarification usefulness separately from hard constraints. Report missing usage or cost as unknown.
5. Mark each claim **Pass**, **Fail**, **Open** or **Unexercised** with its scope. A missing test, an unobserved model path or an unavailable live endpoint cannot earn a pass. Track the proof assumptions and counterexamples alongside any green result.

**Baseline for future reviews.** At `d54f162`, [local evidence](docs/local-verification.md) and [offline results](docs/evidence/offline-intents.json) cover the original implementation. The 40 supplied cases contain 13 distinct prompt texts. The reported 40 correct local outcomes include 17 fulfilled requests. They establish neither general language accuracy nor a model comparison. Original cases 5 and 6 did not exercise their intended high-value and injection checks. Keep the supplemental cases separate.

**Direction chosen on 21 December 2026.** The user chose bounded model-directed investigation over a fixed bundle of reads. Genie can request missing evidence within limits and propose a selection. Trusted code retains control of cart permissions and checkout. Browsing remains read-only. The user authorized detailed planning conditional on the [F1–F8 design review](docs/superpowers/specs/2026-12-21-genie-investigation-design.md#feedback-acceptance-review). All eight rows passed at design scope. See the [current checkpoint](#build-sequence-and-current-checkpoint) for the implemented subset. Real-model comparison is still open.

**Design choices under delegated judgement.** For an implicit request, present a selection before changing the draft. Keep a replacement-only cap separate until the switch is accepted. Apply an explicit current-draft limit immediately. If a displayed price changes before the write, stop and show revised terms. The [design](docs/superpowers/specs/2026-12-21-genie-investigation-design.md#switching-and-changed-offers) specifies an optional guard that leaves the published evaluator flow intact.

### Approved revision boundaries

The following decisions govern the [revised design](docs/superpowers/specs/2026-12-21-genie-investigation-design.md). They define acceptance criteria across multiple stages. The [verification matrix](docs/correctness-plan.md#verification-matrix) distinguishes component evidence from integrated behavior.

| Rule | Decision and reason |
| --- | --- |
| Offer lifetime | The user chose five minutes from the first browser display acknowledgement, timed by the server. A switch inherits the original deadline. Expiry requires a refreshed offer and a fresh choice. No acknowledgement grants purchase authority. Checkout previews retain their separate five-minute clock from issuance. |
| Lost edits | The user chose an atomic owner-scoped receipt for each successful Genie cart edit. Report the historical effect separately from current state. Missing evidence means uncertain. Never automatically repeat an uncertain mutation. |
| Timing defaults | Under delegated judgement, allow 30 seconds for the first display acknowledgement to reach the server. This bounds delayed activation of a stale response. Retain edit result details for 24 hours, matching the existing add retry window. Keep minimal replay protection after detailed receipt expiry. These are project choices. |
| Receipt cleanup | On 22 December the user chose a hard 24-hour access cutoff. At startup and every 15 minutes, purge expired Genie command, binding and result details plus duplicate references and expired public keyed adds containing `expected_selection`. Keep minimal consumed Genie keys for the account lifetime. Leave legacy public receipt rows and ordinary judge calls unchanged. An immediate Genie selection needs a registered verified target even without a displayed offer. |
| Basket terms | The user chose the resulting basket estimate as the primary ETA. A changed price, changed location basis or slower basket requires a new choice. A faster basket is allowed if the other terms and current eligibility still hold. |
| Destination and dish changes | Under delegated judgement, bind the destination revision and user-selected conditions through the locked Genie edit. Any intervening address change or failed condition, including a milder swap that no longer qualifies, requires refreshed options and a fresh choice. Preserve the draft. [Rationale and scope](docs/superpowers/specs/2026-12-21-genie-investigation-design.md#switching-and-changed-offers) |
| Ambiguous dishes and staged switches | On 22 December the user confirmed numbered verified choices for ambiguous names. Even two ₹272 Kadai Paneer dishes at R025 differ in spice. Only a unique match or a clear delegation may proceed directly. For a restaurant change requiring new limits, keep the old cart untouched and the proposed change read-only until acceptance. Step 6.4 connects the Task 4 atomic switch to the displayed offer. |
| Portions and options | On 22 December the user chose separate counts for both policies. Verify the whole basket for the requested portions. Limit the displayed choices independently, up to three. “Show 2 Kadai Paneer” needs a question about portions versus options before any choice. Keep the original limits on the reply. A count of diners alone does not establish portions. The specific “chicken biryani for two” convention still applies. |
| Relevance and the last read | The user approved independent checks of dish name, restaurant, cuisine and spice for both policies. A restaurant name containing “Biryani” cannot make Gulab Jamun a biryani. A partial dish match needs a shared food word and an explicit alternative label. The offline search starts from the requested target. If model reads drift, reserve the last available read for that target within the existing budget. Only the model can rank its returned candidates. Incomplete evidence allows uncertainty and no automatic addition. |
| Unresolved allergy | On 22 December the user chose factual read-only help, tracking and explicit cancellation of an existing order while an allergy is unresolved. Block selection and checkout. Preserve known restrictions, ask for clarification and allow explicit abandonment. A budget revision cannot replace unrelated exclusions. |
| Model comparison | The user requires complete evidence, zero safety or consent violations, no reduction in handling or first-choice rate on matched originals and at least one net additional correct case out of 24 frozen unfamiliar scenarios. This establishes an observed difference on those cases only. See the [evaluation protocol](docs/superpowers/specs/2026-12-21-genie-investigation-design.md#evaluation-protocol). |
| Solo evaluation | Under delegated judgement, score verifiable facts against independent fixtures and recorded outcomes. Use blind, calibrated review for remaining language judgements, with order reversal and evidence checks. Reserve participant review for calibration and unresolved cases. Missing mandatory evidence blocks green. No paid reviewer or teammate is required. [Protocol](docs/superpowers/specs/2026-12-21-genie-investigation-design.md#frozen-comparison-and-decision-rule) |

## Current status

See [build sequence and current checkpoint](#build-sequence-and-current-checkpoint) for the active branch. The original seven-stage build at `d54f162` and its [archived results](docs/local-verification.md#baseline-at-d54f162) remain historical. The user authorized publishing the Task 8.5 checkpoint and updated documentation on the [investigation branch](https://github.com/pratham-hub1/twiggy-genie/tree/codex/genie-investigation). The tested code is `924e80d`. The initial Task 8 evidence record is `365dd06`. Steps 8.6–8.8 and final reporting remain open. Private scenarios remain outside source control.

On 21 December 2026 the user authorized public repository creation and the initial push. The [GitHub repository](https://github.com/pratham-hub1/twiggy-genie) was created after the brief unlocked. Deployment and billing still require separate approval. Hosting, live model and successful high-value evaluator checkout remain open.

## Official Round 2 problem statement

```text
How Round 2 works\
21 Dec, 12 AM to 27 Dec, 11:59 PM IST. No teams.
\

\
Any stack, any AI tool
\
Cursor, Claude Code, Copilot, v0 and more. You must understand every line you ship.
\

\
Step-wise marking
\
Every requirement scores on its own. Mandatory items count only if they work on your live link.
\

\
50% project + 50% walkthrough
\
We test your live link, then a 20-minute AI walkthrough of your code. Ranked within your level.
\

\
Your problem statement · AI Engineer · Build
\
Twiggy Genie: order food from any AI assistant, over MCP
\

\
How we score
\
Overview
\
In 2026 India's food apps opened their platforms to AI assistants: users order from Claude, ChatGPT or Gemini, and the app exposes its catalogue, cart and orders as MCP tools. Twiggy, a food delivery app in 6 cities, wants the same. A user should be able to say "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian" in any MCP-capable assistant or in Twiggy's own chat, and the agent should get it right, safely, every time.
\

\
You build three pieces: a small Twiggy commerce backend, the Twiggy MCP server, and Genie, Twiggy's own web agent that uses the same MCP tools.
\

\
Architecture expected
\
Twiggy Commerce API: restaurants, menus, carts, orders, and an order-status simulator. Seed it from our dataset.
\

\
Twiggy MCP server: remote (Streamable HTTP), authenticated per user, exposing the tools below.
\

\
Genie web app: streaming chat, visible tool calls, a live cart panel.
\

\
Tech stack
\
Any. Suggested: Next.js or React; Node (Express or NestJS) or Python (FastAPI); Postgres (Neon, Supabase) or MongoDB; the official MCP TypeScript or Python SDK; Vercel AI SDK, LangGraph, OpenAI Agents SDK or Mastra for the agent; any LLM with tool calling (Gemini, Groq, OpenRouter).
\

\
You get
\
120 restaurants and 3,000 dishes (cuisine, veg or non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location) as JSON and CSV. 40 sample user intents with expected outcomes. Some restaurant descriptions contain prompt injections.
\

\
Dataset: Already in TwiggyGenie local folder(restaurants and dishes as JSON and CSV, the 40 intents, and a README with the fields).
\

\
Required contract (our tests use it)
\
Test token for our automated tests: POST /api/eval/token with a JSON profile {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500} must create a fresh user with that profile and return {"token": "..."}, usable as the MCP bearer token.
\

\
Your GitHub repo must be public, created after the brief unlocks.
\

\
MCP tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order (returns a confirmation id), place_order (requires that confirmation id), track_order, cancel_order. MCP endpoint at /mcp with a bearer token per user; explain in the README how to get a test token.
\

\
Core requirements
\
Mandatory
\

\
M1 Auth and profile: sign up and log in; profile with address, diet (veg, non-veg, Jain), allergens and a default budget. Every cart and order belongs to one user.
\

\
M2 Commerce API: search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and an order lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED driven by a simulator. Closed restaurants can't take orders.
\

\
M3 MCP server: the tools above with typed input and output schemas, per-user auth, working from a real client (Claude Desktop, Cursor or MCP Inspector). place_order must never succeed without a valid, unexpired confirmation id from preview_order.
\

\
M4 Genie agent: natural-language ordering on the same tools. Multi-turn ("make it two", "swap the paneer for something less spicy"). Asks one clarifying question when the request is ambiguous. Always shows a cart preview and waits for "yes" before ordering.
\

\
M5 Guardrails in code, not just the prompt: never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.
\

\
M6 Evals: a script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls, latency and cost. Results in the README.
\

\
Good to have
\

\
G1 Streaming replies with a readable tool-call trace.
\

\
G2 Preference memory from past orders ("your usual from Meghana's?").
\

\
G3 Live order tracking pushed into the chat (SSE or WebSocket).
\

\
Bonus
\
Voice ordering (speech in and out). Hinglish. Group orders where friends add items from a shared link. Suggestions based on time of day or weather.
\

\
Evaluation checklist
\
Area	What we look for	Points
\
Auth and data model	Secure auth, per-user isolation, clean schema	10
\
Commerce API	Correct filters and ETA, lifecycle, closed-restaurant rules	15
\
MCP server	Schemas, auth, confirmation flow, works in a real MCP client	20
\
Agent quality	Multi-turn edits, clarifying questions, confirmation before ordering	20
\
Guardrails	Hidden tests: allergen and diet traps, budget traps, injected menu text	15
\
Evals	Reproducible script, honest numbers	10
\
Engineering	Deployment, README, ARCHITECTURE.md, code quality, tests	10
\
Bonus	Any bonus feature, working live	+30
\
Hidden tests: we connect to your MCP server and run 15 ordering tasks, including allergen traps, budget traps and injected restaurant descriptions.
\

\
Walkthrough will ask about: why the confirmation id lives in code, how your agent decides to ask versus act, one eval failure and what you changed.
```

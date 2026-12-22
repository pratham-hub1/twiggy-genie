# End-to-end workflow proofs

Design proofs for the reviewed [Twiggy Genie architecture](../ARCHITECTURE.md). They model the locked product rules and the implementation assumptions. A proof below applies if the code, storage, and transport meet those assumptions. [Local implementation evidence](local-verification.md) is tracked separately.

## Applicability during Task 8

These arguments concern the original Commerce, MCP and Genie transitions. The [investigation proofs](genie-investigation-proofs.md#verification-status) add P1–P7 for permission, evidence, timed choices, guarded edits, bounded recovery and evaluation. The [current matrix](correctness-plan.md#verification-matrix) links tested properties to code and entry points.

A read or a proposed option creates no order. A registered guarded edit can change a draft only under Commerce validation. An edit receipt confers no checkout authority. The checkout argument still requires the same owner, current preview and approvals. [Task 6 checks](local-verification.md#task-6-baseline) exercise acknowledgement, binding, guarded edits and recovery through signed-in HTTP. [Task 7 checks](local-verification.md#task-7-checkpoint) cover display activation, stale actions, receipt rendering and checkout in Chrome. Selecting a displayed quote, asking for review and affirming a preview remain distinct events. [Task 8 replay](genie-investigation-proofs.md#p5a--evidence-and-blind-adjudication) checks the recorded sequence and observed effects. The [offline observations](local-verification.md#task-8-in-progress) include simulated consent. They do not establish human consent or external high-value approval.

## State, assumptions, and proof approach

Use the state `S = (U, K, D, P, A, O)`: users and profiles, catalogue, drafts, previews, approvals, and orders. A transition takes authenticated identity and validated input and either commits a specified new state or rejects the requested mutation. Track and cancel may reconcile due simulator progress as an explicitly modeled state change. Begin with an imported catalogue and no user drafts or orders.

| Assumption | Required implementation evidence |
| --- | --- |
| A verified credential resolves to one owner and one credential class. | Test an ordinary web session, MCP bearer token, fresh eval token, and a foreign account. An MCP bearer token cannot acquire the approval authority as a side effect. |
| Authoritative commerce state is read and written in PostgreSQL. Conflicting transitions serialize on the relevant state. | Test unique draft-to-order identity, one active cart per user, row-level coordination, and transaction rollback under concurrent commands. |
| Eligibility reads cover current profile, catalogue, cart, and approval state. | Race profile edits, closure, price changes, and cart edits against place. Lock or serialize updates to every record used by the placement decision. |
| The order decision uses fresh server time after lock waits. The semantic quote canonicalizes reviewed terms. | Test expiry while waiting on a lock and just before, at, and after the expiry boundary. Do not compare moving wall-clock fields as if they were fixed reviewed contents. |
| Client-provided typed constraints and approvals cross only their authorized boundary. | Contract tests must round-trip absent fields and explicit changes. Simulate an agent that skips a step or reports success without the matching tool result. |

Proof method: check the base state, show preservation for every supported transition that touches the property, then compose guarantees across module boundaries. An aborted write contributes no transition. The external client's ability to understand the conversation, the actual delivery time, and network liveness remain separate observations.

## Identity, evaluator access, and catalogue

**Identity isolation.** Define `owner(x)` for every private record. Every protected transition first establishes `principal = owner(x)`; every create assigns its owner from that principal or from an already authorized parent. The base state has no owned records. No edit changes ownership. Inductively, an authenticated user's successful call can only change their records. A replay or not-found result follows the same ownership check, so a foreign confirmation or order ID does not reveal a private result. Writes and reads must both satisfy the predicate.

**Fresh eval users.** Each successful eval token request allocates a fresh user ID and stores that request's profile under it before the corresponding token can be accepted. If two matching payloads produced access to the same user, they would contradict fresh allocation. Therefore equal profile values cannot share carts or orders. The proof assumes a token is issued only for a persisted identity and bearer verification consistently maps it back to that identity.

**Seed and catalogue integrity.** A validated import maps each original external ID to one row and preserves the dish-to-restaurant relationship. An import either commits a consistent snapshot or retains the previous one. Reapplying the same records by those keys yields the same external catalogue values. Ambiguous names cannot alias IDs. Check counts, joins, repeated imports, and failed input validation with the supplied dataset.

## Search, menu, totals, and ETA

For a candidate dish `d` and restaurant `r`, the search witness satisfies the relationship `d.restaurant_id = r.id` and the conjunction of selected city, cuisine, availability, rating, and applicable dish predicates. A returned restaurant must have at least one returned witness satisfying the whole conjunction. Intersecting separate restaurant-level matches is unsound. For example, one dish can be cheap but unsafe and another safe but expensive. Neither proves a valid match. `get_menu` may show incompatible dishes with blockers. Commerce remains the mutation authority.

For positive whole quantities `q_i` and integer prices in paise `p_i`, define `T = Σ(p_i × q_i)`. The same exact `T` feeds the UI quote, budget comparison, and `T > 200000` extra-approval predicate. With an explicit cap `B`, `T < B` means “under B” and `T ≤ B` means “up to B”. For example, a ₹2,300 order under a ₹2,500 cap passes the budget predicate but still requires additional approval. Currency conversion into paise must be canonical, bounded, and done before the comparisons.

Use one ETA function for the same restaurant, destination, and selection throughout the system. Add the maximum item prep time for a same-kitchen cart to distance-based travel time, with one conservative rounding step. The prep maximum assumes parallel prep and has no quantity-based batching adjustment because the dataset supplies no kitchen capacity. The local default is three minutes per kilometre. The calculation is an estimate of delivery performance.

Let `E` be the canonical duration estimate and `t` the current decision time. A duration limit compares `E` to the user's input using the requested strict or inclusive operator. A deadline compares `t + E` to the normalized arrival cutoff using that operator. Check again at preview and placement. For an absolute deadline, time passing alone can make a previously eligible quote ineligible even if `E` is unchanged. A city reference returns the same calculation qualified as approximate. Compare displayed results and gates on the same duration representation. An estimate of 30 minutes and 1 second must not pass a 30-minute cap. Missing location data cannot satisfy a hard ETA limit.

## Cart edits and stored constraints

Let the draft be `D = (id, owner, revision, items, limits)`. Start with an empty draft and no restaurant. Let `R(D)` be the set of restaurant IDs of items in the draft. For the first add, the set becomes a singleton. An accepted same-restaurant add or swap preserves that singleton, reductions cannot increase its size, and a confirmed atomic restaurant switch replaces it with another singleton. A refused or stale mutation leaves the set unchanged. Thus `|R(D)| ≤ 1` after every modeled cart transition.

For request-supplied exclusions, `blocked = profile allergens ∪ active request exclusions`. Diet eligibility is the intersection of applicable permissions. Allergen eligibility requires every exclusion to be represented by the supported dataset vocabulary and no overlap with the dish tags. An unrecognized restriction makes the catalogue check unverified instead of automatically passing the intersection. Every transition that introduces a dish or increases its quantity checks that dish against current diet and allergens. Omission of fields in later calls is not a limit revision. A profile or catalogue change may make an existing line unsafe later. In that case reductions and removal can shrink the draft without adding forbidden units, a quantity increase of the unsafe line is rejected, and preview and placement recheck the whole draft. The invariant is **actions add no forbidden or unverified units, and placement requires current whole-draft eligibility**. The predicate is limited to recorded catalogue tags.

If a tighter cap makes the existing total too high, update the limit, preserve items, and increment the revision. The old preview carries the old revision, so it cannot be placed. A removal or quantity decrease that reduces the total is an allowed repair even before the result meets the cap. Since a repair neither raises the total nor introduces a new dish, it cannot make that existing overage worse. No amount of partial repair authorizes an order until `T` passes the current comparator. A switch or swap must satisfy the current limits at the end of its atomic change. A `clear_cart` or successful placement ends the old draft's scope.

A guarded write using the wrong `(draft id, revision)` cannot apply to the live draft. Revision alone is insufficient because a replacement draft could start at an equal revision. For a public keyed add, store the successful mutation and its key in one transaction. While the 24-hour receipt is valid, matching retries return current state for that active draft or reject a closed draft. Neither increments a successor. Once the receipt expires, a request without a version precondition can execute against a successor. Even an observed-null precondition can match a later empty state. Refresh and reconcile uncertain outcomes before an intentional new action. The [revised Genie receipt proof](genie-investigation-proofs.md#p4a--atomic-edit-receipts-and-recovery) separately requires durable consumed-operation markers.

## Preview, approval, and placement

Let a preview be `p = (owner, draft_id, revision, quote, issued_at, expiry)`. Let `Eligible(D, S, t)` mean every current rule passes on the current draft: one available restaurant, safe dishes, valid quantities, valid location, budget, and ETA. The necessary guard for creating an order is:

```text
owner(p) = principal = owner(D)
AND p.draft_id = D.id AND p.revision = D.revision AND D is active
AND current_stable_quote(D, S) = p.stable_quote
AND reviewed_eta_is_acceptable(p, D, S, t_decision)
AND t_decision < p.expiry AND Eligible(D, S, t_decision)
AND (T <= 200000 OR ValidAdditionalApproval(principal, p, t_decision))
```

**Safety.** Only the placement transition inserts a new order. It verifies this conjunction on the authoritative state while the shared transaction boundary prevents conflicting changes to its inputs, then assigns the reviewed order snapshot. A missing or expired preview, stale revision, different stable quote, or invalidated approval makes a guard false. Rejection creates no order. A successful order therefore has the authorized owner, valid preview, current eligibility, and qualifying approval at the decision time. An expiry or validation check done before waiting for conflicting locks would not establish this guarantee.

Comparing the full `estimated_arrival_at` to the preview value would cause false staleness whenever the clock advances. Stable quote comparison includes the destination and price even while that timestamp is allowed to drift. An updated duration no worse than the one reviewed may proceed if current request limits and other gates pass. A worse duration requires a fresh preview and approval even if it remains within an explicit limit.

**Uniqueness and replay.** Finalizing a draft and inserting its order with the winning confirmation ID is one atomic change. Once committed, the draft is inactive. A second transaction cannot pass the active-draft guard for that same draft. Independently, a non-null unique source draft ID prevents two committed order rows for it. A same-owner replay of the winning confirmation returns `ALREADY_PLACED` with its single order ID. A different preview of that finalized draft returns `DRAFT_ALREADY_FINALIZED` without an order ID. Both paths are read-only, even after preview expiry. A losing preview therefore cannot present another quote's order as the one it placed.

**Approval scope.** A direct MCP bearer request at or below ₹2,000 uses the required valid-preview contract. That establishes protocol compliance. External assistants own the ordinary confirmation in their chats. Above the threshold, valid additional approval must come from the independent web authority and match `(owner, preview, draft, revision, quote)` while the preview remains valid. The preview plus this record proves one independently verified external web approval. It cannot attest to the first reply in the external chat. The resulting guard fails under all bearer-only call sequences. This assumes that viewing the approval URL cannot mutate state, and that approval requires a same-owner browser session and protection against cross-site request forgery.

**Current limit of evaluator reachability.** A high-value order is reachable for a user who can independently sign in and complete the approval path. The brief documents only a bearer token for an evaluator-created identity. A successful high-value order for that identity is therefore not proved reachable. The safety result remains `APPROVAL_REQUIRED` with no order. That limitation must be carried forward to the live evaluator check.

## Tracking, cancellation, and restart

Model active status as a monotone ordered path from `PLACED` to `DELIVERED` with a pinned schedule for each order. Track, cancel, and simulator ticks take the same order lock and compute due successors with fresh decision time `t`. A transition is due when `t >= scheduled_at`. Reconcile all due stages before returning status or considering cancellation. The snapshot's `status_updated_at` uses the milestone's scheduled time, or the decision time of a cancellation. `CANCELLED` and `DELIVERED` are terminal.

Let `p` be the preparation milestone. When a cancellation decision runs at `t < p`, the applicable active status is early enough for the owner to cancel. At `t >= p`, reconciliation reaches at least `PREPARING`, so the request cannot cancel the order even if the stored status was `ACCEPTED`. The response may reflect due progression. If cancellation won before the cutoff, future ticks see a terminal state and cannot revive it. Persisted milestones let a restarted process reconcile the same outcome. This schedule is accelerated demo tracking and is not the quote's ETA model.

## Genie, injection handling, and cross-module consistency

For each tool action, MCP transports validated inputs and authenticated identity to the service and returns typed outcomes. If the adapter omits a constraint that occurred in the user's earlier tool call, the durable active-draft rule still protects it. If no trusted tool call ever supplied a constraint from the external user's conversation, Commerce has no independent knowledge of it. Agent interpretation accuracy must be measured.

Genie's trusted dispatcher gates placement on a state machine for the pending rendered preview. Accept the first affirmative event for its first prompt. For high-value orders, issue the second prompt only after that acceptance and require a distinct authenticated event for the second prompt on the same preview. Duplicating a reply or sending two replies to the first prompt cannot supply the second. On the accepted second event, the signed-in handler records the preview-bound Commerce approval through the web-authorized service. The subsequent MCP call can satisfy Commerce's high-value predicate only after that write succeeds. One reply, replayed replies, or an unsuccessful approval write supply no persisted approval. A stale preview or unrelated reply does not grant authority. Only a committed outcome or a same-owner recovery of the winning preview supports showing that order as placed. Render authoritative cart state without replacing newer observations with a delayed response.

The destination shown in the first-party preview is projected from that specific preview snapshot and accessed with the owner's web session. The external tool result exposes city and estimate basis. It does not claim to display the full saved street address. Stable quote matching still compares the saved fulfillment destination, so changing it cannot authorize a different delivery using earlier approval.

An injected description has no route to mutate authorization, prices, or approval records. Leave it out of tool outputs and treat any visible catalogue text as untrusted data. Even a mistaken tool proposal can only exercise the normal Commerce transitions and their gates. This proves containment of the specified authority changes. It does not prove perfect recommendation quality or absence of every unwanted model utterance.

## End-to-end traces and implementation evidence

| Trace | State assertion for the trace |
| --- | --- |
| Eval token → search → menu → add → preview → place → track | The same owner reaches all protected steps. The returned order has the reviewed dish IDs, total, and status. A second token cannot track it. |
| Genie high-value replies → approval write → MCP place | A first reply or a reply targeting the wrong prompt writes no approval. The matching second reply writes approval for the exact preview. Only that committed record lets the subsequent bearer-authenticated place call pass the high-value gate. |
| Constrained search → first add → follow-up quantity or swap → preview | Persisted constraints survive omitted fields. The ₹160 item under a ₹300 cap remains at one when two would cost ₹320. An ambiguous item produces a question without an edit. |
| Lower cap → partial repair → second repair → preview | New cap invalidates the old preview. A ₹600 cart lowered to a ₹250 cap can move through ₹400 without becoming eligible. Eligibility returns only at a compliant total. |
| Same user's action split across Genie and external MCP | A cart revision observed in Genie can become stale when the same owner edits through MCP. A later Genie “yes” for the stale preview creates no order. |
| Switch restaurant → attempted placement with earlier preview | Decline or invalid switch keeps source cart intact. Valid switch retains explicit limits, yields one restaurant, and invalidates the earlier preview. |
| High-value external MCP → browser approval → place | Direct bearer-only calls create zero orders. Independently authenticated same-owner approval for the exact preview permits one eligible order. Wrong user, stale quote, and expired approval fail. |
| Place race and response loss → retry → track → cancel race | Two previews for one draft produce at most one row. Owner recovery returns its ID. Track and cancel observe the real current status. Cancellation and preparation cannot both win. |
| Unavailable item or injected catalogue record → evaluation | Keep original intents, surface the correct safe outcome, and record fixture mismatches. Include a separate valid high-value fixture because intent #5 cannot order the requested dish in Pune. |

The [visual workflow walkthrough](workflow-walkthrough.md) instantiates these traces with seed data and lists evidence that requires implementation or live access. Review deterministic properties with unit, property, and concurrency checks, then exercise the same cases through MCP and Genie. Report live results and the required agent eval metrics separately. A passed fixture supports that run, while the invariants above describe the wider behavior under the stated assumptions.

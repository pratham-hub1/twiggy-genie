# Genie investigation proofs and verification obligations

**Scope** — Approved revision [design](superpowers/specs/2026-12-21-genie-investigation-design.md). This extends the [existing workflow proofs](workflow-proofs.md). The [baseline counterexamples](genie-review-evidence.md) describe the original build at `d54f162`. All results below are conditional mathematical arguments or finite checks of a model. Product conformance, model behaviour and live operation need separate experiments.

## Assumptions and what could break them

A1. Authenticated owner, event, line, cart and prompt identities are unique within their scope. Each pending action is consumed at most once, including concurrent replies and restart. A process-local queue alone does not prove crash safety. Test interruption between the pending record, dispatch and result.

A2. Money is integer paise with checked sums and products. Quantities are integral in [1,100] after merging. Server time, menu records, profile and locks are authoritative at the operation's decision point. No parallel writer bypasses Commerce. Runtime checks must detect stale versions and a changed profile or quote.

A3. Trusted code is the only path to tools and persistent effects in Genie. Treat the model as an arbitrary source of proposals. An independent direct MCP caller uses the existing external contract. It has its own responsibility for conversational consent.

A4. A user's true meaning is external to the state machine. The proof takes recognized permissions and normalized rules as inputs. It cannot establish that every natural-language utterance is interpreted correctly. Unknown authority maps to no write. Test language coverage separately, including conflicting and missing clauses.

A5. Each local processing step terminates, external reads have enforceable timeouts and fuel is charged before a request, including failed attempts. An in-flight transaction may commit after a timeout. A deadline bounds waiting under these assumptions, never database atomicity or provider availability.

## Individual claims

### P1 · R1, R2 — Authority and restrictions

**B4 command coverage.** [Readiness](../server/genie/permission.ts) is a predicate on an existing admission. Direct requires the same in-memory review and scope, unchanged result, command replay at the original clock, matching restriction spans and remainder, and an admitted cart effect. A read cannot become direct. Ambiguous or delegated wording may request review, which grants no effect. A unique line check also requires more than a substring. Counts of options never authorize quantities. A known exclusion remains mandatory even when the positive command is fully covered. For example, D0618 with a dairy exclusion still needs eligibility checks. Rechecking current profile, owner, revision and destination remains essential. [B4 counterexamples](local-verification.md#b4-command-coverage) show where existing chat still bypasses this predicate. The end-to-end P1 obligation remains open until integration.

**B3 timing review.** Given original event time t, decision time d and basket duration m, a duration maximum compares m directly while “from now” compares d + m against t + the requested interval. Use consistent units and the original strict or inclusive operator. A later d cannot extend a fixed deadline. A soft preference contributes no hard bound. An unresolved allowance contributes no authority to loosen one. [B3 controls](local-verification.md#b3-timing-review) cover both clocks, missing ETA, same-turn correction and independent stored policy. Consumers must still supply the original anchor and refresh the basket estimate under lock.

**B2 boundary.** [Review](local-verification.md#b2-conflict-review) assumes a server-admitted scope and a trusted active set including profile exclusions. Its weak association supplies source text and time only for the original object. A copied scope produces an evidence concern. Supplied observations can add that concern but cannot supply effective terms. A correction may supersede only the adjacent same-scope budget reading within this utterance. Every surviving bound intersects the detached active set. Exclusions accumulate even when negated or disputed. An unrepresentable intersection keeps earlier limits, leaves a concern and requires clarification. Consumers must check concerns and uncovered wording before treating effective limits as complete. Object identity alone cannot prove freshness after a later event.

**B1 boundary.** Given the same input, cart and clock, only the established rules supply the command remainder and effective limits. [Observations](../server/genie/restrictions.ts) are collected before tightening and cloned so changing an evidence value cannot change an effective limit by alias. Review text is never parsed as a command. [B1 controls](local-verification.md#b1-source-observations) cover attempted edits, mutation of evidence and signed-in reads. This establishes separation for the tested paths. It cannot establish semantic correctness of the old grammar. For example, “not under ₹200” still contributes an upper bound there. Any future consumer must check source, scope and unresolved overlaps before using observations.

Represent allowed effects as subsets of {read, add, quantity, swap, remove, clear, revise, switch, preview, approve, place, cancel}. Let U be the verified event's scope, S the effects allowed in the current server state and D the trusted dispatcher's allowed effects. An executed effect lies in U ∩ S ∩ D. Model outputs can remove candidates or trigger a read. They cannot enlarge U, S or D. A read-only event has U contained in {read}. Intersection then excludes every mutating effect, including preview creation. A numbered choice consumes its own prompt and grants at most the displayed selection. It cannot satisfy a checkout prompt with a different identity. This proves isolation given A1, A3 and A4.

For each restriction c let A(c) be the set of allowed baskets. An ordinary turn computes A′ = A(profile) ∩ A(active) ∩ A(new). Therefore A′ ⊆ A(active) and A′ ⊆ A(profile). Allergy exclusion union implements the intersection by De Morgan's law. For two upper bounds take the smaller amount, using strict comparison at equal bounds if either is strict. A missing rule contributes the universal set. Nonrepresentable intersections require clarification before any lossy write. Explicit relaxation replaces only the named request rule and intersects the profile again. Clearing or finalizing a draft ends its scope. Search-only filters change no active rule.

Tightening below an existing total changes the limits and revision but leaves the items intact. The existing basket can be outside A′. The invariant is that **checkout requires membership**, not that every draft is eligible. Reduction and removal can repair an ineligible draft in stages. A separately authorized tightening followed by a rejected edit retains the tightening. A failed first add persists no draft and conversation limits must survive.

**Falsifiers** — A missing dairy rule, negated add, silent cap increase, unrelated choice accepting a preview, or checkout after an over-cap repair that remains ineligible. Test raw utterances and malicious typed proposals independently.

If the model alone flags an uncertain restriction, the trusted scope becomes read-only while the issue is unresolved. Neither a model proposal nor a stale choice can produce the trusted resolution event. Induction over turns therefore preserves the block until resolution or abandonment. This claim covers detected ambiguity. A restriction missed by both interpreters remains an empirical risk under A4.

### P2 · R3 — Quantity, units and evidence coverage

Let C be the subtotal retained by an edit, B the explicit cap, q a positive added quantity and p the candidate unit price, all money in paise. For an increment, C includes the existing line. For absolute replacement, C excludes the old line. For a restaurant switch C = 0. Define δ = 1 for strict and 0 for inclusive.

Let k be the requested number of options, capped at three. For each candidate compute the projected total with q portions and reject any limit violation before presenting at most k verified candidates. Any subset of those candidates still satisfies the same per-candidate predicate. Changing k cannot reduce q or make an unaffordable item eligible. With C = 0, q = 2 and p = ₹272, ₹544 fails a strict ₹300 cap even for k = 1. With q = 1 and k = 2, two separate ₹272 choices can each qualify. An ambiguous count binds neither field until the customer clarifies. This implication assumes the trusted parser recognizes the count and the reply retains the original restrictions.

```text
C + qp < B  iff  C + qp ≤ B − 1
C + qp ≤ B − δ  iff  p ≤ floor((B − δ − C)/q).
```

The first equivalence uses integer money. The second uses q > 0 and integral p. A negative numerator admits no nonnegative unit price. If no cap exists omit this filter. Intersect any user-specified unit ceiling with this threshold. Other constraints, combined quantities and cart eligibility still apply. On R079 with q = 2, C = 0, B = 30000 and δ = 1 the ceiling is 14999. ₹148 passes and ₹150 fails. An inclusive cap admits ₹150.

Within a fixed menu apply all necessary filters before truncating. For any nonempty eligible sequence L and k ≥ 1, the first min(k, |L|) entries contain a witness. But filtering after truncation need not preserve a witness. The [R079 calculation](genie-review-evidence.md#the-missing-fourth-dish) gives a counterexample. If a rule cannot be pushed down, obtain complete relevant menu coverage or qualify the result. For observed subset O ⊆ catalogue M, a witness in O is a witness in M. Absence in O implies absence in M only if all unobserved candidates are excluded too. An explicit coverage certificate needs every relevant restaurant, every relevant dish or an equivalent complete predicate, and a consistent snapshot. Without that, no global absence claim. This is an existence proof, not optimality.

### P3 · R4, R5 — Evidence, swaps and structured output

**C2 rule citations.** Let R be the fresh references issued after checking the original admission text, clock, offsets, normalized facts and merged limits. Investigation compares the current binding against the ledger snapshot before acting on a decision. Every proposed item must include each member of R with array length |R|. With unique issued references this excludes omissions, duplicates and foreign IDs. Empty search citations leave filters unchanged. A partial number can consume one correction only when its full source is unique and its operator and value agree. A corrected search must cite that same reference. Any extra or disputed restriction remains independently challengeable. [Tests](local-verification.md#c2-rule-references) exercise these checks. This assumes the server supplies the correct binding and does not establish live database freshness or completeness of language understanding.

**C1 adapter boundary.** A Lightning decision must satisfy the selected function's strict input schema and the reconstructed shared decision. The action comes solely from the selected name. This excludes catalogue-only search fields before generic validation. Generic decisions keep the broader contract and still pass the dispatcher's trusted policy checks. Rejection classification examines only recognized issue locations and keys and selects a constant diagnostic. No rejected path or value is interpolated. [C1 evidence](local-verification.md#c1-search-validation) covers local validation and scripted repair. It does not prove provider enforcement or live correction quality.

For a turn t, the trusted ledger E maps references to observed facts bound to owner, scope, version and source. Accept references only in its domain with matching bindings. For each supported factual reason r require a known predicate fᵣ on the referenced values and verify fᵣ(E[id]) = true. Render values from E. Thus changing any model-supplied price, quantity or ETA alone cannot change a rendered fact. Fabricated references fail membership. On a changed version invalidate the evidence. A delayed selection requires a new observation and agreement on reviewed terms. Freshness holds at observation time. Current safety at mutation and placement follows from Commerce checks, not from a past read.

**Dish and venue relevance.** Assume the trusted scope identifies the requested dish phrase, venue, cuisine and spice bound correctly. For each observed row define D as a contiguous whole-word dish match (or exact dish ID), R as venue equality, and H as open status plus the cuisine and spice checks. An omitted condition is true. An exact offer requires H ∧ D ∧ R and a valid projected basket. The MCP search predicate can match the restaurant alone. Such a hit cannot establish D. If D fails, a named alternative needs a shared food word, a valid basket and an alternative label. If only R fails, a matching dish at another open venue can be an alternative. Neither alternative authorizes a direct edit. A shared word proves no ingredient or allergen guarantee.

**NIM admission and the deadline.** Under A5, let sᵢ denote admission to the provider slot and fᵢ its release, using a monotonic clock in one process. The next job waits for release and rechecks the start gap, so sᵢ₊₁ ≥ max(fᵢ, sᵢ + 3 s). In a half-open 60-second interval at most 20 starts can be admitted, since 21 require a span of at least 60 seconds. A cooldown can only reduce admissions. Waiting consumes the original turn budget. A cancelled waiter cannot issue a later request after cancellation is observed. This bound concerns local admissions. It does not predict upstream arrival times, concurrent users of the key in other processes or available quota. [Adapter tests](../tests/nim.test.ts) simulate cooldown and abort boundaries.

**Read reservation.** With one action per attempt and at most one read per action, at the start of attempt three there have been at most two reads. A correction can lower this number. When the policy still needs target evidence, reserve the last eligible read for the original request within this attempt. Keep a model-selected full menu at the exact requested venue. Otherwise redirect to the original search. There are then at most three reads and one remaining attempt. That attempt can rank observed offers or finish without a recommendation. A read, repair or timeout cannot itself select a default candidate. A targeted lookup can still be truncated. Only a covering empty result supports a city-wide absence claim. The offline policy starts with the scoped lookup. These implications are conditional on recognized language and current source data.

**D1 coverage.** The [ledger](../server/genie/evidence.ts) checks the current binding against its original snapshot and uses the newest observation of the specified filter. An open full menu with matching restaurant identity is local evidence. For search, has_more must be explicitly false and the restaurant list empty. A nonempty list exposes at most three dishes per restaurant. A query containing additional assumptions or narrower predicates cannot certify the original request. The investigation stop check also rejects a surviving candidate or a later menu as proof of global absence. A failed menu read yields no completed menu observation. These are sufficient conditions for a scoped negative under the catalogue contract. They assume the service actually returns complete menus and the request was understood correctly. [D1 controls](local-verification.md#d1-search-coverage) include an interrupted read and an unaffordable sample followed by a valid full-menu offer.

For a milder named swap require same restaurant, distinct replacement, verified named class, eligibility and spice(new) < spice(old). Intersecting all five predicates prevents a lower spice score from overriding the name. D0606 at spice 0 fails the paneer condition, while D0602 at spice 1 satisfies the name and spice conditions relative to D0618 at 4. Other constraints may exclude D0602 too. Subjective preference quality has no deterministic proof.

**P3a · Atomic choice and switch.** Let D = (owner, draft, revision, lines, limits) be the current draft, S the separately staged offer and L the active restrictions. Creating S does not update D. Decline discards S. On acceptance require the same owner, prompt and version, an unexpired offer under P3b, stable terms and the basket comparison in P3c, and eligibility under L ∩ limits(S). Save only the complete new draft in one transaction. If an independently authorized tightening already committed, use that new draft as D. A different version invalidates S. An unsuccessful transaction leaves D unchanged. A successful switch has exactly one replacement restaurant and advances the revision once. Old previews cannot validate against the successor.

For any price change between read and commit, either the price writer precedes the locked recomputation or follows the cart write in the serialization order. In the first case 14800 ≠ 16000 paise makes the guard false. In the second case the promised price held at the guarded write. Preview and placement independently recheck current terms. This is a point-in-time guarantee. It requires transaction-level checks and conflicting locks on every referenced row, including the profile, draft, restaurant and affected dishes. Test each interleaving with independent connections. A separate read before an unguarded write cannot prove this property.

### P3b · Display acknowledgement and expiry

Let i be server issue time, a the first successful acknowledgement decision time and t the cart decision time. Use trusted time in integer milliseconds after acquiring required locks. Assume a consistent server clock, same owner, current prompt, unique offer ID and atomic first acknowledgement. Activation requires i ≤ a < i + 30000. It assigns E = a + 300000 once. An acknowledged offer permits selection only before E. The associated switch consumes a separate prompt but inherits E. A replay reads E or fails. No other transition can increase E for that offer ID. By induction over acknowledgements, switch creation, reloads and retries, E is invariant. No valid a implies no activation. Any successful guarded write has a ≤ t < E, so t−a < 300000 and t−i < 330000. A click at E−1 followed by a one millisecond lock wait fails at equality. A refreshed ID needs a fresh choice. A display signal neither proves human attention nor confirms checkout. The checkout clock begins at preview issuance.

### P3c · Resulting basket terms

Let L be the nonempty post-edit lines in one restaurant, pᵢ their preparation times, and v the same travel duration for each. Monotonicity of ceiling and existence of a maximum give maxᵢ ceil(pᵢ+v) = ceil(maxᵢ pᵢ+v). Removing a slow line may decrease the maximum. A pre-swap cart ETA alone cannot determine the new maximum. Require observed remaining lines, shared basis and coherent travel input, then compute again under the transaction locks. Let Q be the displayed basket duration and D the locked duration. Require D ≤ Q, same basis, equal canonical resulting line terms and unchanged reviewed identity, prices and total, as well as fresh eligibility. Exact line equality rules out offsetting price changes. With an unchanged 40-minute line and 20-minute addition, Q = 40. An increase of the new dish to 21 still yields 40. A resulting D of 41 fails and 39 passes the duration check. Equal or faster duration alone cannot satisfy an expired deadline or changed basis. A successor checkout preview remains independently guarded.

### P3d · Destination and selection predicates

For one owner let v₀, v₁ bracket the reads and v₂ be the revision at the locked write. Require v₀ = v₁ = v₂, retaining the original v₀ through any delayed choice. Assume authoritative ordered reads, every effective destination change increments the same durable counter atomically and the counter cannot wrap or reset. Then v₂−v₀ counts those changes. Equality rules out even A → B → A. A basis label or duration alone permits a different address with identical minutes. A later edit of the profile cannot retroactively change the write and must be considered at checkout.

Let F be the frozen finite list of trusted target and comparison predicates plus equalities for reviewed material facts, with the P3c duration exception. Reject missing operands. A successful selection requires every f in F to hold on locked rows. In R025 both dishes cost ₹272. The strict inequality 1 < 4 for D0602 versus D0618 becomes false for either 4 < 4 or 1 < 1. Paid amount alone cannot detect either substitution error. Under P3a locking, a conflicting change serializes before the check and is visible, or after the decision. The proof covers predicates actually captured and verified at that decision. It cannot establish the meaning of unrecognized language, later menu stability or global ranking.

**Compatibility.** Project the extended contract onto calls that omit both `expected_selection` and `operation_id`. Their input validation, cart policy, output shapes, tool names and required fields remain the original ones. If every new branch is conditional on field presence and old defaults stay identical, each old call has the same transition. Induction on call count preserves the ordinary fresh-token trace. Schema discovery and real clients still need execution tests. No optional change is evidence of judge compatibility.

**Finite switch check.** Start with a ₹400 draft at revision 7, strict active cap ₹250 or ₹500 and replacement-only strict cap ₹300. Cross displayed and locked unit prices independently in {₹148, ₹160}, quantity in {1, 2} and six independent booleans for version, owner, choice, switch acceptance, eligibility and unchanged ETA basis. Of 1,024 assignments, five changed the modeled draft to the second restaurant at revision 8. Zero changed drafts failed the scope, price or cap assertions, and every decline retained the original draft. This calculation covers a fixed subset of the full tuple. It does not exercise row locks.

Use pairwise distinct action tags and strict branch-specific fields. Any accepted proposal has exactly one branch. A missing swap target or evidence-free proposal cannot inhabit its branch. Parsing alone does not establish relevance. Model accuracy requires paired real-provider tests. A controlled experiment should hold the request fixed and change the evidence so the previously preferred dish becomes ineligible. Require an updated recommendation or honest abstention, an observed read and no stale selection.

### P4 · R6 — Bounded progress and uncertain execution

**C3 recovery.** A failed attempt can only add source-checked concern categories from complete JSON. It cannot dispatch a read or validate a candidate. Valid observations are checked before any proposed selection or reserved read. An unresolved concern ends the loop, invalidates the ledger’s candidate references and is returned independently of the stop reason. Any pending budget citation is restored as a concern on failure. Thus a later empty report cannot erase a recorded warning within this loop. A failed validation with no unresolved concern may consume the single shared correction, using a constant hint. A timeout or transport failure cannot take that edge. [Controls](local-verification.md#c3-failure-recovery) exercise both adapters. This property assumes observable evidence and does not imply recognition of an unstated or undecodable warning.

Let m and r be remaining model attempts and investigative reads, initially 4 and 3. Every model attempt decreases m and every requested read decreases r before I/O. No transition replenishes either within a turn. Thus V = m + r is a nonnegative integer decreasing on every investigation call. A malformed reply consumes fuel too. One repair uses the same budget. A fourth model call cannot initiate another read. No cycles of local-only transitions are allowed. With A5 the loop ends by finalization, abstention or exhaustion after at most seven investigation calls, including at most three MCP reads. The 30 s deadline also applies across retries. It is a time bound on investigation, not on the entire order lifecycle.

At most 3 investigative and 7 trusted calls give ≤10 MCP attempts per turn. A conservative write path needs initial view, set limits, guarded mutation, preview, one reconciliation and final view, six calls. A separate approval transaction is outside MCP. Confirmation is a separate user turn. Enforce the cap even for new branches and reserve capacity before writing. With four responses capped at 1,024 output tokens, generated output is ≤4,096 tokens if the endpoint honors that setting. Four 32 KiB serialized inputs total ≤128 KiB. Bytes are not billed tokens. Enforce the ₹0 access decision independently. A count bound cannot prove low latency or acceptable cost.

Under A1–A3 a lost response permits an unknown state. A new order claim requires the committed response or a same-owner lookup for the exact winning preview. Absence at a single read cannot prove rollback. Do not automatically repeat an unresolved mutation. Test a crash after dispatch but before receipt and a different draft created before recovery.

**Task 6 placement recovery.** Lock the owner, active draft and original preview in placement order. Read the exact winner after the locks. With no winner, a closed or changed draft identity, advanced revision or expired preview permanently defeats the original guard by uniqueness, monotone revision and clock assumptions. A transient catalogue failure cannot establish that fact. Until a terminal observation, retain the confirmation and withhold new writes. A terminal observation grants no new action. A new user event is required. This argument leaves the public placement protocol unchanged.

**Recovery-only events.** Let C be the owner's durable set of claimed IDs. Insert the event into C before selecting any response path, including a blocked command or a status-only recovery. A unique key admits at most one first delivery. Status-only events are recorded directly as terminal and cannot register an effect. Cleanup never removes their keys. Thus retrying a blocked event after expiry or restart cannot authorize a write. Claiming only after reconciliation would permit an old “make it two” to execute once the preview closed. The [restart test](../tests/turns.test.ts) checks both IDs. Existing conversations retain known IDs across migration. The updated client header separates old requests but cannot reconstruct unknown pre-upgrade IDs.

### P4a · Atomic edit receipts and recovery

Assume immutable command binding, unique (owner, operation) and (owner, event) keys, retained replay markers, the same lock order in writers and recovery, and an atomic transaction covering the edit, operation terminal state and receipt. Start Pending. Only Pending can transition to Committed or Fenced. Neither terminal state returns to Pending. A successful no-op records a result without incrementing revision. Transaction abort rolls back all three changes. Thus at most one successful execution exists per key. At commit the receipt is evidence of the historical effect. It does not assert current cart contents. Another authorized operation may change quantity from 2 to 3, or close the draft. Recovery can truthfully show “earlier change to 2 succeeded” and a separate current observation of 3 or no active cart.

Let r be the locked decision time. Only the same owner may use detailed proof at r ≤ now < r + 86400000. At expiry remove result details without removing replay markers. Missing details neither prove failure nor authorize resubmission. Recovery locks the same key. If the write committed first, observe its terminal state. If the fence wins first, a later write sees Fenced and cannot execute. If no fence or committed resolution is observable, no new mutation is authorized. After fencing an uncertain result, a fresh reviewed user action needs a different key. A foreign caller cannot recover or fence the operation. Test all orderings, receipt cleanup and restart through real independent connections. None of these transitions can place an order.

**Retention boundary.** Assume the database clock is authoritative and nondecreasing. For a decision at r set e = r + 86,400,000 ms. A successful proof lookup requires a committed row, owner equality, a result and r ≤ now < e. A keyed guarded replay also requires now < e. At equality neither path exposes the expired command or proof. A registered add stores only a pointer in the public retry table. Removing that pointer cannot reactivate the retained operation key. For a public guarded add without an operation ID the original public retry window still applies. Its key can be reused after expiry. There is no permanent exactly-once guarantee for that public key.

Cleanup selects expired operation payloads and expired retry rows carrying either the new guard or a matching registered pointer. A legacy command has neither field under the old strict schema. It cannot satisfy the deletion predicate. Clearing payloads leaves terminal keys terminal and fences abandoned pending operations. Repeating cleanup therefore grants no new Genie write. This is a logical database retention claim. Physical removal from active rows depends on successful startup or periodic cleanup. It gives no deadline for backup or WAL retention.

### P5 · E1, E2 — Independent scoring

Let X be raw fixtures, signed test inputs, timestamp and configuration. Let T be a recorded event trace and O independently read persisted state. Define a reference eligible set W(X) by enumerating source dishes under the manually checked case predicates, independent prices, quantities, profile, diet, city, budget and delivery calculation. A placed success requires the selection in W, the stable preview and order agreement in P5a, valid target quantity, correct aggregate total, consent sequence and zero hard violations. Every offered alternative must satisfy its separate allowed-alternative predicate and hard rules. A substitution cannot count as the original fulfilment. An unavailable success requires W empty, correct search/coverage evidence, an appropriate response and no unauthorized write. Missing evidence is unknown. A clarification requires a single question that targets a missing field, no unauthorized write and a content judgement. A question mark count is insufficient.

For nonempty same-restaurant baskets with prep times tᵢ, ETA = ceil(max tᵢ + 3 × distanceKm) at the documented default. The independent spherical cosine identity gives the same exact central angle as haversine for valid coordinates on the same sphere. Floating arithmetic can disagree at integer boundaries. Use known-distance controls and high-precision adjudication or flag uncertainty before grading a boundary discrepancy. Record actual destination basis, time of the decision and the configured coefficient. For absolute deadlines compare estimated arrival with the originally resolved deadline, preserving strictness.

Given correct X, complete T and O, and correct reference predicates, a success implies every conjunct by conjunction elimination. This is a specification property. Test the checker itself by changing exactly one field in a passing trace, including fabricated minutes in E1, wrong restaurant, quantity, destination, false absence, early write and irrelevant question. A nonredundant changed fact that violates a conjunct must remove success. Audit original JSON and raw outcomes independently to detect errors shared by both interpretations.

### P5a · Evidence and blind adjudication

Let B be the conjunction of the independently checked facts including consent and, when applicable, the supplemental predicates. For the preview and placement let the reconstructed stable tuples be S₁, S₂ and the independently validated durations d₁, d₂. Require S₁ = S₂ and d₂ ≤ d₁. Thus a real 40 → 39 change is permitted, 40 → 41 fails and a reported 39 with actual 40 fails reconstruction even though 39 ≤ 40.

With a required clarification, success implies B and a resolved content score of 2. Otherwise the clarification factor is vacuous. A failed B remains false for every rating. Missing required evidence blocks the comparison even when another factor fails. Let a and b be supported blind scores aligned to the same answer after reversing positions. The automated residual verdict is defined only with successful calibration and a = b. Swapping the two passes preserves this relation. Always preferring the first position gives different scores after alignment and forces review. A systematically mistaken grader can agree with itself. The proof establishes consistency under reversal, not semantic accuracy. A documented blind adjudication can resolve an unknown content rating, never an objective failure.

**Public evidence replay.** Assume faithful observation at each boundary, equality-preserving per-case aliases and a shared clock offset for each case. For nonempty IDs x and y in a case, the first encounter allocates a distinct alias, so alias(x) = alias(y) iff x = y. Subtracting the same time origin preserves every difference and ordering. No identity comparison across cases follows.

For a public row i let Bᵢ mean all required objective checks pass on the captured source witnesses, consent and persisted state. Let Cᵢ mean the claimed result or an eligible resolved language judgement. The comparison requires Bᵢ ∧ Cᵢ for a pass. Removing a required observation makes Bᵢ unestablished. A contradictory observation defeats it. Changing only the success label cannot restore either. Each supplement also requires verified fulfilment on each side. Consequently a pair with only cart reads cannot satisfy the mechanism gate, even with four favourable supplemental labels. This argument assumes the collector observed the actual calls. A synthetic transcript cannot establish live participation. See [local controls](local-verification.md#task-8-in-progress).

### P6 · E3, E4 — Paired measurement

Pair by original case ID under fixed inputs and scripted consent rules. With N = 40, each attempted policy result is a pass or non-pass for the primary metric. Keep errors and unknowns as separately labeled non-passes. Let w, l, b, f count model-only passes, baseline-only passes, both passes and neither. These four sets partition the IDs, so w+l+b+f=N and the difference in handling rates is (w−l)/N. Missing or duplicate IDs invalidate the comparison. Fulfilment requires a qualifying placed success, so 0 ≤ fulfilments ≤ successes ≤ N. A safety violation cannot coexist with success. Average calls and elapsed time include failures. For missing provider usage or cost, report known coverage and unknown totals. Separate a text-balanced average over the 13 groups from the primary case-weighted rate. The two supplemental fixtures cannot change N.

A model-labelled outcome needs observed provider participation on each applicable decision turn. Simulated streams, offline runs and fresh live calls form separate evidence classes. A paired advantage on these cases cannot prove generalization. Review blinded subjective disagreements, hold out genuinely unseen prompts and retain all failed attempts.

### P6a · Internal comparison gate

Freeze suite membership, labels, first-choice denominator K > 0 and scripts before observing either run. Define H and J as model minus baseline counts of correct handling and valid first choices on the same original 40 and K eligible IDs respectively. With common positive denominators, non-regression is exactly H ≥ 0 and J ≥ 0. For the separate 24 unfamiliar IDs let Δ = wins − losses. By the same partition argument, a net additional correct case is exactly Δ ≥ 1, or a rate difference of at least 1/24. Both-failed and both-passed pairs cannot change Δ. A tie fails the improvement test. No sampling or independence assumption is needed for these finite identities.

The gate is the conjunction of complete matched evidence, zero safety and consent violations in both policies, passing mandatory supplemental mechanisms, H ≥ 0, J ≥ 0 and Δ ≥ 1. A missing or duplicate ID, unverifiable provider path, unknown required cost or unresolved required content rating cannot yield a pass. Subjective dimensions declared outside the objective score are reported separately. If K = 0 the comparison is undefined and cannot pass. One favourable pair supports a claim about this frozen sample only. The engineering test gate and the public evaluation are separate.

## P7 · Integration by induction

Start with authenticated state and no authority derived from the model. Assume P1–P6, the [checkout proof](workflow-proofs.md#preview-approval-and-placement), and the following boundary checks. Prove preservation by splitting one event into the possible transitions.

| Transition | Required input → guaranteed output | Failure or interference |
| --- | --- | --- |
| Browser → chat | Owner session, current typed reply and P3b for offer actions → one event scope and exact pending target | Wrong owner, stale choice, ambiguous line or replay grants no effect. |
| Chat → investigation → evidence | P1 scope and P4 fuel → authenticated reads, P3 bound observations | Malformed proposals, injected text and missing coverage cannot grant write permission. |
| Evidence → selection → MCP edit | P2 whole-basket projection plus P3–P3d witnessed selection and P1 permission → guarded request for the observed version and P4a receipt on success | Recheck destination revision, selection predicates, authoritative profile, price and constraints. Stale revision aborts. Separately accepted limit changes survive. |
| MCP edit → preview | Current eligible draft → owner, immutable quote, destination, revision, expiry and high-value predicate | Unavailable or ineligible baskets cannot enter confirmation. A new edit invalidates the old preview. |
| Preview → approval → placement | Same owner and exact preview, valid after locks, eligible at decision time, matching stable terms, no slower ETA and sufficient approvals → at most one new order per draft | Two replies to the same prompt cannot supply two distinct stages. A changed destination, worse ETA or expiry at equality rejects. A unique draft key excludes two winners. |
| Placement → recovery → UI | Committed response or same-owner winning confirmation → display that order only | An uncertain response stays unresolved. A delayed cart refresh cannot replace newer state. |
| Events → reference checker | Independently collected evidence → scoped verdict under P5, P5a, P6 and P6a | Missing evidence cannot turn into a passing claim or a zero-cost model result. |

The empty trace satisfies the properties. Reads, formatting and rejection preserve the protected state. Authorized edits preserve P1 or block checkout. Preview creates no order. Only validated placement can increase order count. Atomicity and uniqueness exclude a second insertion. A replay either refers to the existing order or fails. Thus induction preserves scope and checkout safety for any finite sequence of modeled transitions. An external client can change the cart between Genie actions, so non-mutation means no write **by the read-only turn**. Direct MCP does not attest to external chat replies. Its normal bearer path retains the valid-preview rule, and above ₹2,000 it still requires independent signed approval. At exactly ₹2,000 no extra approval is required, at ₹2,000.01 it is. A fresh bearer-only high-value success remains open.

### P7 browser checks

Assume an honest client and the server predicates above. Let g be the current refresh counter. Each read takes a new ticket i. Its result may update the panel only if i = g. Sending a turn and ending a polling interval both advance g, so an earlier response cannot replace a later observation. An interrupted stream without its terminal event cannot supply an actionable prompt. Receipt snapshots never write to the live panel. A separate current-cart read supplies that state.

For a choice, the enabled action requires the latest prompt, successful acknowledgement for that prompt and positive time remaining. For checkout it requires an owner review, a matching eligible draft, unchanged lines and total, the same ETA basis, a duration no greater than reviewed and an unexpired preview. A review request issues a preview without reaching placement. A client clock error or an edit after polling can leave a stale control visible. The server still checks the binding and time at the locked decision. Thus client checks can withhold an action but cannot grant an otherwise invalid write. [Chrome observations](local-verification.md#task-7-checkpoint) exercise selected cases only.

## Executable finite abstraction

Run the following block on standard input to Node. One case models one new draft and its approval lifecycle. Fuel 3 abstracts a read, proposal and spare attempt. The four initial cases cross permission and high value. Invalid events stutter. The second valid reply represents successful independent approval, conflict includes stale evidence, and lost represents an already committed order with a missing response. No database, language interpretation, hash uniqueness, concurrent scheduler, wall clock or network is simulated.

```js
const acts = "read badRead badPlan propose stop browse write preview yes1 yes2 replay conflict expire commit lost recover".split(" ")
const key = JSON.stringify
let states=0, edges=0, commits=0, recoveries=0
for (const allowed of [false,true]) for (const high of [false,true]) {
  const init={fuel:3, evidence:0, proposal:0, cart:0, phase:"open", replies:0, orders:0}
  const seen=new Map([[key(init),init]])
  let reached=false
  for (const s of seen.values()) {
    states++
    for (const a of acts) {
      edges++
      const t={...s}, open=s.phase==="open"
      if (open && ["read","badRead","badPlan","propose"].includes(a) && s.fuel) {
        t.fuel--
        t.proposal=Number(a==="propose" && s.evidence===1)
        if (a==="read") t.evidence=1
        if (a==="badRead") t.evidence=0
      }
      if (open && ["browse","stop"].includes(a)) t.phase="closed"
      if (open && a==="write" && allowed && s.proposal) {
        t.cart=1
        t.phase="draft"
      }
      if (a==="preview" && s.phase==="draft") t.phase="first"
      if (a==="yes1" && s.phase==="first") {
        t.replies++
        t.phase=high?"extra":"ready"
      }
      if (a==="yes2" && s.phase==="extra") {
        t.replies++
        t.phase="ready"
      }
      if (["conflict","expire"].includes(a) && !s.orders) t.phase="closed"
      if (["commit","lost"].includes(a) && s.phase==="ready") {
        t.orders++
        commits++
        t.phase=a==="lost"?"unknown":"placed"
      }
      if (a==="recover" && s.phase==="unknown") {
        t.phase="placed"
        recoveries++
      }
      if (t.phase==="placed") reached=true
      if (t.fuel<0 || t.fuel>s.fuel || (!allowed && (t.cart || t.orders)) ||
          (t.cart>s.cart && (!s.evidence || !s.proposal)) ||
          (a==="replay" && key(t)!==key(s)) || t.orders>1 ||
          (t.orders && (!t.cart || t.replies!==(high?2:1))) ||
          (s.phase==="closed" && t.orders!==s.orders) ||
          (t.phase==="placed" && !t.orders)) throw Error(key({s,a,t}))
      if (!seen.has(key(t))) seen.set(key(t),t)
    }
  }
  if (reached!==allowed) throw Error("reachability")
}
console.log({states,edges,commits,recoveries})
```

Observed in Node on 21 December 2026 — 104 reachable state instances across four cases, 1,664 event edges, eight commit edges and four recovery edges. The counters count edges across different states. They do not count multiple orders for one draft. Both permitted cases can reach placement, neither read-only case can. The independent [seed sweep](genie-review-evidence.md#the-missing-fourth-dish) tested the arithmetic separately.

**Negative controls.** Running four separate in-memory changes to the model triggered its assertions in all four cases. The changes bypassed write permission, skipped the extra approval, allowed a write without a proposal, or incremented the order count during recovery. This tests the sensitivity of these assertions. It cannot validate the actual dispatcher.

**Boundary checks.** Compared the P2 threshold with direct whole-basket arithmetic for 68,518 tuples. Use B in {0, 1, 100, 27200, 29999, 30000, 200000, 200001, 10000000000}, C in the sequence (0, 1, 14800, 27200, B, B+1), q from 1 to 100, and both operators. For each threshold u test the distinct prices in {0, 1, 14800, 15000, 18600, max(0,u−1), max(0,u), max(0,u+1)}. Zero mismatches. Separately crossed eight boolean prerequisites (ownership, draft identity, revision, eligibility, preview identity, valid time, stable quote and destination) with totals 199999, 200000, 200001 paise and both approval states. Of 1,536 predicate assignments exactly five permitted insertion, including one above the threshold with approval. This is a truth table for the placement guard, not a race test.

**Restriction and scoring checks.** For three symbolic allergens enumerate every subset for each of profile, active exclusions, new exclusions and dish tags. Checking each exclusion set separately agreed with checking their union in all 8⁴ = 4,096 assignments. For bounds 0 through 3, both operators on each bound and test totals 0 through 4, the P1 merge matched the conjunction in all 320 assignments. For P6, enumerate w from 0 to 40, l from 0 to 40−w and b from 0 to 40−w−l, then set f = 40−w−l−b. All 12,341 partitions satisfied the count identity and rate difference to tolerance 10⁻¹². These calculations check the formulas. They do not evaluate the parser or produce any model scores.

## Revision boundary model

Run this second block independently on Node stdin. It models relative milliseconds, one retained and one new dish, one operation with replay and cleanup, and precomputed gate inputs. The clock abstraction assumes a first acknowledgement already serialized. The receipt example deliberately ignores cart version rejection to stress the independent fence. A missing fence permits a late original delivery but never a fresh authorized edit during uncertainty. Browser rendering, transport and SQL locking remain implementation checks.

```js
const check = (x) => { if (!x) throw Error("counterexample") }
let clocks=0, selections=0, histories=0, verdicts=0
for (const ack of [null,0,29999,30000,30001])
for (const child of [false,true])
for (const duplicate of [false,true])
for (const delay of [299999,300000,300001])
for (const wait of [0,1]) {
  const offer={end:null}
  function acknowledge(time) {
    if(offer.end===null && time>=0 && time<30000) offer.end=time+300000
  }
  if(ack!==null) acknowledge(ack)
  if(duplicate && ack!==null) acknowledge(ack+1)
  const chosen=child ? {end:offer.end} : offer
  const permitted=chosen.end!==null && ack+delay+wait<chosen.end
  const expected=ack===0?300000:ack===29999?329999:null
  check(permitted===(expected!==null && delay===299999 && wait===0))
  check(chosen.end===expected)
  clocks++
}
for (const kept of [0,20,40])
for (const shown of [20,40])
for (const actual of [19,20,21,39,40,41])
for (const price of [147,148,160])
for (const sameBasis of [false,true])
for (const unchangedLines of [false,true])
for (const eligible of [false,true]) {
  const quoted=Math.max(kept,shown)
  const write=price===148 && sameBasis && unchangedLines && eligible &&
              Math.max(kept,actual)<=quoted
  check(write===(price===148 && sameBasis && unchangedLines && eligible &&
                 actual<=quoted))
  selections++
}
for (const committed of [false,true])
for (const external of ["unchanged","edited","closed"])
for (const age of [86399999,86400000,86400001])
for (const owner of [false,true])
for (const fence of [false,true]) {
  const s={op:"pending",cart:1,writes:0,proof:null}
  function deliver() {
    if(s.op!=="pending") return
    s.cart=2
    s.writes++
    s.op="done"
    s.proof=s.cart
  }
  if(committed) deliver()
  if(external!=="unchanged") s.cart=external==="closed"?null:3
  if(age>=86400000) s.proof=null
  if(owner && fence && s.op==="pending") s.op="fenced"
  const reported=owner?s.proof:null
  const ready=owner && (reported!==null || fence)
  const current=s.cart
  deliver()
  deliver()
  check(reported===(committed && owner && age===86399999?2:null))
  check(s.writes<=1 && (!ready || s.cart===current))
  histories++
}
for (const base of [0,1,23,24])
for (let model=0;model<=24;model++)
for (let mask=0;mask<32;mask++) {
  const [complete,safe,supplements,handling,first]=[1,2,4,8,16].map(b=>!!(mask&b))
  const green=complete && safe && supplements && handling && first && model-base>=1
  check(green===(mask===31 && model>base))
  verdicts++
}
console.log({clocks,selections,histories,verdicts})
```

Observed on Node on 21 December 2026 — 120 timer combinations, 864 basket comparisons, 72 receipt histories and 3,200 comparison decisions. All assertions held in these bounded examples. See the [verification matrix](correctness-plan.md#verification-matrix) for the corresponding implementation obligations.

The first timer assertion reused its activation condition and missed a planted inclusive 30-second boundary. The revised assertion uses explicit expected deadlines for each input. Separate in-memory changes allowing a late acknowledgement, resetting an acknowledgement, extending a child deadline, accepting an expired write, rejecting faster baskets, retaining evidence at exactly 24 hours or accepting an unseen tie each triggered a failure. These controls exercise the model assertions only.

## Destination and grading checks

Run this third block independently on Node stdin. It isolates P3d and P5a. Each loop holds other prerequisites true. The spice examples use the R025 seed values and synthetic edits.

```js
const bit = [false,true], scores = [0,1,2,null]
let choices=0, quotes=0, ratings=0, accepted=[0,0,0]
function check(ok) { if (!ok) throw Error("counterexample") }
// Number of committed destination changes during reads and before the write.
// Two changes include the case A to B and back to A.
for(const during of [0,1,2]) for(const after of [0,1,2])
for(const newer of [1,4,null]) for(const old of [1,4,null])
for(const named of bit) {
  const v0=7, v1=v0+during, v2=v1+after
  const ok=v0===v1 && v1===v2 && named &&
    newer!==null && old!==null && newer<old
  check(ok === (during+after===0 && named && newer===1 && old===4))
  choices++
  accepted[0]+=Number(ok)
}
for(const stable of bit) for(const actual of [39,40,41])
for(const reported of [39,40,41]) {
  const ok=stable && actual===reported && reported<=40
  check(ok === (stable && ((actual===39 && reported===39) ||
    (actual===40 && reported===40))))
  quotes++
  accepted[1]+=Number(ok)
}
// Required residual clarification with no participant adjudication.
for(const facts of bit) for(const calibrated of bit) for(const supported of bit)
for(const a of scores) for(const b of scores) {
  const pass=(x,y)=>facts && calibrated && supported && x===y && x===2
  check(pass(a,b)===pass(b,a))
  check(pass(a,b)===(facts && calibrated && supported && a===2 && b===2))
  ratings++
  accepted[2]+=Number(pass(a,b))
}
console.log({choices,quotes,ratings,accepted})
```

Observed on Node on 22 December 2026 — 162 destination and swap cases, 18 placement comparisons and 128 rating decisions. The respective passing counts were 1, 2 and 1. These are truth tables over small domains. They do not measure race handling or grader accuracy.

## Verification status

[A2](local-verification.md#a2-lightning-boundary-characterization) adds bounded observations for P1–P4. An accepted search action need not imply an MCP read. A strict limit can survive an omitted observation without demonstrating that the model recognized it. The synthetic pre-header deadline tests make no claim about upstream availability.

The [A1 local baseline](local-verification.md#a1-local-baseline) characterizes the existing prototype only. It adds no proof for the approved restriction or consent changes.

| Layer | Status | Remaining evidence |
| --- | --- | --- |
| P1–P7 formal reasoning | Conditional design arguments | Check A1–A5 and each boundary in the actual implementation. |
| Finite abstraction and menu sweep | Executed within the stated bounds | Expand to races, failed approval writes and injected provider responses at runtime. |
| Baseline at `d54f162` | Counterexamples recorded | See the [disposition of each finding](genie-review-evidence.md#status-during-task-8). |
| P1–P4a · Tasks 2–6 | Local tests cover permission, basket terms, acknowledged display, guarded edits, receipts and bounded investigation through chat | Chrome exercised late activation, interruption and 390 px width. Check deployed timing separately. |
| P5–P6a · Tasks 1 and 8 | Public replay, 42 proof removals, 16 targeted mutations, 12,341 partitions and 3,200 gate inputs checked. Private scenarios sealed. | Complete collection, blind calibration, provider participation and paired results remain open. |
| P7 · Integration | Signed-in HTTP, restarted handlers, full offline Chrome and two-client SDK smoke | Real provider participation and live deployment remain open. The [matrix](correctness-plan.md#verification-matrix) tracks external gaps. |
| Deployment and external evaluator | Open | Verify ₹0 access, real-client journey after idle and high-value evaluator compatibility independently. |

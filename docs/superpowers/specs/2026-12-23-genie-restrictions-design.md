# Genie restriction review, discovery and consent

**Status** · Approved design and four defaults, 23 December 2026. The [decision record](../../../Notebook.md#c2-and-b-discussion-checkpoint) governs product behavior. The user authorized the local B4 checkpoint and implementation through C1. Discuss findings before C2. Live evaluation and release remain outside this checkpoint. Follow the [execution checklist](../plans/2026-12-23-genie-restrictions.md). Preserve the [original design](2026-12-21-genie-investigation-design.md), its proofs and the frozen evaluation protocol.

## Purpose and alternatives

Give a customer useful choices even when language is unfamiliar. Let the model notice missing conditions, choose consequential reads and rank verified results. Keep money, safety, permissions and writes independently enforceable. The [observed counterexamples](../../genie-review-evidence.md#c2-and-b-design-review) include both model transcription errors and deterministic misinterpretations.

Parser-led C1 misses language outside its patterns. Model-led C3 makes permission too sensitive to provider errors. Approved C2 reviews privacy-safe user text alongside parsed hints in the existing bounded decision loop. Test anchoring with deliberately incorrect hints. Avoid mandatory extra inference. For uncertain financial wording B allows labelled discovery before confirmation. Asking on every uncertainty creates friction. Trusting an inferred limit for edits risks an unintended change. Context-aware ETA Option C preserves strict boundaries and allows trade-offs for soft goals. Combined Option B groups explicitly disclosed financial and timing changes with one exact add, reducing repeated questions and preventing partial edits.

## Authority and interpretation

| Source | Permitted use | Boundary |
| --- | --- | --- |
| Authenticated profile, active cart, destination, clock and observed menu | Establish facts and current policy | Server resolves fresh owner-scoped state. Data in descriptions cannot grant permissions. |
| Current utterance and parser spans | Propose request meaning, quantity, scope and command | Retain original offsets and each normalized value before merging. Preserve unparsed qualifiers. A recognized phrase can be incomplete or incorrect. |
| Model decisions | Flag missed concerns and corrections, choose search/menu/clarification/stop and rank up to three candidates | Model sees redacted wording and scoped references. It cannot change the command, certify safety, invent an ID or approve an edit. |
| Confirmed reply | Authorize precisely the displayed effect | Require the current authenticated prompt and fresh terms. An operation receipt establishes an effect only. |

Each observation carries source turn, phrase, field, normalized value if known, target scope and relationship (additional, preference, correction, conflict or unresolved). Resolve known references against the current server context including owner, originating event, cart and destination revision. Never accept a prior bare r1 in a new context. Model observations about missed wording need actual current user text and a checkable relationship. Reject fabricated sources. Preserve a supported concern across retries, reassess affected candidates, and ask one focused question when it cannot be resolved. Invalid output does not establish a new verified fact. Empty observations cannot suppress recognized restrictions or prove full understanding.

Resolve scope and corrections before applying ordinary tightening. A verified simultaneous cap and preference remain distinct. A clear correction can replace an unconfirmed interpretation. Relaxing an established constraint requires explicit revision. For ambiguous simultaneous duration and fixed deadlines, preserve both concerns and ask which applies before an affected action. Never discard one or promise scheduled delivery. Resolve timing false positives only with independent evidence that the complete expression concerns time. Never erase a genuine or previous safety restriction on a model assertion. Preserve unrelated exclusions through every correction. Allow a bounded review of ambiguous language without permitting unsafe reads or edits. Under unresolved allergy allow only existing factual assistance, clarification, tracking, explicit cancellation or abandonment. No recommendation claiming safety, selection or checkout.

## Lifecycle and decision examples

| Event | Expected state and observable effect |
| --- | --- |
| “Teen sau se zyada nahi” with uncertain parsing | Show assumed ₹300 inclusive basket cap on read-only results, subject to any tighter rule. Do not save limits, invalidate previews or claim global absence. If the inference lacks support, ask. |
| “Aur options?”, “make it two”, unrelated dinner | Carry visible assumptions for related exploration. Recompute quantities and retained lines. Drop unrelated provisional preferences, preserve active limits and unresolved safety. Ask if scope materially changes the action. |
| Budget-only yes, decline, expiry or explicit abandonment | An interpretation-only answer establishes meaning for the request. A standalone requested policy revision is a distinct effect. Decline or expiry cancels action authority. Abandonment drops request context under existing rules. Neither removes stored policy. |
| “Under 300” versus “up to 300” | ₹120 retained + 2 × ₹90 fails strict and passes inclusive. Compute in paise. Check all retained lines and same-restaurant replacements. Under-cap repairs may proceed under existing rules even when another reduction will be required. |
| “Around ₹200”, “₹200 preferred, maximum ₹250” | Rank price, speed, spice and relevant evidence. No automatic premium. Enforce any hard bound. If a minimum, serving guarantee or split budget cannot be enforced, clarify the supported scope. |
| “Under 15 minutes”, “within 15”, “around 15” | 14 satisfies both maxima, 15 satisfies only inclusive. Nearby 20-minute results may be justified under a soft goal. A strict miss needs permission to broaden comparison. No default grace. |
| “Within 15 minutes from now” at 19:00 | Preserve 19:15 through all turns. A 12-minute ETA at 19:04 fails. Recheck basket estimates, destination basis and time under lock. Label city estimates approximate. |
| User authorizes broader comparison | Broaden only the specified dimension within the authorized scope. Continue enforcing all others. Return factual differences separately from actionable offers. No ordinary selection handle, mutation or automatic upgrade. |
| New evidence, expired or altered terms, restart | Discard stale action authority. Restore only valid owner-bound context. Fresh choice after changed price, cart, address, slower ETA or changed predicates. Faster is allowed only if still eligible. If safety context cannot be established, block affected actions. |

For comparisons, use existing read-only tools with explicitly scoped exploratory filters. Do not weaken Commerce blockers or expose ineligible candidates as ordinary offers. If available observations cannot establish all remaining facts, report limited coverage. A new request to add a comparison item requires a fresh server quote and a new authorization. Do not use a comparison to displace a qualifying primary result. Give priority to facts the menu can answer before asking the customer. Measure usefulness separately from compliance.

## Consent and atomicity

Proposed prompt for a user-requested add with both revisions, assuming the old cart total is ₹40 and the address is unchanged.

> Add one Paneer Wrap at ₹180? Your basket would total ₹220. Change the basket maximum from ₹200 to ₹220 and the delivery limit from under 15 minutes to within 20 minutes. Estimated basket delivery is 19 minutes.

One affirmative reply may authorize all displayed changes. Include old and new operators, scope, exact dish and restaurant, quantity, price, resulting total, ETA and basis. Use a fresh prompt identifier and existing display acknowledgement rules. Bare yes without a matching prompt, a numbered comparison, a decline or a stale replay grants nothing. Only explicitly requested budget and delivery fields may change. A missing field preserves the previous rule. Do not combine allergy, diet, switch, checkout or additional approval with this reply. For a cross-restaurant revision collect a separate switch confirmation on the same immutable proposed terms before one atomic replacement. A refusal, change or expiry cancels the whole proposal. Never commit the relaxation first.

Use a trusted server-side binding on the existing registered operation. Ordinary pending constraints still tighten. Verify authorization at registration, then recheck the matching operation, owner, offer lifetime, old policy, revisions and projected terms inside the locked Commerce write. Apply the named revisions and exact item together, validate the resulting basket, record the receipt and invalidate the old preview in that transaction. Any failure leaves no partial effect. On uncertain delivery reconcile the recorded result before attempting another change. Standalone explicit tightening remains separate and can block checkout while preserving existing items. Public MCP clients cannot mint a Genie revision by sending proposed limits.

## Approved defaults from independent design review

1. A direct edit must account for every material qualifier. If a residual amount, exclusion, negation, condition, deadline or unexplained phrase remains, review it before delegation. If the model omits it, times out or cannot resolve it, stop the edit and ask one focused question. Preserve the cart. Keep safe factual help available.
2. A provisional financial cap needs a current user span with a checkable amount (including supported number words), currency context, supported direction and scope. The provisional part may be the user's intended emphasis or whether the phrase applies to this basket. Show the assumed interpretation only where it supports a useful safe search. If number, polarity or subject conflicts, ask first or show only clearly labelled facts independent of that assumption. Never invent a threshold for “affordable”.
3. “Add that one” selects a target only. When the only missing change is an inclusive basket maximum, propose the exact verified basket total in a fresh question. Never silently round up. For an unspecified time change ask for the new deadline or duration, keeping its original kind. If both change, collect missing bounds first and disclose all final terms together. No consent inferred from a comparison.
4. Broader comparison permission covers one response for the named dimensions and subject. A follow-up needs fresh permission to widen again unless the user explicitly defined a continuing scope. Do not restore a broader grant across restart, cart, destination or request changes. Store no durable relaxation from comparison.

## Verification and remaining risk

Preserve the [locked boundaries](../../../Notebook.md#approved-revision-boundaries), [existing proofs](../../genie-investigation-proofs.md) and [F1–F20](../../../Notebook.md#feedback-review-checklist). Each deterministic transition needs an invariant, counterexample, check of the next consumer and interruption case. No finite suite proves arbitrary language coverage. Model and parser can both miss a condition. Measure misses, inventions and unnecessary clarification against independent inputs and changed evidence. Separate simulated, real-provider, authenticated, persisted and live results. Batch isolation remains a separate workstream. The private 24 stay sealed.

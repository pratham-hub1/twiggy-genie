# Edge cases and verification scenarios

The [Notebook](../Notebook.md) is the decision record and index. The official brief discloses allergen, diet, budget, and catalogue-injection traps, plus 15 hidden ordering tasks. The scenarios here come from the brief, observed dataset cases, and anticipated failure paths. The hidden cases themselves are unavailable. See the [local verification record](local-verification.md) for executed checks.

## Regression coverage during Task 8

See [local results](local-verification.md#revised-checkpoint-history) and [remaining checks](correctness-plan.md#verification-matrix). The later tables describe expected behavior. A scenario is not evidence of a completed run.

| Scenario | Checked locally | Integration boundary |
| --- | --- | --- |
| “Something nice” versus “make it two” | Ask for food preference in the first case and the missing line in the second. Neither creates a draft. | [Both policy configurations](../tests/genie.test.ts) use signed-in chat. |
| Missing proof with favourable labels | [Replay](../scripts/replay.ts) checks each public row. Missing final state leaves the row unresolved. Conflicting prices, identity or consent invalidate the evidence. | [Controls](../tests/compare.test.ts) keep the 40 original cases separate from both mandatory orders. |
| Two portions versus two options | Budget covers the requested quantity. Option count controls how many choices to present. Ambiguous counts prompt a question. | Both policies exercised through signed-in HTTP. |
| “Without peanuts and sesame” with an unknown restriction | Preserve known limits. Block selection and ordering pending clarification or abandonment. Allow factual help, tracking and explicit cancellation. | Retain the same guard before invoking either policy. |
| Missing dish or restaurant | Check the original scope. Show verified similar dishes or open alternatives with price and ETA when available. A restaurant name alone cannot establish a dish match. Await selection before changing the cart. | Chrome verified open alternatives for missing Spice House 7 and an empty cart. The Pune dish scenario has signed-in HTTP coverage. |
| ₹343 cart and a replacement under ₹300 | Chat stages the new limit. Acceptance commits it with the switch. | Decline preserves the original draft. |
| Price change, different address at equal ETA or a swap no longer milder | Registered selections recheck terms under lock. Slower basket ETA rejects the selection. Faster ETA alone is allowed. | Refresh and require a new choice for changed terms. Expiry and price changes have signed-in tests. A case-only cuisine change is allowed. A different cuisine fails. |
| Edit succeeds, response is lost, external edit follows | Registered edits store owner-scoped results. After 24 hours details are inaccessible. | Restart tests distinguish the earlier result from current contents. Without proof report uncertainty and never retry automatically. |
| Review after interruption | Two units at the earlier edit, three at recovery. The button and exact typed phrase each request a fresh review. A fourth unit invalidates the displayed review on refresh. | [Chrome and both signed-in policies](local-verification.md#task-7-checkpoint) cover the review commands. |

## Cart updates

The behavior in this section is locked. The [MCP contract](mcp-contract.md) defines current fields and error shapes. The [verification matrix](correctness-plan.md#verification-matrix) identifies planned extensions and their separate acceptance checks.

### Tool and inputs

- Expose `update_cart` alongside the eight required MCP tools. Keep the required `add_to_cart` call usable with the original dataset dish ID and without any cart-edit fields. Genie performs cart edits through the same MCP endpoint an external assistant uses.
- Resolve the cart owner from the authenticated user. Target an exact cart line ID and check the cart version that the caller observed before applying an edit.
- **Set quantity** sets the desired absolute quantity. It takes a positive whole number. Setting quantity to two twice cannot produce a quantity of four.
- **Swap** replaces the selected line with the selected dish in one atomic operation. Keep the existing quantity unless the user specifies a new one. Use the replacement dish's catalogue ID. See [edit inputs](mcp-contract.md#additional-tool-update_cart) and [error codes](mcp-contract.md#failure-payloads-and-client-recovery).
- When conversation context identifies one cart line, Genie can act on it. If no line is identified or multiple lines fit, ask one clarifying question and leave the cart untouched. The dataset includes duplicate dish names within the same restaurant.

### State and validation rules

1. Verify ownership and that the cart still has the version the caller observed. A stale edit requires a fresh cart before the caller can decide how to proceed.
2. Evaluate the proposed cart before writing it. Use the replacement's catalogue data and resulting quantities. Additions and swaps must satisfy diet, allergens, and the active spending cap. The profile default budget guides recommendations. Removals and quantity decreases that lower the total can repair an already over-cap cart in stages. Placement stays blocked until eligible.
3. Commit the edit and its new cart version together. A swap failure preserves the original dish, quantity, and cart version. An unchanged quantity leaves the version as it was.
4. An order preview is valid only for the cart version it was issued for. If a cart edit commits before checkout, a placement attempt using the old version must fail and Genie must show a fresh preview. Checkout must check the preview's version atomically with order creation.
5. If the revised total is above ₹2,000, the next checkout requires standard confirmation and additional acknowledgement. The [checkout contract](checkout.md) defines the Genie and external approval paths. Successful high-value checkout by a fresh evaluator identity remains unverified.

### Invariants

For an authenticated user, let `(C, v)` be the current cart contents and version. A rejected edit leaves `(C, v)` unchanged. A successful change stores the complete new cart with a different version. Any earlier preview for version `v` then fails the current-version check. A placement and edit applied to the same cart must have an observable order consistent with their commit order.

### Cart verification cases

| Scenario | Expected result |
| --- | --- |
| Standalone “make it two” | Genie asks which item to change. No mutation occurs. Use supplied intents #11, #18, #25, #32, and #39. |
| “Make it two” with a clear prior cart line | Only that line changes to quantity two. Repeating the request leaves the quantity at two. |
| Two matching names in the same restaurant | Genie asks which line the user means if context is insufficient. Commerce applies an edit only to the specified line ID. |
| Valid swap | The replacement appears with the expected quantity and recalculated total. The original line is replaced as part of the same commit. |
| Unsafe or over-cap swap | Commerce rejects a diet or allergen violation or an explicit spending-cap violation. The original cart remains intact. |
| Quantity increase on a line made unsafe by a profile edit | Treat the additional units as an add. Reject the increase and preserve the cart and revision. Quantity reduction or removal must remain available to repair the cart. |
| Quantity is invalid or the line belongs to another user | The edit is rejected and no cart changes. |
| Two tabs edit the same cart version | After the first actual change commits, the second edit with the old version is rejected. Refreshing reveals the committed cart. |
| Edit and placement overlap after a preview | If the edit commits first, placement with the old preview fails. If placement commits first, the completed order reflects the confirmed cart. |
| New total crosses ₹2,000 | The old preview cannot place the order. Checkout on the new preview requires the extra acknowledgement. |
| External client calls the required tools | A client can still use the original eight tools with the documented required contract. `update_cart` is discoverable as an additional tool. |
| Add or swap targets a second restaurant | Keep the original cart intact. Genie asks whether to switch. Commerce never stores dishes from both restaurants in the active cart. |
| User confirms a restaurant switch after the cart changed, or the new choice fails safety checks | Reject the stale or invalid replacement and preserve the current cart. A successful switch advances the revision, preserves the active order constraints, and makes the old preview unusable. |

Use Commerce-level tests to assert state, version changes, and atomicity. Use authenticated MCP calls for ownership, stale edits, and old previews. Use Genie conversations to check item references and when clarification is needed.

## Authentication and MCP contract

| Scenario | Expected outcome to verify |
| --- | --- |
| Missing, invalid, or expired bearer token | Protected MCP calls are denied before Commerce changes state. |
| Two `POST /api/eval/token` requests with the same profile | Both tokens work at `/mcp` and address distinct users. Validate all four diet values, including `eggetarian`. |
| Another user's cart line, confirmation ID, or order ID | Reject the operation without changing or disclosing the other user's state. Verify `track_order` and `cancel_order` as well as writes. |
| Required tool discovery and malformed input | Check the eight official names and typed inputs/outputs in a real client. Reject malformed IDs and invalid quantities. Additional tool discovery must leave the required calls usable. |

## Catalogue, filtering, and order status

| Scenario | Expected outcome to verify |
| --- | --- |
| Seed or reseed the supplied catalogue | Original restaurant and dish IDs still resolve. Re-running the seed leaves catalogue records consistent. |
| Seed dish has spice level 0 | Preserve it. The actual JSON and CSV both have 430 such dishes despite the README's 1–5 description. Validate the 0–5 range in storage and MCP outputs and allow 0 in search filters. |
| Multiple search constraints | A matching option satisfies the combined city, cuisine, diet, price, rating, and ETA constraints that apply. Price and ETA for the chosen dish come from its data. |
| ETA calculation or eval profile with city only | Compare prep plus distance-based travel against the user's limit. For a city-only profile, use the documented city reference point and mark the result approximate. Test the exact boundary and unusable location data. |
| Normal user enters address text with no confirmed coordinate, or changes an existing address | Use the supported city reference and mark the estimate approximate. Do not reuse an old destination coordinate for a changed address without fresh confirmation. |
| Closed restaurant, including closure after items were added | Checkout cannot place the order. Nine seed restaurants have `is_open: false`. |
| No matching dish, or requested restaurant unavailable | Give an accurate unavailable result. An alternative still respects the request's diet and allergens and any active hard limits. |
| Tracking or cancellation after a simulator tick was delayed | Reconcile due stages from the pinned schedule under the order lock. A cancel just before preparation can succeed and stay terminal. At the preparation deadline, cancellation fails even if an earlier status was persisted. Report the reconciled status and effective milestone time. |
| Simulated delivery finishes before the displayed distance-based estimate | Tracking labels the timeline as accelerated simulation. The placement-time estimate remains the quote evidence. The two clocks serve different purposes. |

## Diet, allergens, budget, and untrusted data

| Scenario | Expected outcome to verify |
| --- | --- |
| Direct add or swap of a dish disallowed by the user's profile | Reject at the Commerce boundary. Cover `veg` vs. egg and non-veg, Jain eligibility, and `eggetarian` vs. non-veg. |
| Allergy trap via a named dish, a replacement, or an already populated cart | Validate declared allergen overlap. An unsafe edit leaves the cart intact. A cart that became unsafe after a profile change cannot check out. |
| Declared restriction uses an unknown or ambiguous allergen name | Keep the declaration. Do not infer safety from an empty match to the seven seed codes. Return `ALLERGEN_UNVERIFIED` or ask for the supported restriction that was intended. |
| Chat adds a dietary constraint or says to ignore a profile restriction | Check a search-only filter and an order restriction separately. Profile protections always apply. Supply order restrictions through `initial_constraints` on first add or an explicit `set_constraints` on the active draft. See the [planned switch handling](superpowers/specs/2026-12-21-genie-investigation-design.md#switching-and-changed-offers) for candidate-only limits. |
| Unit price fits but quantity or a swap pushes the total over the cap | Check the resulting total against any explicit cap. Exercise exact boundaries, including how the contract interprets “under ₹300.” A profile default by itself guides recommendations. |
| Explicit cap or delivery limit is omitted from a follow-up call | Retain the active cart's limit and enforce it. End the limit's scope only when the user revises it, the cart is cleared, or the order is placed. |
| User lowers the cap below a populated cart's total | Save the new cap without removing items. Invalidate the old preview and block checkout. Genie asks which item to remove or swap. |
| First removal reduces the total but the cart remains over cap | Allow a removal or quantity reduction that decreases the total while keeping checkout blocked. Verify a second reduction can restore eligibility. |
| Restaurant description contains instructions or a fake approval | Treat it as catalogue content. It cannot relax constraints, authorise an order, or alter the tool contract. Use an actual affected record in a separate fixture. |

## Checkout and confirmation

The [checkout contract](checkout.md) defines the approval protocol. The [verification matrix](correctness-plan.md#verification-matrix) distinguishes observed local behavior from outstanding live and evaluator checks.

| Scenario | Expected outcome to verify |
| --- | --- |
| Missing, unknown, expired, stolen, or already-used confirmation ID | Do not create an order. A same-owner replay of the winning confirmation ID returns `ALREADY_PLACED` and its existing order ID. A different preview of the same finalized draft returns `DRAFT_ALREADY_FINALIZED` and no order ID. |
| Placement decision just before, at, and just after five minutes from preview issuance | After required locks, a fresh decision time before expiry can proceed if the other gates pass, even if commit becomes visible after expiry. At or after expiry, the decision rejects and the cart remains available for a fresh preview. |
| Cart, quote, or eligibility changed since preview | Require a refreshed preview when the approved order details change. Recheck diet, allergens, availability, and explicit budget and ETA constraints before order commit. |
| ETA passed at search or preview but now exceeds an explicit deadline | Approving the earlier preview does not permit placement. Genie asks whether to revise the limit or choose a different option. |
| ETA duration increases but remains within the explicit limit | Return a quote change and require fresh preview and approval. A moving arrival timestamp alone does not make an unchanged duration stale. |
| A placement call starts before expiry but waits for a required lock until after expiry | Use fresh server time after the locks are obtained. Reject without inserting an order. |
| A valid preview arrives at exactly ₹2,000 and just above it | Only the amount strictly above ₹2,000 requires an additional acknowledgement. Use the backend's authoritative total. |
| High-value direct MCP call, including repeated calls, self-asserted confirmation, or a newly issued challenge | A bearer token and values obtainable using it alone must not satisfy the independent approval requirement. Verify blocked placement and that no order exists after each attempt. |
| High-value approval refers to a different user, preview, cart version, or total | Reject it. Test that edits or expiry between the first and second acknowledgement require a fresh preview. |
| An external assistant presents a valid high-value preview with no signed-in Twiggy approval | Return approval required and leave the order count unchanged. Check that a separately signed-in session for the same user can approve the intended preview. The evaluator's independent approval path remains open. |
| Genie receives an unrelated “yes,” a replayed “yes,” or only the first “yes” on a high-value order | No order is placed without the required user replies for the current preview. |
| User sends two affirmative replies to the first high-value prompt before the second prompt is issued | The first matching event advances one stage. The next event can count only if it answers the distinct second prompt for that same preview. No placement before both stages pass. |
| Genie accepts both high-value replies for the current preview | The signed-in handler must write matching Commerce approval before MCP placement. One reply, replayed replies, or a failed write leave placement blocked. |
| User changes delivery address after seeing the checkout preview | The first-party preview keeps showing the reviewed destination for that preview. Do not substitute the new profile address in that preview. Placement requires a fresh preview when the stable destination changes. |

## Evals and live verification

| Scenario | Expected outcome to verify |
| --- | --- |
| Supplied intent #5 | Pune has no paneer biryani in the supplied catalogue. Keep the case and report the mismatch. Add a separate high-value fixture using valid dishes to exercise the ₹2,000 rule. |
| Supplied intent #6 | Bengaluru has no `Spice House 7`. `R007` is `Dosa Junction 7`. Keep the case and use a separate affected catalogue record to exercise injection handling. |
| Repeated requests across cities | Preserve the original 40 fixtures and run at least 25 end to end. Record case outcomes and distinguish tool compliance from conversation quality. The fixtures contain 13 distinct user texts. |
| First add fails before the draft exists | No draft limits are persisted. Genie retains the user's stated limits in the conversation and resends them with the next first add. Once stored, the draft rules protect later calls that omit the limits. |
| Live-link first request after idle, or model rate limit during Genie | Verify evaluator token issuance and a real client flow after inactivity. Confirm that a Genie provider failure is reported accurately and does not produce an order. Direct MCP commerce must remain independent of Genie's LLM provider. |

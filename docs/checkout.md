# Checkout contract

The [Notebook](../Notebook.md) records the checkout decisions. The approval page is the agreed design basis for high-value orders from external assistants. The [MCP contract](mcp-contract.md) defines the local wire protocol. Successful evaluator approval remains open. [Local checkout tests](local-verification.md) cover server behavior. Live verification is pending.

## Selection and checkout during Task 8

A successful [guarded edit](mcp-contract.md#optional-cart-guards) changes the draft. Its receipt proves the edit outcome only. Placing an order still requires a valid checkout preview and the applicable confirmations. A selection deadline cannot extend a preview or stand in for approval.

The five-minute **checkout preview** is in use. The separate five-minute **offer** lifetime from server acknowledgement of first display, with the original deadline carried into a switch, is implemented in step 6.4. The [local checkpoint](local-verification.md#task-6-baseline) covers Commerce selection guards, signed-in confirmation and the bearer-only high-value denial. [Task 8.5](local-verification.md#task-8-in-progress) verified two distinct prompts and persisted approval before placement for the ₹2,058 signed-in supplemental case 41. Successful checkout above ₹2,000 for a fresh evaluator identity remains open.

The [browser](../web/src/Chat.tsx) sends “preview cart” from Review cart. The exact typed command “preview order” has the same effect under either policy. Neither counts as confirmation. The browser fetches the destination through the owner-only review endpoint and withdraws the checkout action when its timer expires or a fresh cart read contradicts the quote. [Chrome evidence](local-verification.md#task-7-checkpoint) covers a changed draft and two signed-in replies for ₹2,058. Final validation uses server time.

A lost placement response starts [locked reconciliation](genie-investigation-proofs.md#p4--r6--bounded-progress-and-uncertain-execution) for the same authenticated owner and confirmation. A winning order can be tracked. A missing order alone proves nothing. While placement is still possible, block writes. After definitive expiry or invalidation show the current state and require a fresh action. Blocked and recovery-only event IDs remain consumed.

## Confirmed invariants

- `preview_order` returns a confirmation ID for the user's order preview. A successful `place_order` requires a valid, unexpired preview ID for the authenticated user.
- A preview is valid for five minutes from issuance. Read the fresh server decision time after obtaining the required locks. Require `decision_time < expires_at` and validate eligibility in the same transaction that creates the order. The decision time becomes `placed_at`. A successful transaction can become visible after expiry if its decision time passed the check.
- A new preview uses current data and requires fresh approval. A same-owner replay of the winning confirmation ID reports `ALREADY_PLACED` with the existing order ID, without creating an order. A different confirmation ID for the same finalized draft returns `DRAFT_ALREADY_FINALIZED` without an order ID. Foreign callers receive neither recovery outcome.
- The preview represents the current cart version. An actual cart change invalidates earlier previews. Version validation and order creation must be atomic so an overlapping edit cannot change what gets placed.
- Genie shows the preview and waits for an explicit user reply before placement. If the order total is strictly above ₹2,000, an additional acknowledgement is required. Exactly ₹2,000 follows ordinary confirmation.
- Checkout rechecks server-owned state and eligibility. Use the authoritative order total for the high-value check and for any applicable spending cap.
- Recheck explicit request caps against the full total. The profile default budget guides recommendations. At preview and placement, also recheck an explicit delivery limit using the same strict or inclusive comparison. If the estimate exceeds it, block the flow and have Genie ask whether the user wants to change the limit or choose another option. If the estimate increases from the reviewed preview but remains within the limit, require a fresh preview and fresh approval.

## Routine checkout

When issuing a preview ID, associate it with the owner, cart version, quoted total, and expiry. Place an order only while the reviewed quote still matches and the cart is eligible. Finalize the draft and associate it with the resulting order in the same transaction that creates the order. Every preview for that draft shares this single placement boundary. A retry has a committed order to report only if the first transaction completed. See the [MCP contract](mcp-contract.md#required-tools) for the wire shapes.

Checkout is the review and approval step between editing a cart and creating an order. The preview shows the items, quantities, total, ETA, and destination summary. First-party review reads the corresponding protected address snapshot, while the MCP payload carries city and location basis only. Expiry limits the validity of that specific preview and any approval tied to it. It leaves the cart available for another preview.

The request cap and the high-value policy serve independent checks. The initial order total is the sum of catalogue prices multiplied by quantities. Compare that authoritative total against the cap supplied by this user for this order, when present. Separately, a total strictly above ₹2,000 requires the brief's additional acknowledgement. A user's higher cap does not remove that acknowledgement.

## High-value design review

A challenge that `place_order` issues and then accepts using the same bearer token can enforce two API calls. It cannot establish a second human acknowledgement. A client that owns the token can obtain the challenge and redeem it itself. A caller-supplied `confirmed` flag has the same limitation.

The high-value gate needs approval evidence that a client cannot create using just its MCP bearer token. Placement must stay blocked until qualifying approval is recorded for the same user, preview, cart version, and total. It must expire with the preview. A fresh preview after a cart change requires fresh approval.

In Genie, the trusted dispatcher gates the placement tool for both ordinary and high-value checkout. An affirmative authenticated user event must correspond to the pending rendered preview and its current prompt. A high-value flow issues the second prompt only after accepting the first reply, then waits for a distinct response to that second prompt. Two rapid replies to the first prompt cannot satisfy both stages. After a valid second reply, the signed-in Genie handler records the exact preview's approval through the same web-authorized Commerce service used by the first-party page. It dispatches `place_order` through MCP only after that write succeeds. A local conversation flag cannot substitute for persisted approval. Commerce still gates placement from a direct `/mcp` call.

### External high-value approval

Use a Twiggy approval page with an independently authenticated web session. The external assistant is responsible for asking the user to review its preview and obtaining the ordinary confirmation in that chat. For a high-value order it surfaces the Twiggy page for the additional approval. Commerce verifies the valid preview and one protected same-owner web approval. It cannot attest to the external chat's first user reply. Viewing the page does not approve anything. An MCP bearer token alone cannot create the web session or the approval. Reject a web session belonging to a different user.

The evaluator's documented `POST /api/eval/token` contract returns only a bearer token for a fresh user. A bearer-only high-value call should return approval required without creating an order. Ordinary placement can follow the required preview ID contract. How the evaluator completes a high-value order with independent approval remains open.

## Verification

Use the [checkout edge cases](edge-cases.md#checkout-and-confirmation) to cover missing, expired, reused, and cross-user IDs, quote or cart changes, simultaneous placement requests, and all amount boundaries. Assert persistent order counts and state through normal entry points. The public sample requesting 10 paneer biryanis in Pune cannot demonstrate successful high-value checkout from the supplied catalogue. Use a valid separate fixture for this branch.

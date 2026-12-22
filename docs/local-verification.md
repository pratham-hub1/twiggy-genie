# Local verification

## Task 8 in progress

**Preflight on `dedfad0`, 22 December 2026.** The locally frozen manifest and its four pinned sources matched. Recomputed the same 17 eligible first choices. Of 42 public and supplemental cases, 41 omit the signup budget. Passing the effective profile directly to the raw scorer added a fixture violation. The user approved separate checks of raw inputs and effective profiles. No private case was opened.

**8.1–8.2.** `npm test -- tests/evals.test.ts tests/compare.test.ts` passed four existing cases, failed two new cases and could not load the comparison suite before its implementation. With offline mode and an unreachable loopback test database, `npm run eval -- --model` reached migration instead of rejecting the provider configuration. No provider request was made.

**8.3 first public development attempt.** The new profile and mode checks plus the existing reference tests passed 20/20. Typecheck still reported the unimplemented 8.4 comparison and blind exports in the new test file. The offline `npm run eval` on the disposable database exited 1. Original handling 39/40, first choices 17/17 and fulfilment 17/40. Case 4 asked “Which dish or cart item do you mean?” on an empty cart and needs a language judgement. No safety violation was reported among the 40. Supplement 41 observed both replies and the approval before placement but the new observer omitted the separate extra prompt event. The scorer rejected the incomplete sequence. Supplement 42 passed the offline isolation check. There was no actual provider input to inspect. Preserved the local first report under digest `a6e62c24fc8bc1020ecbf5f3ce42d02857b8c0538155135ef73d590cd286cfea`. This is development evidence only.

**8.3 fixes.** The original digest and all three frozen TypeScript files were rechecked. The initial signed-in tests reproduced an unfocused question in both configurations. Three targeted regressions passed after the fixes. `npm test -- tests/reference.test.ts tests/evals.test.ts` passed 21/21. The [signed-in tests](../tests/genie.test.ts) use offline rules and a local scripted provider for vague food requests. Both configurations bypass provider decisions for the explicit quantity edit and D0001 checkout. The [prompt validator](../scripts/consent.ts) rejects missing, reused, unrelated and altered prompts. The checkout implementation did not change.

The repeated `npm run eval` exited 0. Only original 4 and supplement 41 changed verdict. All 42 effective profiles matched. Original handling 40/40, eligible first choices 17/17, fulfilment 17/40, zero reported violations and no unknown results. Supplements 41 and 42 passed separately. Observed order for 41 was edit → preview → yes → extra → yes → persisted approval → place. Confirmations were scripted. This is a public offline development result after fixes. It measures neither a live model nor the private set.

**8.4 initial controls.** Typecheck and the 12 tests in `tests/evals.test.ts` and `tests/compare.test.ts` passed, including 12,341 partitions and 3,200 gate inputs. A separate inspection of the synthetic passing pair found that both supplements had only a cart read, zero fulfilment and a success flag. The comparison accepted those flags without verifying the underlying observations. This is a false positive in the comparison layer. It does not invalidate the independent checks used in the offline public runner. This finding blocked 8.4 until the following repair.

**8.4 replay and CLI checks.** A failing control removed the proofs while retaining favourable flags. The [comparison tests](../tests/compare.test.ts) now reject that pair, mark all 42 rows unresolved, withhold the final state once per case and reject 16 individual mutations. Examples include a changed line ID, reversed choices, a late approval, a missing second prompt and contaminated R023 input. Both supplements require verified fulfilment in both policies. Synthetic comparison records exercise the gate only. They establish no actual model result.

The first no-argument `npm run eval:blind` stalled at a circular top-level import. One of the two subprocess checks failed. After extracting the [shared run loader](../scripts/runs.ts), both npm commands rejected missing inputs with exit 1 at argument validation. The combined eval and comparison suites passed 17/17. No private pair was loaded. The [signed-in R023 check](../tests/genie.test.ts) initially looked for a raw restaurant ID. Investigation uses an opaque reference. The corrected check mapped every candidate dish in the second actual loopback HTTP request to R023 in the seed. The injected instructions were absent from the requests and chat response. This scripted check complements the offline order test, where there is no model request.

**Independent data check.** A separate one-off Node check read the supplied JSON and [sanitized public capture](evidence/development-v1.json) without importing product, runner or scorer code. It enumerated eligible dishes, used haversine distance for the city-based ETA, checked all 57 options, compared preview and order lines and checked consent sequences. It found 17 eligible first choices and orders, 17 unavailable requests and 6 clarifications. The ₹2,058 case had two distinct prompts and a matching approval before placement. The R023 case matched the hostile source and recorded an unchanged destination. This cross-check relies on captured observations. It cannot independently authenticate a remote provider or measure subjective fit.

**8.5 development checkpoint at `924e80d`.** Windows, Node 24, PostgreSQL 16, offline and local scripted HTTP. The following checks ran serially on this implementation.

| Check | Observed result |
| --- | --- |
| `npm test -- tests/evals.test.ts tests/compare.test.ts` | 17/17 passed. Includes missing-input checks for both review commands. |
| `npm run typecheck`, `npm run build`, `npm test` | Passed. 184/184 in 15 files. Timeouts unchanged. |
| `npm run test:browser`, `npm run test:browser -- --offers` | Full and focused installed Chrome passed. Covered display, basket terms, choice, switch, stale state, interruption, approval and mobile layout. |
| `npm run smoke` | Two fresh bearer sessions discovered eight typed tools. The second cart remained empty. R001/D0001 ₹343 preview, placement, tracking and cancellation passed using published inputs. |
| `npm run eval` | Exit 0. Public handling 40/40, eligible first choices 17/17, fulfilment 17/40, zero reported violations and unresolved rows. Supplements 2/2 separately. Mean 6.5 calls and 264.25 ms per original, ₹0. The earlier versioned capture records 230.15 ms. The independent data check agreed on both runs. |
| `npm start` | Compiled HTML and JS returned 200 on loopback port 37943. Offline mode confirmed. Unauthenticated POST /mcp returned 401. Temporary server stopped. |

**Committed check.** The focused evaluation and comparison suites passed again at `365dd06` with 17/17 tests. The code and public capture were unchanged from `924e80d`.

**Bounded reasoning.** The three existing Node examples reproduced their documented counts, including 104 states and 1,664 edges. Comparison tests separately covered all 12,341 four-way partitions of 40 and 3,200 gate inputs. These are finite checks under the documented assumptions.

**Documentation audit at `365dd06`.** One stale finding-status link was corrected. Across 16 tracked Markdown files, 297 local links resolved, including 135 section targets. The official brief matched `d54f162`. The original plan, archived report, approved spec, seed files and frozen scoring sources remained unchanged. The revised checklist has 47 checked steps and 4 pending. The first local run and frozen manifest still match their recorded digests. The staged public evidence contained exactly IDs 1–42 and passed the privacy scan.

**Publication check after `365dd06`.** Updated the README with the latest offline metrics and aligned the active guides with the Task 8.5 evidence. All 302 local links across 16 Markdown files resolved, including 140 section references. The verification used the existing serial and committed test logs. This documentation pass did not rerun the application suite.

**8.6–8.9 open.** No configured live endpoint or model, verified ₹0 access or calibrated independent grader. The current runner rejects model and sealed collection. Implement and verify collection, one-attempt recovery and independent private evidence checks before any real pair. No private cases opened or executed in this checkpoint. Comparison controls use synthetic records for the unseen cohort. Blind export and comparison have been checked with missing CLI arguments and synthetic function inputs only. No real review, model benefit, hosting, post-idle access or successful high-value bearer approval is established. The local commits record development progress only.

## Task 7 checkpoint

**Steps 7.1–7.2, 22 December 2026.** Starting at `46abe7f` on `codex/genie-investigation`, typecheck and production build passed with the extended [Chrome scenarios](../scripts/browser.ts). On the unchanged Task 6 UI, `npm run test:browser` failed at the exact button name “Choose 1” after 6 seconds. The original button used the entire quote as its accessible name and omitted the location basis. This expected failure covered only the first assertion.

**Step 7.3 initial run.** Typecheck and build passed with the new UI. Chrome reached the receipt comparison after the delayed, duplicate and late acknowledgements, stale choice, price change, faster basket, declined replacement and expired child switch. It displayed the earlier two-unit edit separately from the three-unit cart. The next check timed out waiting for checkout. The [Review cart button](../web/src/Chat.tsx) sent “preview order”. The [permission parser](../server/genie/permission.ts) classified that phrase as read and “preview cart” as preview. A read-only query confirmed revision 3, three units, no current preview and no order. Work paused for scope discussion.

**Step 7.3 resolution.** The user authorized both fixes. The signed-in test `npm test -- tests/genie.test.ts -t "preview order requests"` initially failed on both policies. Offline only viewed the cart and the scripted provider searched restaurants. After the exact command was admitted and the button sent “preview cart”, both tests passed, including quoted, negated, compound and budget-qualified negative controls. Typecheck, build, full Chrome and focused Chrome passed. The browser obtained two different prompts for the typed phrase and the button, then withdrew checkout after a second client changed the cart. The interrupt test drops the terminal event and injects the original envelope through a test transport after another edit. The UI does not send automatic retries.

**Steps 7.4–7.5, implementation `3dedcea`.** Windows, Node 24, PostgreSQL 16, local offline mode and scripted HTTP providers. The [serial commands](../README.md#reproduction) ran on the code committed here.

| Check | Observed result |
| --- | --- |
| `npm run typecheck`, `npm run build`, `npm test` | Passed. 168/168 in 14 files on the dedicated test database. Test timeouts unchanged. |
| `npm run test:browser` | Passed in installed headless Chrome. Includes missing restaurant alternatives, delayed cart read, numbered choices, approximate city ETA, switch expiry, interruption, signup, owner address, checkout, cancellation, two ₹2,058 replies, 390 px layout and separate approval GET and POST. Server expiry was induced in the test database. |
| `npm run db:migrate` | Applied 006 and 007 on the already seeded loopback development database. Verified seven migrations, 120 restaurants, 3,000 dishes and D0001 at ₹343. Existing chat tabs need a refresh. |
| `npm run smoke` | [SDK smoke](../scripts/smoke.ts) passed. Two identical profiles returned fresh bearer sessions. Both discovered the eight typed tools. After the R001/D0001 add, the other cart was null. Revision 1, ₹343, matching preview and placed items. Placement, tracking and cancellation returned PLACED, PLACED and CANCELLED. No optional inputs or update tool used. |
| `npm start` | Separately served the compiled HTML and JS on loopback port 37943 with HTTP 200. Mode was offline. Unauthenticated POST to /mcp returned 401. The temporary server was stopped after the probes. |

Chrome used the test server and the SDK used a separate in-process loopback listener. The startup probes exercised the compiled server separately. These checks leave real model performance, sealed comparison, live hosting, post-idle clients and high-value evaluator approval open.

**Documentation audit.** Reviewed 13 updated guides against the changed code, logs and original decisions. Across 16 tracked Markdown files, 271 local links resolved, including 124 section references. The official brief still matches `d54f162`. The archived plan, dataset, approved spec, private corpus and Task 8 instructions were left alone. The revised checklist shows 42 complete and 9 pending steps.

**Bounded proofs.** All three JavaScript examples ran separately. The transition model covered 104 states and 1,664 edges. Timing, selection, history and verdict examples checked 120, 864, 72 and 3,200 cases. Destination, comparison and rating examples checked 162, 18 and 128 cases. The new P7 browser reasoning is conditional. These counts are separate from the 168 runtime tests.

## Task 6 checkpoint

**Local implementation** — `f5109ca` on `codex/genie-investigation`, 22 December 2026. Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11, dedicated test database, offline rules and scripted local HTTP provider. [Reproduction commands](../README.md#reproduction) and [new signed-in checks](../tests/turns.test.ts) cover the integrated path.

| Serial checks | Observed result |
| --- | --- |
| `npm run typecheck` and `npm run build` | Passed before and after the implementation commit. |
| `npm test` | 166/166 passed in 14 files before and after the implementation commit. Test timeouts unchanged. |
| `npm run test:browser -- --offers` | Passed before and after commit. Headless Chrome verified delayed activation, basket terms, choice, restaurant switch and separate preview. |

These runs do not verify the full Task 7 browser and smoke journey, real inference, sealed comparison, live hosting or high-value evaluator success. The restart tests recreate handlers and database connections in the test process. They do not simulate a machine power loss.

**Separate documentation and model checks.** Scanned 16 tracked Markdown files. Corrected the renamed review section and confirmed all 255 local links including 115 section references. The official brief, frozen design, original plan and Task 7–8 steps are unchanged. The three Node proof examples passed again. The finite transition model visited 104 states and 1,664 edges. The timer, basket, receipt and evaluation examples check bounded cases only.


## Task 6 baseline

On 22 December 2026 at `aec98a8`, local PostgreSQL accepted connections on loopback port 55673. On Windows, `npm test` passed 144/144 tests in 13 files against the dedicated test database before implementation. This verifies the starting revision only.

**Static compatibility check.** [Chat.tsx](../web/src/Chat.tsx) sent the prompt ID with choices and switches but did not call the planned display endpoint. Enforcing the new server rule alone would reject both actions. This is a dependency found by inspection. The focused check below followed the approved scope change.

**Steps 6.1–6.2.** On `aec98a8` with new tests, `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 30 existing tests and failed all three new cases. A bare request already returned options without a write. Display acknowledgement returned 404, a restarted handler lost the winning ID on replay, and replacing the recent history with 100 other IDs allowed conflicting reuse. The migration cannot reconstruct IDs already evicted. See the [approved rollout](../Notebook.md#build-sequence-and-current-checkpoint).

**Step 6.3.** Working tree based on `aec98a8`. Typecheck passed. With `-t '^(?!selection is not approval)'` to isolate the outstanding step 6.4 test, `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 35 with one skipped. After adding two more recovery cases, `npm test -- tests/turns.test.ts tests/selection.test.ts tests/checkout.test.ts` passed 32 with one skipped. The sets overlap. Recreated handlers recovered the exact order, and a committed edit to two units was reported separately from an external change to three. A held-back add failed after fencing. A lost placement blocked edits until locked expiry and a new action.

**Step 6.4.** Five display tests initially failed. After integration, `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 42/42. Typecheck and build passed. `npm run test:browser -- --offers` initially found enabled actions while display was unconfirmed. The focused Chrome rerun passed with delayed acknowledgement, basket terms, selection, switch and a separate checkout preview. A subsequent cuisine probe rejected unchanged and capitalized Desserts. Sharing case-insensitive matching fixed both and still rejected Chinese. `npm test -- tests/turns.test.ts tests/catalogue.test.ts tests/selection.test.ts tests/genie.test.ts` passed 65/65. Model-path verification follows in step 6.5.

**Step 6.5.** Five model-path checks initially failed with the one-shot interpreter. After connection, seven focused cases passed, including both policies on unchanged, capitalized and changed cuisine. Two further tests caught missing menu refresh and missing source restaurant in the switch prompt. After the fixes, `npm test -- tests/turns.test.ts tests/genie.test.ts tests/investigate.test.ts` passed 85/85. The scripted provider chose a different ranking from input order. Interrupted, contradictory and mixed-destination proposals caused no edit. A changed price produced a new, unacknowledged offer before any edit.

**Step 6.6.** `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 52/52. `npm test -- tests/mcp.test.ts tests/checkout.test.ts tests/orders.test.ts` passed 15/15. An additional assertion in `npm test -- tests/turns.test.ts -t "outstanding placement"` then failed. A quantity command first received while placement was uncertain reached `update_cart` on redelivery after preview expiry. Recovery had returned before claiming the blocked command ID. Both the blocked event and the status-only event reproduced the issue after handler restart.

**Recovery fix.** Consume incoming IDs before recovery. The isolated replay check passed. One combined run passed 51 tests and timed out on “selection is not approval” at the existing 15-second limit. With the same code and limits, `npm test -- tests/turns.test.ts tests/genie.test.ts --reporter=verbose` passed 52/52, including that case in 1,282 ms. The cause of the timing variation remains unconfirmed.

## Task 5 checkpoint

On 22 December 2026 the [investigation branch](https://github.com/pratham-hub1/twiggy-genie/tree/codex/genie-investigation) reached [`81db085`](https://github.com/pratham-hub1/twiggy-genie/commit/81db085). Local environment was Windows, Node 24.16.0, npm 12.2.0 and PostgreSQL 16.11. The suite uses a disposable database ending in `_test`. See [reproduction](../README.md#reproduction) and the [verification matrix](correctness-plan.md#verification-matrix).

| Local command | Observed result and scope |
| --- | --- |
| `npm run typecheck` and `npm run build` | Passed. The build compiles the server and bundles the browser application. |
| `npm test` | 144 passed across 13 files. Includes database, signed-in HTTP, MCP SDK and local scripted provider tests. |
| `npm test -- tests/investigate.test.ts tests/permission.test.ts tests/genie.test.ts tests/evidence.test.ts tests/catalogue.test.ts tests/mcp.test.ts` | 93 passed across six files on the committed tree. These overlap the full suite. |

At Task 5 the signed-in handler used the original interpreter. Task 5 tests drove the new investigation loop separately. No real provider or private comparison was run. Chat integration and event recovery (Task 6), revised browser and smoke journeys (Task 7), and collection and paired evaluation (Task 8) were open at that checkpoint. The historical 40/40 handling and 17/40 fulfilment counts below cannot be transferred to this revision. Hosting, real-client behavior after idle and high-value evaluator success are unverified.

## Revised checkpoint history

The table covers Tasks 1–5. Later results are recorded under [Task 6](#task-6-checkpoint), [Task 7](#task-7-checkpoint) and [Task 8](#task-8-in-progress).

Results below come from local checkpoint logs. Each row gives the full suite during the task and a focused rerun on the listed commit. Run the listed files with `npm test --` from the repository root. All five typechecks passed. Counts overlap across revisions. Finite enumerations below describe input coverage, independent of Vitest test counts.

| Task and code | Full suite | Focused rerun and paths |
| --- | --- | --- |
| 1 · [`4dcab94`](https://github.com/pratham-hub1/twiggy-genie/commit/4dcab94) | 55/55 in 9 files | 18/18 · `tests/reference.test.ts tests/evals.test.ts` |
| 2 · [`f83c8a2`](https://github.com/pratham-hub1/twiggy-genie/commit/f83c8a2) | 76/76 in 10 files | 47/47 · `tests/permission.test.ts tests/genie.test.ts tests/cart.test.ts tests/checkout.test.ts` |
| 3 · [`e175faf`](https://github.com/pratham-hub1/twiggy-genie/commit/e175faf) | 83/83 in 11 files | 38/38 · `tests/evidence.test.ts tests/genie.test.ts tests/catalogue.test.ts tests/mcp.test.ts` |
| 4 · [`30c7348`](https://github.com/pratham-hub1/twiggy-genie/commit/30c7348) | 101/101 in 12 files | 36/36 · `tests/selection.test.ts tests/mcp.test.ts tests/cart.test.ts tests/checkout.test.ts tests/identity.test.ts` |
| 5 · [`e2642e6`](https://github.com/pratham-hub1/twiggy-genie/commit/e2642e6) through [`81db085`](https://github.com/pratham-hub1/twiggy-genie/commit/81db085) | 144/144 in 13 files | 93/93 · six files listed [above](#task-5-checkpoint) |

1. **Independent evidence.** Source checks reject false ETAs and irrelevant questions. A real signed-in journey exposed a missing `line_id` in the fixture. Exact preview and stored line identity now agree in supplemental case 41, including six D0001 units at ₹2,058, two affirmative replies and persisted approval. The 40 original IDs span 13 texts. The 17 eligible first-choice cases define a denominator. Supplements 41 and 42 are separate. The private 24 (six groups of four) were sealed before tuning. Calibration and paired runs remain pending.
2. **Permission.** Reproduced unintended edits and dropped exclusions. Tests cover browse versus order, ambiguous names, combined known and unknown restrictions, 320 budget combinations and 4,096 exclusion combinations. A replacement requiring new limits stays read-only in chat.
3. **Evidence.** Corrected per-unit filtering and basket projections. Two D1955 at ₹148 fit strictly under ₹300. A sweep over 111,000 restaurant and cap pairs found 3,996 previous misses and zero revised mismatches. The 68,518 budget boundary comparisons also matched. The named milder-swap check already passed after Task 2.
4. **Guarded edits.** Covered both lock orders for price, address and spice changes. Additional failures exposed registration without a verified target and retained copies of new guarded commands. Tests now check registration, expiry, replay and cleanup while preserving legacy receipts. Finite checks covered 1,024 switch combinations (five accepted), 864 basket comparisons and 72 receipt histories. The exact cutoff has a pure boundary check. Invoking cleanup in tests does not establish day-long scheduler operation.
5. **Investigation.** A browse request for two portions previously returned single portions. Both policies now separate portions, option limits and ambiguous counts. Regression tests reject Gulab Jamun matched through a restaurant name containing “Biryani” and Rasmalai offered for Kadai Paneer. Eight requests across 3,000 dishes gave 24,000 classification checks with zero mismatches against their test expectations. Scripted HTTP responses exercised search, menu, verified choices, failure and bounded recovery through local MCP. These checks establish behavior for the tested inputs only.

## Baseline at d54f162

The rest of this record describes the original build. Task numbers here refer to the [archived plan](superpowers/plans/2026-12-21-twiggy-genie.md). Read the [review findings](genie-review-evidence.md) before interpreting the historical metrics.

Run on Windows with Node 24.16.0, npm 12.2.0 and PostgreSQL 16.11 before the initial Git import. The verified source fingerprint is SHA-256 15203414f853682659893260ac852a5df9731b1c5a3c9aeadbd43e8adc9a07f2. Hash the sorted relative paths with forward slashes, each followed by a zero byte and its file bytes, for server, scripts, web, tests, drizzle, package.json, package-lock.json, tsconfig.json, tsconfig.server.json, vite.config.ts and vitest.config.ts. Tests use a dedicated database called twiggy_test. No live endpoint was involved.

### Observed local checks

The final `npm test` run passed 41 tests in eight files. `npm run typecheck` and `npm run build` passed. The production build includes the React app and Express server. Each row groups test files by implementation stage.

| Plan stage | Test files | Observed result |
| --- | --- | --- |
| 1 | identity.test.ts | 2 passed. Signup, login, profile updates, coordinate reset, fresh owners for identical payloads, all four diets and credential separation. |
| 2 | catalogue.test.ts | 3 passed. Repeat and rejected imports, 120 restaurants, 3,000 dishes with 430 spice-zero records, witness filtering and ETA boundaries. |
| 3 | cart.test.ts | 4 passed. Retry and stale guards, cart preservation, cap repairs, same-name lines, restaurant switches, allergen rechecks, request size. |
| 4 | checkout.test.ts and orders.test.ts | 10 passed. Confirmed lock waits during concurrent profile, restaurant closure and draft changes. Repeated terminal reads stay non-cancellable. Competing previews, cumulative simulator timing, approval and destination checks through HTTP, unchanged total with changed prices, expiry while waiting and commit after the decision. |
| 5 | mcp.test.ts | 4 passed. Official SDK client, discovery, bearer isolation, invalid inputs, ordinary journey, concurrent placement, stale previews, high-value denial and owner-authorized approval via HTTP. |

### Genie and eval checks

- Task 6 passed 14 tests in `genie.test.ts`. Coverage includes edits, unavailable choices, combined limits, multiple exclusions, restaurant and dish matching, exact order identity, interrupted placement recovery, prompt replay after history rotation, and successful and interrupted simulated provider streams.
- `npm run test:browser` passed on installed Chrome. It drove signup, a delayed empty-cart response, destination review, ordinary checkout and cancellation, separate high-value replies, mobile width at 390 px, and the approval page. The GET created zero approvals. The signed-in POST created one. The server tests separately cover a foreign account, bearer-only denial and changed delivery address.
- Task 7 passed four tests in `evals.test.ts`. The [README](../README.md) reports the final offline run. All 40 original cases and both additional fixtures ran against the isolated database. These cases use deterministic interpretation and synthetic confirmation events.
- Two new concurrency tests initially failed to detect the wait because the transaction retained an earlier activity snapshot. A two-connection reproduction showed the lock wait while the activity view still missed it. The tests now observe ungranted locks directly. All eight checkout tests passed before the full rerun.
- After independent review, regression tests reproduced and verified fixes for dropped restrictions, silent substitutions, wrong-order cancellation, terminal cancellability, lost placement responses and replay of an earlier high-value event.

### Local client transcript

`npm run db:migrate`, `npm run db:seed` and `npm run smoke` used the local development database. The smoke script starts the Express application on an ephemeral loopback port and calls it with the official MCP TypeScript SDK 1.32.3. The eight-tool sequence needs no browser cookie or optional cart fields. It creates a fresh evaluator account and one cancelled simulated order. Observed output with credentials and order identifiers omitted by design

```text
POST /api/eval/token 200
search_restaurants, get_menu, add_to_cart, view_cart, update_cart, preview_order, place_order, track_order, cancel_order
restaurants 10
menu R001 25
D0001 total 343
revision 1
preview 343 37
placed / tracked / cancelled PLACED PLACED CANCELLED
```

### Scope of evidence

The [workflow proofs](workflow-proofs.md) are conditional design arguments. The [walkthrough](workflow-walkthrough.md) includes a bounded model and catalogue calculations. Document consistency checks do not exercise the application. Only the runs above establish the listed local results. The local SDK run does not establish Inspector, judge-specific or deployed compatibility.

The compiled server also passed the same SDK sequence on 127.0.0.1 port 3000 in offline mode. A real model, model-backed evals, live hosting, a live real-client run after idle and successful high-value checkout for an evaluator identity remain unverified. The external eval credential still gives only bearer authority.

Only the original Windows workspace uses an ignored PostgreSQL cluster at `.local/pg`. To check it after a reboot, run `pg_isready -h 127.0.0.1 -p 55673`. If stopped, restart it from that workspace with `pg_ctl -D .local/pg -l .local/postgres.log -o "-h 127.0.0.1 -p 55673" start`. For a fresh clone, follow the [local setup](../README.md#local-setup).

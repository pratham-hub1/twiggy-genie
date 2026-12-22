# Local verification

## Task 5 checkpoint

On 22 December 2026 the [investigation branch](https://github.com/pratham-hub1/twiggy-genie/tree/codex/genie-investigation) reached [`81db085`](https://github.com/pratham-hub1/twiggy-genie/commit/81db085). Local environment was Windows, Node 24.16.0, npm 12.2.0 and PostgreSQL 16.11. The suite uses a disposable database ending in `_test`. See [reproduction](../README.md#reproduction) and the [verification matrix](correctness-plan.md#verification-matrix).

| Local command | Observed result and scope |
| --- | --- |
| `npm run typecheck` and `npm run build` | Passed. The build compiles the server and bundles the browser application. |
| `npm test` | 144 passed across 13 files. Includes database, signed-in HTTP, MCP SDK and local scripted provider tests. |
| `npm test -- tests/investigate.test.ts tests/permission.test.ts tests/genie.test.ts tests/evidence.test.ts tests/catalogue.test.ts tests/mcp.test.ts` | 93 passed across six files on the committed tree. These overlap the full suite. |

The signed-in handler still uses the original interpreter. Task 5 tests drive the new investigation loop separately. No real provider or private comparison was run. Chat integration and event recovery (Task 6), revised browser and smoke journeys (Task 7), and collection and paired evaluation (Task 8) remain open. The historical 40/40 handling and 17/40 fulfilment counts below cannot be transferred to this revision. Hosting, real-client behavior after idle and high-value evaluator success are unverified.

## Revised checkpoint history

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

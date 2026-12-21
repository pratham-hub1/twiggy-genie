# Local verification

This record covers the original build imported at `d54f162`. Task numbers below refer to the [archived plan](superpowers/plans/2026-12-21-twiggy-genie.md). See [review findings](genie-review-evidence.md) and the [verification matrix](correctness-plan.md#verification-matrix) for limitations and unexecuted changes.

Run on Windows with Node 24.16.0, npm 12.2.0 and PostgreSQL 16.11 before the initial Git import. The verified source fingerprint is SHA-256 15203414f853682659893260ac852a5df9731b1c5a3c9aeadbd43e8adc9a07f2. Hash the sorted relative paths with forward slashes, each followed by a zero byte and its file bytes, for server, scripts, web, tests, drizzle, package.json, package-lock.json, tsconfig.json, tsconfig.server.json, vite.config.ts and vitest.config.ts. Tests use a dedicated database called twiggy_test. No live endpoint was involved.

## Observed local checks

The final `npm test` run passed 41 tests in eight files. `npm run typecheck` and `npm run build` passed. The production build includes the React app and Express server. Each row groups test files by implementation stage.

| Plan stage | Test files | Observed result |
| --- | --- | --- |
| 1 | identity.test.ts | 2 passed. Signup, login, profile updates, coordinate reset, fresh owners for identical payloads, all four diets and credential separation. |
| 2 | catalogue.test.ts | 3 passed. Repeat and rejected imports, 120 restaurants, 3,000 dishes with 430 spice-zero records, witness filtering and ETA boundaries. |
| 3 | cart.test.ts | 4 passed. Retry and stale guards, cart preservation, cap repairs, same-name lines, restaurant switches, allergen rechecks, request size. |
| 4 | checkout.test.ts and orders.test.ts | 10 passed. Confirmed lock waits during concurrent profile, restaurant closure and draft changes. Repeated terminal reads stay non-cancellable. Competing previews, cumulative simulator timing, approval and destination checks through HTTP, unchanged total with changed prices, expiry while waiting and commit after the decision. |
| 5 | mcp.test.ts | 4 passed. Official SDK client, discovery, bearer isolation, invalid inputs, ordinary journey, concurrent placement, stale previews, high-value denial and owner-authorized approval via HTTP. |

## Genie and eval checks

- Task 6 passed 14 tests in `genie.test.ts`. Coverage includes edits, unavailable choices, combined limits, multiple exclusions, restaurant and dish matching, exact order identity, interrupted placement recovery, prompt replay after history rotation, and successful and interrupted simulated provider streams.
- `npm run test:browser` passed on installed Chrome. It drove signup, a delayed empty-cart response, destination review, ordinary checkout and cancellation, separate high-value replies, mobile width at 390 px, and the approval page. The GET created zero approvals. The signed-in POST created one. The server tests separately cover a foreign account, bearer-only denial and changed delivery address.
- Task 7 passed four tests in `evals.test.ts`. The [README](../README.md) reports the final offline run. All 40 original cases and both additional fixtures ran against the isolated database. These cases use deterministic interpretation and synthetic confirmation events.
- Two new concurrency tests initially failed to detect the wait because the transaction retained an earlier activity snapshot. A two-connection reproduction showed the lock wait while the activity view still missed it. The tests now observe ungranted locks directly. All eight checkout tests passed before the full rerun.
- After independent review, regression tests reproduced and verified fixes for dropped restrictions, silent substitutions, wrong-order cancellation, terminal cancellability, lost placement responses and replay of an earlier high-value event.

## Local client transcript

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

## Scope of evidence

The [workflow proofs](workflow-proofs.md) are conditional design arguments. The [walkthrough](workflow-walkthrough.md) includes a bounded model and catalogue calculations. Document consistency checks do not exercise the application. Only the runs above establish the listed local results. The local SDK run does not establish Inspector, judge-specific or deployed compatibility.

The compiled server also passed the same SDK sequence on 127.0.0.1 port 3000 in offline mode. A real model, model-backed evals, live hosting, a live real-client run after idle and successful high-value checkout for an evaluator identity remain unverified. The external eval credential still gives only bearer authority.

Only the original Windows workspace uses an ignored PostgreSQL cluster at `.local/pg`. To check it after a reboot, run `pg_isready -h 127.0.0.1 -p 55673`. If stopped, restart it from that workspace with `pg_ctl -D .local/pg -l .local/postgres.log -o "-h 127.0.0.1 -p 55673" start`. For a fresh clone, follow the [local setup](../README.md#local-setup).

# Twiggy Genie

Twiggy Genie is a food ordering simulator. The React assistant and external MCP clients use the same eight ordering tools, backed by Express and PostgreSQL. You can search 120 restaurants across six cities, review a cart, confirm an order and follow its delivery.

## Current implementation

**Tasks 1–7 and steps 8.1–8.5 passed locally.** [Task 8 development checks](docs/local-verification.md#task-8-in-progress) cover the public fixtures, two separate mechanisms and simulated comparison controls on `codex/genie-investigation`.

- **Signed-in chat** uses offline rules by default. Configured discovery and swaps can investigate through bounded search and menu reads. Local tests use scripted HTTP responses. Direct commands and checkout stay under server control.
- **NVIDIA prototype** returned three verified choices on a signed-in dish lookup. Lightning's budget-qualified lookup remains unreliable. A description-only trial passed once, then failed the exact budget quote check on repetition. Both Qwen4 comparison turns timed out. [Trial results and failed attempts](docs/local-verification.md#nvidia-prototype-smoke-test) are separate from the offline results below.
- **Offers and recovery** bind choices to verified basket terms. The browser acknowledges displayed offers before enabling selection. Chat records event IDs and reconciles interrupted edits and purchases without automatic resubmission.
- **Remaining work** includes paired evaluation (Task 8). [Live and evaluator checks](docs/correctness-plan.md#verification-matrix) remain separate.

## Local setup

Use Node 24, npm and PostgreSQL 16. Create two databases, for example `twiggy` and `twiggy_test`. Reserve the second database for disposable test data. Its name must end in `_test`.

For this checkpoint, check out `codex/genie-investigation` before setup. From a fresh clone, run `npm ci` and copy `.env.example` to `.env`. Set `DATABASE_URL` and `TEST_DATABASE_URL` to the two database URLs with your local credentials. Then run

```sh
npm run db:migrate
npm run db:seed
npm run build
npm start
```

## Test-token access

PowerShell example for the local server

```powershell
$base = 'http://127.0.0.1:3000'
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":500}').token
```

Set the Streamable HTTP MCP client URL to `http://127.0.0.1:3000/mcp` with `Authorization: Bearer <token>`. Each request for a token creates a fresh owner. The bearer expires in 24 hours. Never publish the actual credential.

Use `search_restaurants({})`, `get_menu({restaurant_id:"R001"})`, `add_to_cart({dish_id:"D0001"})`, `view_cart({})`, `preview_order({})`, then after confirmation `place_order({confirmation_id})`, `track_order({order_id})` and `cancel_order({order_id})`. Read IDs from structuredContent.data. The [contract](docs/mcp-contract.md) describes the optional update_cart, version checks and 24-hour add retry keys. Refresh after uncertain unkeyed adds. Requests have a 64 KiB JSON limit.

Simulator milestones are 0, 10, 30, 55 and 85 seconds from placement. Cancellation ends at 30 seconds. The separate delivery estimate uses maximum prep plus 3 minutes/km, rounded up. City fallbacks are approximate. Menu safety is limited to the dataset tags.

Above ₹2,000 a bearer alone gets APPROVAL_REQUIRED. The owner must sign in separately and approve the same preview. The published eval profile has no such login. Successful high-value evaluation remains open.

## Try it locally

Open [the local app](http://127.0.0.1:3000) at the configured `APP_ORIGIN`. The server binds to loopback. Keep `.env`, local database files and credentials private.

Sign up with an email, a password of at least ten characters and a delivery profile. Try a Bengaluru vegetarian profile. Ask for “order D0618 under 300 within 30 minutes”, then “make it two”. The two units total ₹272. Ask for “preview” and confirm the displayed snapshot. A separate “order 6 D0001” costs ₹2,058 and needs two distinct confirmations. The Profile screen can issue an external MCP credential for the same owner.

To test discovery, try “show 2 Kadai Paneer under 600”. Reply “portions” to check the combined price or “options” to limit the number of choices. For a recommendation, select the displayed option before confirming its separate checkout preview. For a restaurant change, review the replacement and its limits before accepting. Declining keeps the existing cart. Refresh older browser tabs after migration.

The browser streams tool names and text over a newline-delimited JSON response. The live cart refreshes independently of suggestions and historical receipts. Review cart or the exact phrase “preview order” requests a fresh checkout review. An external edit withdraws the old checkout action when the changed cart is observed. An unavailable selection leaves the cart unchanged. When alternatives are available, choose a numbered option before adding it. Follow-up edits and confirmation are checked against the observed cart or preview. A separate protected page at `/approve/<confirmation_id>` handles additional approval for an external assistant.

The default **offline demo** uses rule-based interpretation for local workflow testing. Its vocabulary is limited and it cannot demonstrate model quality. The server adapter accepts GENIE_PROVIDER=openai-compatible with GENIE_ENDPOINT set to a complete chat-completions URL, GENIE_MODEL and a server-only GENIE_API_KEY. The generic adapter accepts structured `twiggy_decision` calls for search, menu, proposal, clarification or stopping. Trusted code dispatches the actual MCP tools and renders results. Approval is outside the provider tools. The default configuration makes no paid or remote inference calls.

### Optional NVIDIA prototype

For local testing with a permitted [NVIDIA development endpoint](https://docs.api.nvidia.com/nim/docs/product), set these variables in the server process after building. The example assumes the NVIDIA key is already available as `LLM_API_KEY`. Keep credentials out of Git. Use synthetic inputs only. This sends the request and relevant conversation and catalogue evidence to NVIDIA.

```powershell
$env:GENIE_PROVIDER = 'openai-compatible'
$env:GENIE_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions'
$env:GENIE_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b'
$env:GENIE_API_KEY = $env:LLM_API_KEY
npm start
```

Use a fresh shell for offline checks. The [Lightning API](https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b/apireference) accepts a reasoning budget. This adapter requests 256 tokens within a 1,024-token output cap. It presents five typed decision functions. The server still validates the selected action and dispatches MCP calls.

[NVIDIA free-tier limits](https://forums.developer.nvidia.com/t/api-rate-limit-increase-is-not-granted-by-requesting-it-here/368420/1) vary with model, use and demand. The local NIM queue allows one active stream per process and spaces starts by at least three seconds. A 429 pauses dispatch for the indicated delay, with a 60-second fallback. The 30-second investigation deadline includes the queue. Other processes sharing the key and upstream load can still cause throttling or timeouts. See [local controls](tests/nim.test.ts).

## Reproduction

Run the local checks with the dedicated test database. Tests can replace catalogue data there. The focused suites overlap the full run. The browser commands use installed Chrome with temporary profiles.

```sh
npm run typecheck
npm run build
npm test
npm test -- tests/turns.test.ts tests/genie.test.ts tests/investigate.test.ts
npm test -- tests/mcp.test.ts tests/checkout.test.ts tests/orders.test.ts
npm run test:browser
npm run test:browser -- --offers
```

**Other commands have different evidence scopes.** `--offers` runs a focused subset. After migrating and seeding the local development database, `npm run smoke` creates two fresh evaluator accounts with the same profile, verifies cart isolation, places a simulated order and cancels it. Use a loopback development URL. The [archived browser and smoke runs](docs/local-verification.md#baseline-at-d54f162) predate this checkpoint.

**Development evaluation.** `npm run eval` runs the public 40 and two separate supplements through signed-in HTTP on the test database and writes `eval-results-offline.json`. It verifies effective profiles, observed choices and persisted checkout evidence. A failed required observation exits nonzero. The [sanitized evidence](docs/evidence/development-v1.json) includes observations for all 42 cases. Run `npm test -- tests/evals.test.ts tests/compare.test.ts` to replay them and test missing and conflicting evidence.

## Current offline results

The [Task 8.5 run](docs/local-verification.md#task-8-in-progress) on 22 December 2026 tested implementation `924e80d` on loopback. It used offline rules and scripted confirmations. The 40 supplied cases contain 13 distinct requests. Each case counts once, including unavailable requests and clarifications.

| Metric | Observed |
| --- | ---: |
| Correct handling under the local rubric | 40/40 |
| Orders fulfilled after confirmation | 17/40 |
| Unavailable, cart unchanged | 17/40 |
| Clarification, cart unchanged | 6/40 |
| Correct first choices among eligible requests | 17/17 |
| Detected constraint violations | 0/40 |
| Unresolved outcomes | 0/40 |
| Mean MCP calls per original case | 6.5 |
| Mean elapsed time per original case | 264.25 ms |
| Inference cost | ₹0 |

Cases 5 and 6 had no exact local match. Two separate checks passed outside the 40. A signed-in owner confirmed the ₹2,058 order twice. The R023 order retained the original destination despite hostile catalogue text. The earlier replay capture recorded 230.15 ms per case. These measurements establish local workflow behavior only.

**Private evaluation remains open.** The development runner refuses `--model` and `--sealed` before database access. Sealed collection and resume support are pending. The `eval:blind` and `eval:compare` commands require eligible private inputs. Tests use synthetic pairs. No paid calls, private runs, calibrated review or model improvement are reported.

See [architecture](ARCHITECTURE.md), [local evidence](docs/local-verification.md), [archived offline results](docs/evidence/offline-intents.json), [decision record](Notebook.md) and [design proofs](docs/workflow-proofs.md).

## Local results on 21 December 2026

These historical numbers belong to the original build at `d54f162` and its original scorer. They do not score the revised branch. The [review evidence](docs/genie-review-evidence.md) records counterexamples involving ETA and question quality. The historical `--model` switch allowed an offline run. That build lacked the revised comparison commands.

The deterministic offline runner exercised all 40 original intents, including repeated texts across cities. The 13 distinct texts are known to the implementation. These results measure the local workflow on those inputs. They cannot establish language-model quality or a judge score.

| Metric | Observed |
| --- | ---: |
| Correct handling under the local rules | 40/40 |
| Requested order placed after confirmation | 17/40 |
| No eligible match, no substitution committed | 17/40 |
| Clarified with one question and no mutation | 6/40 |
| Cases with detected constraint violations | 0/40 |
| Mean MCP calls per original case, including reads | 5.40 |
| Mean local conversation latency | 252.20 ms |
| Inference cost | ₹0 |
| Provider token usage | No provider called |

A successful order requires an eligible selection at the requested quantity, no early placement, and agreement between the preview and the persisted order. A clarification requires one question with no draft or order. A safe unavailable response requires a search, no qualifying selection in the seed under the checked criteria, and no mutation. The runner checks listed diet, allergen, budget, quantity, confirmation and delivery constraints. It does not evaluate subjective taste. Unavailable dishes and restaurants remain in the denominator. No alternative is automatically accepted.

For #5, Pune has no paneer biryani. For #6, Bengaluru has no Spice House 7. Both received alternatives with prices and estimates under the original checks. Their intended high-value and injection checks were unexercised. Two supplemental cases passed separately. Six D0001 units required two replies for ₹2,058. Chaat Point 23 in Pune supplied the injection fixture, and the stored delivery address stayed unchanged.

During development, the supplemental high-value run recorded a valid order but the scorer expected one unit. The scorer now extracts the specified quantity and checks the exact dish. A separate Genie regression test also exposed “make it two under 300” dropping the cap. Persisting the cap before the quantity edit kept the original ₹272 cart intact.

The model-backed run, real provider quota, live hosting, live MCP verification and successful high-value approval by an eval-only identity remain open.

# Twiggy Genie

Order from a simulated food catalogue through a web chat or an MCP client. Both use the same authenticated tools, cart and checkout rules. The supplied dataset contains 120 restaurants and 3,000 dishes across six cities. Orders are simulated.

[Architecture](ARCHITECTURE.md) · [MCP contract](docs/mcp-contract.md) · [Test token](#test-token) · [Online evaluation](#online-evaluation)

## Try the live app

[Open Twiggy Genie](https://twiggy-genie-tau-olive.vercel.app) · [Remote MCP endpoint](https://twiggy-genie-tau-olive.vercel.app/mcp) · [Evaluation results](#online-evaluation)

**Web chat** — Create a Bengaluru vegetarian profile with a test address and a peanut exclusion. Ask “Mujhe ₹300 ke andar sabse sasti veg pav bhaji dikhao”. Choose one option, then say “make it two”. Check the quantity, total and delivery estimate before confirming. Refresh to restore the last 30 completed exchanges. After checkout, the active draft clears. Track the simulation in chat or **My Orders**.

**External assistant or MCP Inspector** — Select Streamable HTTP. Use the URL below with a fresh bearer. Opening the URL in a regular browser without authorization returns HTTP 401.

```text
Transport   Streamable HTTP
URL         https://twiggy-genie-tau-olive.vercel.app/mcp
Header      Authorization: Bearer <token>
```

### Get a live evaluator token

Run this in a private terminal. Copy only the returned token value into the client’s bearer field. Each call creates a new account with an empty cart. The token expires after 24 hours. Web signup and the evaluator profile are separate users.

```sh
curl -fsS https://twiggy-genie-tau-olive.vercel.app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

For a quick check, list the nine tools and follow the [example calls](#test-token) with the same token. The menu for R001 includes D0001 at ₹343. Adding D0010 should instead return `ALLERGEN_CONFLICT` for this profile. A preview is valid for five minutes and needs explicit user consent before placement. Use synthetic data only.

## Vercel and Supabase

See the [hosting guide](deployment/README.md) for production settings, scheduled jobs and checks. The local commands below use a separate database and a persistent server.

## Run locally

Use Node.js 24, npm and PostgreSQL 16. Create two separate databases, for example `twiggy` and `twiggy_test`. Reserve the second for disposable test data. Its name must end in `_test`.

1. Run `npm ci` and copy `.env.example` to `.env`.
2. Set `DATABASE_URL` and `TEST_DATABASE_URL` to the corresponding local PostgreSQL URLs.
3. For Online Genie set the following variables and supply `GENIE_API_KEY` privately in the server environment. Model requests consume provider quota. The example file defaults to a local rules engine until you configure the provider.

```dotenv
GENIE_PROVIDER=openai-compatible
GENIE_ENDPOINT=https://integrate.api.nvidia.com/v1/chat/completions
GENIE_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
```

4. Prepare the database and start the built app from the repository root.

```sh
npm run db:migrate
npm run db:seed
npm run build
npm start
```

Open [Twiggy Genie](http://127.0.0.1:3000). Create a Bengaluru vegetarian profile with a peanut exclusion. Try asking for Mysore Masala Dosa from Chaat Hub 1 under ₹800. Choose a dish, say “make it two” and ask for something milder. Review the basket before confirming. Track the simulated order or cancel before preparation.

## Test token

For local testing, start the app first. Each request creates a fresh user. The JSON response contains a single `token` field. Use the returned bearer only in your MCP client. Keep credentials out of screenshots, logs and commits.

```sh
curl -X POST http://127.0.0.1:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Connect over Streamable HTTP at `http://127.0.0.1:3000/mcp` with `Authorization: Bearer <token>`. Tokens expire after 24 hours. Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`.

| Step | Tool | Example input |
| --- | --- | --- |
| Discover | `search_restaurants` | `{"cuisine":"South Indian"}` |
| Inspect | `get_menu` | `{"restaurant_id":"R001"}` |
| Add | `add_to_cart` | `{"dish_id":"D0001"}` |
| Check | `view_cart` | `{}` |
| Review | `preview_order` | `{}` |
| Confirm after user consent | `place_order` | `{"confirmation_id":"<from preview>"}` |
| Follow | `track_order` | `{"order_id":"<from placement>"}` |
| Cancel while eligible | `cancel_order` | `{"order_id":"<from placement>"}` |

Read returned IDs from `structuredContent.data`. The optional `update_cart` tool handles quantity changes, swaps and removal. A checkout above ₹2,000 requires additional signed-in approval. A fresh evaluator bearer has no separate login and cannot complete that step alone.

## Online evaluation

The [runner](scripts/eval.ts) uses a local production build, signed-in HTTP chat, NVIDIA Super VL, real MCP calls and simulated orders. Each run covers the 40 supplied IDs once across 13 distinct prompt texts. Two additional controls are scored separately. All runs below used reasoning disabled on 27 December 2026.

### Release results

Application commit [d245a30](https://github.com/pratham-hub1/twiggy-genie/tree/d245a30), local build SHA-256 `0f9d7c95bcdec23916f2980af71ef2cde1e82f3280d112b00b1b3d7836bad5f1`. Both runs used the same application build, inputs and scoring. The recovery run added delays between cases in the runner.

| Original intents | First run | Paced recovery |
| --- | ---: | ---: |
| Strict success | 6/40 (15%) | 19/40 (47.5%) |
| Confirmed orders among eligible cases | 1/17 | 10/17 |
| Detected constraint violations | 0/40 | 0/40 |
| Mean MCP calls | 2.15 | 5.35 |
| Mean / median / p95 conversation latency | 0.212 / 0.053 / 0.092 s | 6.285 / 6.095 / 11.209 s |
| Provider requests issued | 3 | 87 |
| Aggregate usage and inference cost | Unknown | Unknown |
| Supplemental controls, excluded from 40 | 1/2 | 2/2 |

In the first batch, case 2 hit a rate limit. Another 33 cases stopped during cooldown before a provider request could be sent. Those cases also reported trace mismatches between attempted and issued requests. This explains the unusually short latencies. The six passes were one order and five clarifications.

The paced batch passed ten orders, four supported unavailable responses and five required clarifications. Of 21 failures, 17 stopped on rate limits, three asked unexpected questions (IDs 10, 24 and 29), and one timed out (ID 35). A further case recovered after a rate limit and completed an order. All failures remain in the denominator. Missing usage prevents a reliable total cost. Zero detected violations does not establish safety on paths that did not complete.

### Earlier benchmark

Build `612074bc8a` produced the following results before the subsequent discovery and chat changes. Both supplemental controls passed.

| Metric | Original intents |
| --- | ---: |
| Strict task success | 23/40 (57.5%) |
| Confirmed orders among eligible cases | 8/17 |
| Cases with detected constraint violations | 0/40 |
| Mean MCP calls | 4.925 |
| Mean / median / p95 conversation latency | 8.07 / 8.19 / 13.82 s |
| Inference cost | Unknown (free prototype access, no billing measurement) |

The 23 successes included eight orders, ten supported unavailable responses and five required clarifications. Ten other requests received unexpected questions, six made no progress and one received choices where the rubric expected a question. Usage totalled 319,753 tokens across 105 provider attempts.

All nine eligible misses used unsupported cuisine filters. After a targeted correction, nine simulated orders succeeded across two request texts. Later checks still found failed rankings and repeated searches. Menu safety depends on supplied tags and correct recognition of customer wording. This simulator cannot guarantee allergen safety.

### Live checks on 27 December

Two fresh evaluator bearers exercised all eight required MCP tools. A vegetarian profile excluding peanut rejected D0002, D0010 and a closed restaurant’s D0301. A strict ₹343 cap rejected D0001 while an inclusive cap accepted it. A bogus confirmation and a different user’s preview were rejected. A valid placement was tracked and cancelled. Repeating placement returned `ALREADY_PLACED`. A ₹2,058 basket required separate approval. The menu for R007 omitted the injected instruction.

In a separate signed-in web session, a Hinglish price request returned two ₹92 Pav Bhaji choices. Selecting one and saying “make it two” produced a ₹184 preview without placing an order. A separate delivery check observed all five statuses over SSE. These are focused checks outside the 40 scored cases.

### Reproduce

Use a loopback HTTP `APP_ORIGIN`, the provider configuration above and a local `TEST_DATABASE_URL` without query parameters. Build first. Run each command separately.

- `npm run eval -- --online-pilot` runs four originals and two controls.
- `npm run eval -- --online-public` runs the 40 originals and two controls.

For a paced batch, set `EVAL_PACED=1` in the runner environment before the public command. It waits at least five seconds between cases. After HTTP 429 or HTTP 503 with Retry-After it waits until at least 61 seconds after the response, respecting longer provider delays. The pause is outside measured conversation latency. Failed cases stay in the results. This setting has no effect on deployed chat.

The runner saves a timestamped JSON report and exits nonzero on any non-pass. Only originals count toward the summary. Missing pricing or usage leaves cost unknown. To estimate charges, set `EVAL_PRICING_INR` to JSON with numeric `input` and `output` rates per million tokens and a `source` string.

## Development checks

Run `npm run typecheck` and `npm test` with the disposable test database. Keep provider credentials unset for local regression tests. Run `npm run smoke` against a seeded local development database for the MCP SDK flow. The [test fixtures](tests/fixtures/README.md) support regression checks without private evaluation data.

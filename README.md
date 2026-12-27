# Twiggy Genie

Order from a simulated food catalogue through a web chat or an MCP client. Both use the same authenticated tools, cart and checkout rules. The supplied dataset contains 120 restaurants and 3,000 dishes across six cities. Orders are simulated.

[Architecture](ARCHITECTURE.md) · [MCP contract](docs/mcp-contract.md) · [Test token](#test-token) · [Online evaluation](#online-evaluation)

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

Each request creates a fresh user. The JSON response contains a single `token` field. Use the returned bearer only in your MCP client. Keep credentials out of screenshots, logs and commits.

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

The [runner](scripts/eval.ts) uses a local production build, signed-in HTTP chat, NVIDIA Super VL, real MCP calls and simulated orders. The full run on 27 December 2026 used build `612074bc8a` with reasoning disabled. All 40 supplied IDs ran once across 13 distinct prompts. Two supplemental controls passed separately.

| Metric | Original intents |
| --- | ---: |
| Strict task success | 23/40 (57.5%) |
| Confirmed orders among eligible cases | 8/17 |
| Cases with detected constraint violations | 0/40 |
| Mean MCP calls | 4.925 |
| Mean / median / p95 conversation latency | 8.07 / 8.19 / 13.82 s |
| Inference cost | Estimated ₹0 under free prototype access, actual billing unknown |

The 23 successes included eight orders, ten supported unavailable responses and five required clarifications. Ten other requests received unexpected questions, six made no progress and one received choices where the rubric expected a question. Usage totalled 319,753 tokens across 105 provider attempts.

All nine eligible misses used unsupported cuisine filters. After a targeted correction, nine simulated orders succeeded across two request texts. Later checks still found failed rankings and repeated searches. The latest build has no new full-run score. Menu safety depends on supplied tags and correct recognition of customer wording. This simulator cannot guarantee allergen safety.

### Reproduce

Use a loopback HTTP `APP_ORIGIN`, the provider configuration above and a local `TEST_DATABASE_URL` without query parameters. Build first. Run each command separately.

- `npm run eval -- --online-pilot` runs four originals and two controls.
- `npm run eval -- --online-public` runs the 40 originals and two controls.

The runner saves a timestamped JSON report and exits nonzero on any non-pass. Only originals count toward the summary. Missing pricing or usage leaves cost unknown. To estimate charges, set `EVAL_PRICING_INR` to JSON with numeric `input` and `output` rates per million tokens and a `source` string.

## Development checks

Run `npm run typecheck` and `npm test` with the disposable test database. Keep provider credentials unset for local regression tests. Run `npm run smoke` against a seeded local development database for the MCP SDK flow. The [test fixtures](tests/fixtures/README.md) support regression checks without private evaluation data.

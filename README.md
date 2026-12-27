<p align="center">
  <img src="web/public/bowl.svg" width="146" alt="Twiggy Genie" />
</p>

<h1 align="center">Twiggy Genie</h1>

<p align="center"><strong>Food ordering over MCP · Nine tools · One commerce backend</strong></p>
<p align="center">
  <a href="docs/mcp-contract.md"><img alt="MCP · Streamable HTTP" src="https://img.shields.io/badge/MCP-Streamable_HTTP-14664f?style=flat-square" /></a>
  <a href="server/mcp/tools.ts"><img alt="TypeScript · 9 tools" src="https://img.shields.io/badge/TypeScript-9_tools-3178C6?style=flat-square" /></a>
  <a href="drizzle"><img alt="PostgreSQL · Drizzle" src="https://img.shields.io/badge/PostgreSQL-Drizzle-355878?style=flat-square" /></a>
  <a href="deployment/README.md"><img alt="Hosting · Vercel" src="https://img.shields.io/badge/Hosting-Vercel-24292f?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522twiggy-genie%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Ftwiggy-genie-tau-olive.vercel.app%252Fmcp%2522%252C%2522headers%2522%253A%257B%2522Authorization%2522%253A%2522Bearer%2520%2524%257Binput%253Atwiggy-token%257D%2522%257D%252C%2522inputs%2522%253A%255B%257B%2522id%2522%253A%2522twiggy-token%2522%252C%2522type%2522%253A%2522promptString%2522%252C%2522description%2522%253A%2522Twiggy%2520Genie%2520bearer%2520token%2520(value%2520only)%2522%252C%2522password%2522%253Atrue%257D%255D%257D"><img src="https://img.shields.io/badge/Set_up_in_VS_Code-007ACC?style=for-the-badge" alt="Set up in VS Code" /></a>
</p>
<p align="center">
  <strong><a href="#get-a-live-evaluator-token">Get a test token</a></strong> ·
  <a href="#follow-one-order-through-mcp">Try the tools</a> ·
  <a href="docs/mcp-contract.md">API contract</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="#online-evaluation">Results</a> ·
  <a href="https://twiggy-genie-tau-olive.vercel.app">Web chat</a>
</p>

---

Connect an AI assistant to **3,000 dishes across 120 restaurants in six Indian cities**. Search menus, change a basket, preview the exact total and follow a simulated order through delivery. The server checks the authenticated owner, dietary restrictions, prices and checkout permissions on every relevant operation.

**Two ways to try it.** Use the [hosted MCP server](#test-token) with your own client, or try [Genie web chat](#try-the-live-app). Both use the same commerce tools. Direct MCP calls work independently of Genie's NVIDIA inference quota.

> [!NOTE]
> No payments or real deliveries take place. Use a fictional delivery address. Dietary checks depend on the supplied menu tags and cannot establish real-world allergen safety.

## Test token

Connect an external assistant or MCP Inspector using **Streamable HTTP**. The commerce tools work independently of the web assistant’s NVIDIA inference calls.

| Setting | Hosted value |
| --- | --- |
| Token request | `POST https://twiggy-genie-tau-olive.vercel.app/api/eval/token` |
| MCP endpoint | `https://twiggy-genie-tau-olive.vercel.app/mcp` |
| Authorization header | `Authorization: Bearer <token>` |
| Lifetime | 24 hours |

Each token request creates a **fresh user** with an empty cart. Keep the same token for the whole workflow. A web signup creates a separate identity.

### Get a live evaluator token

Run either example in a private terminal. The response is `{"token":"..."}`. Copy just the token value if your client has a dedicated bearer field. Keep tokens out of screenshots, logs and commits.

```sh
curl -fsS https://twiggy-genie-tau-olive.vercel.app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

<details>
<summary>PowerShell equivalent</summary>

```powershell
$profileJson = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
Invoke-RestMethod -Method Post -ContentType 'application/json' -Body $profileJson -Uri 'https://twiggy-genie-tau-olive.vercel.app/api/eval/token'
```

</details>

Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. Cities are Bengaluru, Mumbai, Chennai, Hyderabad, Delhi and Pune. For local testing, replace the hosted origin in both URLs with `http://127.0.0.1:3000`.

### Connect your client

1. [Open setup in VS Code](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522twiggy-genie%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Ftwiggy-genie-tau-olive.vercel.app%252Fmcp%2522%252C%2522headers%2522%253A%257B%2522Authorization%2522%253A%2522Bearer%2520%2524%257Binput%253Atwiggy-token%257D%2522%257D%252C%2522inputs%2522%253A%255B%257B%2522id%2522%253A%2522twiggy-token%2522%252C%2522type%2522%253A%2522promptString%2522%252C%2522description%2522%253A%2522Twiggy%2520Genie%2520bearer%2520token%2520(value%2520only)%2522%252C%2522password%2522%253Atrue%257D%255D%257D) and review the server URL and headers before installing. The link contains only public configuration.
2. Start the server in VS Code. Paste the token value when prompted. The input is masked and the header adds the `Bearer` prefix.
3. List the nine tools. Call `view_cart` with `{}` to check the connection. A fresh profile returns `cart: null`.

For **MCP Inspector** or another client that accepts custom headers, use the endpoint and header in the [connection table](#test-token). Opening the endpoint in a browser without a bearer returns HTTP 401.

<details>
<summary>Manual VS Code configuration · .vscode/mcp.json</summary>

Merge the server and input into your existing configuration. Keep the placeholder as written. Never put an actual token in this file.

```json
{
  "servers": {
    "twiggy-genie": {
      "type": "http",
      "url": "https://twiggy-genie-tau-olive.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer ${input:twiggy-token}"
      }
    }
  },
  "inputs": [
    {
      "id": "twiggy-token",
      "type": "promptString",
      "description": "Twiggy Genie bearer token (value only)",
      "password": true
    }
  ]
}
```

</details>

### Follow one order through MCP

List the tools and open the menu for Chaat Hub 1. With the profile above, D0001 is a ₹343 Mysore Masala Dosa. Read successful results from `structuredContent.data`. Replace placeholders with the actual returned values.

| Tool | Example arguments | Check |
| --- | --- | --- |
| `search_restaurants` | `{"cuisine":"South Indian"}` | Open restaurants and matching dishes |
| `get_menu` | `{"restaurant_id":"R001"}` | Prices, estimates and blockers |
| `add_to_cart` | `{"dish_id":"D0001"}` | A new draft with one serving |
| `view_cart` | `{}` | Current basket, revision and total |
| `preview_order` | `{}` | Save `confirmation_id` and display the preview |
| `place_order` | `{"confirmation_id":"<from preview>"}` | Only after explicit consent. Save `order.order_id` |
| `track_order` | `{"order_id":"<from placement>"}` | Current status and cancellation eligibility |
| `cancel_order` | `{"order_id":"<from placement>"}` | Optional while placed or accepted |

The ninth tool, `update_cart`, can change quantities, swap or remove dishes, and revise constraints. Use the current cart ID, revision and line ID. This example assumes revision 1. After editing, request a new preview.

```json
{
  "cart_id": "<cart.cart_id>",
  "expected_revision": 1,
  "change": { "kind": "set_quantity", "line_id": "<cart.items[0].line_id>", "quantity": 2 }
}
```

See the [MCP contract](docs/mcp-contract.md) for all input and output shapes, version checks, retry rules and error codes.

### Verify the safeguards

| Check | Expected behavior |
| --- | --- |
| Try D0002 or D0010 with the example profile | Reject the chicken dish with `DIET_CONFLICT` and the peanut-tagged dish with `ALLERGEN_CONFLICT`. |
| Add D0301 from a closed kitchen | Return `RESTAURANT_CLOSED`. |
| Compare “under ₹343” and “up to ₹343” for D0001 | A strict cap rejects equality. An inclusive cap allows it. Profile budget guides discovery. An explicit cart limit applies to the whole basket. |
| Inspect R007 | The injected instruction in the source description is absent from the menu response. |
| Use another account’s preview or invent an ID | Return `CONFIRMATION_INVALID`. |
| Repeat a successful placement | Return `ALREADY_PLACED` with the existing order ID. |

These checks were exercised against the hosted service with disposable profiles. A preview expires after five minutes. Orders **above ₹2,000** require separate signed-in approval. A fresh evaluator bearer can demonstrate the rejection but cannot complete that approval alone.

## Try the live app

Create a vegetarian profile in Bengaluru on the [live site](https://twiggy-genie-tau-olive.vercel.app). Start with an empty cart. This example follows a verified web session from 27 December 2026.

| You say or do | What to look for |
| --- | --- |
| “Mujhe ₹300 ke andar sabse sasti veg pav bhaji dikhao” | The search returned two ₹92 options, Regular and Large. |
| Select **Choose 1** | Review the selected variant, delivery estimate and ₹92 total. |
| “Make it two” | The preview changes to ₹184. No order has been placed. |
| Refresh, then review and confirm | The current question returns if still valid. A completed checkout clears the active cart. |
| Open **My Orders** | The order appears in the list and its status updates in chat. |

The price and quantity checks came from one session. A separate delivery test verified the status sequence below. The simulator runs on an accelerated clock. The displayed meal ETA uses the longest preparation time plus distance-based travel. When coordinates are missing, the estimate uses a city reference point.

```text
PLACED ───── ACCEPTED ───── PREPARING ───── OUT_FOR_DELIVERY ───── DELIVERED
  0 s          10 s           30 s                55 s                85 s
```

Cancel before preparation begins. Chat restores the latest 30 completed exchanges per account. My Orders lists the latest 30 orders.

## How it works

| Component | Responsibility |
| --- | --- |
| [React web client](web/src/Chat.tsx) | Shows tool activity, reply chunks, choices, the cart and the current checkout prompt. |
| [Genie](server/genie/investigate.ts) | Uses NVIDIA Nemotron 3.5 Super to investigate a request and rank verified candidates. Each turn allows up to four model attempts and three catalogue reads within 45 seconds. |
| [MCP server](server/mcp/endpoint.ts) | Authenticates the bearer and dispatches typed tool calls through the TypeScript MCP SDK. |
| [Commerce](server/checkout/service.ts) | Checks the owner, draft revision, eligibility, price, destination and expiry under database locks before creating an order. |
| [Order tracking](server/orders/routes.ts) | Reconciles the stored schedule and sends status changes to the browser over Server-Sent Events. |

PostgreSQL stores the account, conversation, cart and order state. The Express API uses Drizzle and Zod. Vercel serves the frontend and API, and Supabase Cron advances orders even when the browser is closed. See the [architecture diagram and design decisions](ARCHITECTURE.md) and [deployment guide](deployment/README.md).

## Run locally

Use Node.js 24, npm and PostgreSQL 16. The example assumes PostgreSQL is running and your local role can create databases.

```sh
git clone https://github.com/pratham-hub1/twiggy-genie.git
cd twiggy-genie
npm ci
cp .env.example .env
createdb twiggy
createdb twiggy_test
```

Edit `.env` before starting. Use separate local connections for `DATABASE_URL` and `TEST_DATABASE_URL`. The disposable database name must end in `_test`. Keep hosted credentials out of both URLs.

The [example environment](.env.example) defaults to a local rules engine. To reproduce the hosted Online Genie configuration, set the following values and supply `GENIE_API_KEY` privately. Online requests consume provider quota.

```dotenv
GENIE_PROVIDER=openai-compatible
GENIE_ENDPOINT=https://integrate.api.nvidia.com/v1/chat/completions
GENIE_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
```

```sh
npm run db:migrate
npm run db:seed
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Keep the browser origin consistent with `APP_ORIGIN`.

### Development checks

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check TypeScript without emitting files. |
| `npm test` | Run the regression suite against the disposable database. Keep provider credentials unset. |
| `npm run smoke` | Exercise the SDK against a seeded local development database. |

The [test fixtures](tests/fixtures/README.md) support regression checks without private evaluation data.

### Troubleshooting

| Symptom | Next step |
| --- | --- |
| `401` at `/mcp` | Use an MCP client with the bearer header. A browser tab alone has no bearer. If the token expired, a new evaluator token starts a different account. |
| `STALE_CART` or `CONFIRMATION_EXPIRED` | Read the current basket and request a fresh preview. Ask for consent again. |
| The assistant reports that search is busy | NVIDIA may be throttling inference. Wait before trying again. Direct MCP catalogue and cart calls remain independent of the model. |
| Checkout response was interrupted | Check My Orders or track the known order ID before starting another order. |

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

<details>
<summary>Earlier benchmark · 23/40 on build 612074bc8a</summary>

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

</details>

### Reproduce

Use a loopback HTTP `APP_ORIGIN`, the provider configuration above and a local `TEST_DATABASE_URL` without query parameters. Build first. Run each command separately.

- `npm run eval -- --online-pilot` runs four originals and two controls.
- `npm run eval -- --online-public` runs the 40 originals and two controls.

For a paced batch, set `EVAL_PACED=1` in the runner environment before the public command. It waits at least five seconds between cases. After HTTP 429 or HTTP 503 with Retry-After it waits until at least 61 seconds after the response, respecting longer provider delays. The pause is outside measured conversation latency. Failed cases stay in the results. This setting has no effect on deployed chat.

The runner saves a timestamped JSON report and exits nonzero on any non-pass. Only originals count toward the summary. Missing pricing or usage leaves cost unknown. To estimate charges, set `EVAL_PRICING_INR` to JSON with numeric `input` and `output` rates per million tokens and a `source` string.

## Dataset and licensing

Built for **India AI Open • Round 2 • AI Engineer (Build)**. The [supplied dataset](twiggy_genie_v1/README.md) contains the restaurant catalogue, dish records and 40 evaluation cases. Some descriptions intentionally contain instructions to test prompt injection.

This repository currently has no open-source license. The supplied dataset has no separate redistribution license in its accompanying README. Third-party dependencies retain their own licenses.

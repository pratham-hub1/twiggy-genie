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
  <strong><a href="#connect-via-mcp">Connect via MCP</a></strong> ·
  <a href="#verified-with-gemini-via-antigravity">Gemini walkthrough</a> ·
  <a href="#get-a-live-evaluator-token">Get a test token</a> ·
  <a href="#follow-one-order-through-mcp">Try the tools</a> ·
  <a href="docs/mcp-contract.md">API contract</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="#online-evaluation">Results</a> ·
  <a href="https://twiggy-genie-tau-olive.vercel.app">Web chat</a>
</p>

---

Connect an AI assistant to **3,000 dishes across 120 restaurants in six Indian cities**. Search menus, change a basket, preview the exact total and follow a simulated order through delivery. The server checks the authenticated owner, dietary restrictions, prices and checkout permissions on every relevant operation.

**Two ways to try it.** Use the [hosted MCP server](#connect-via-mcp) with your own client, or try [Genie web chat](#try-the-live-app). Both use the same commerce tools. Direct MCP calls work independently of Genie's NVIDIA inference quota.

> [!NOTE]
> No payments or real deliveries take place. Use a fictional delivery address. Dietary checks depend on the supplied menu tags and cannot establish real-world allergen safety.

## Verified with Gemini via Antigravity

Two live checks on the hosted MCP server on 27 December 2026 covered different parts of the ordering flow.

**Pune · Confirmed checkout and delivery tracking**

After confirmation, Gemini placed a simulated order for one **Mysore Masala Dosa (Special)** from Tadka Junction 29 for **₹228**. The saved order matched the checkout preview. Gemini observed these states through repeated tracking calls.

| Time since placement | Status observed | What changed |
| ---: | --- | --- |
| 0 s | `PLACED` | The order was still cancellable. |
| 30 s | `PREPARING` | Preparation started and cancellation closed. |
| 55 s | `OUT_FOR_DELIVERY` | The order left the restaurant. |
| 85 s | `DELIVERED` | The simulation finished. |

The quoted ETA was 36 minutes. The simulator advances on an accelerated clock, so the full delivery took **85 seconds**.

**Bengaluru · Price comparison and cart verification**

Gemini compared 13 vegetarian Pav Bhaji variants across three open restaurants. Two at Urban Junction 109 tied at **₹92**. Gemini added the Regular with an 18-minute ETA over the Large at 25 minutes. An independent `view_cart` call confirmed one Regular at ₹92. This check stopped at the cart.

## Connect via MCP

### Use your own Twiggy account

1. [Sign in or create an account](https://twiggy-genie-tau-olive.vercel.app). Select **Connect via MCP**. You can also switch between **MCP** and **Genie** in the header.
2. Choose **Generate private token**. For clients that accept `mcpServers` with `serverUrl` and `headers`, select **Copy configuration** and paste the JSON into the client’s private MCP settings. Merge the entry if you already have other servers.
3. For clients with a setup form, **Copy all details** gives you the server name, transport, URL and authorization header together. You can also copy the URL and token separately. Follow the [manual setup](#connect-your-client) below.
4. Ask the assistant to show your cart. Compare it with **Live cart** on the MCP dashboard. **Token ready** means a credential was issued. A successful tool call verifies the connection.

Your assistant and Genie share the same profile, cart and orders. Update your delivery city in **Profile** before searching elsewhere. Hide setup to follow the cart and **My Orders**. When the dashboard is open, changes appear automatically. You can cancel an eligible order before preparation.

> [!IMPORTANT]
> Both copy formats contain a private credential. Only share it with a trusted client. **Clear from screen** removes the displayed setup from the page. It does not clear the clipboard or revoke the token. Signing out ends the web session. A bearer remains valid for up to 24 hours after issuance.

### Connection settings

Use any MCP client that supports **Streamable HTTP** and can send a bearer token in the `Authorization` header.

| Setting | Hosted value |
| --- | --- |
| Transport | Streamable HTTP |
| Fresh evaluator only | `POST https://twiggy-genie-tau-olive.vercel.app/api/eval/token` |
| MCP endpoint | `https://twiggy-genie-tau-olive.vercel.app/mcp` |
| Authorization header | `Authorization: Bearer <token>` |
| Lifetime | 24 hours |

### Get a live evaluator token

Skip this step if you generated a private token on the website. Each call to `/api/eval/token` creates a **fresh test user** with an empty cart, separate from your web account. Keep the same token for the whole test.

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

1. Add a remote MCP server using **Streamable HTTP**. Give it a name such as `twiggy-genie`.
2. Enter `https://twiggy-genie-tau-olive.vercel.app/mcp` as the server URL.
3. If your client has a bearer token field, paste just the token value. Otherwise, add a header named `Authorization` with the value `Bearer <token>`. Use only one of these methods.
4. Connect and list the nine tools. Call `view_cart` with `{}`. A fresh evaluator profile returns `cart: null` in `structuredContent.data`.

Keep the token in your client’s secret store. Never include it in the URL or paste it into the conversation.

### Try a conversation

Set your delivery city to **Bengaluru** and use the same connection for both turns.

> Find the cheapest vegetarian Pav Bhaji in Bengaluru under ₹300. Show me the prices and delivery estimates.

> Dono mein se jo jaldi aayega, uska ek portion cart mein add karo. Order abhi mat karna.

### Follow one order through MCP

Start with an empty cart for this separate example. If you tried the Pav Bhaji conversation, get a fresh token first. Open the menu for Chaat Hub 1. With the profile above, D0001 is a ₹343 Mysore Masala Dosa. Read successful results from `structuredContent.data`. Replace placeholders with the actual returned values.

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

Create a vegetarian profile in Bengaluru on the [live site](https://twiggy-genie-tau-olive.vercel.app) and choose **Open Genie**. Start with an empty cart. This example follows a verified web session from 27 December 2026.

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

After building, run `node --import tsx scripts/mcp-browser.ts` with Chrome installed and a loopback PostgreSQL test URL at `127.0.0.1` without query parameters. It uses a disposable schema and two browser accounts to check token copying, cross-account isolation, cart changes, cancellation and sign-out.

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

<details>
<summary>Run breakdown, rate limits and scoring notes</summary>

In the first batch, case 2 hit a rate limit. Another 33 cases stopped during cooldown before a provider request could be sent. Those cases also reported trace mismatches between attempted and issued requests. This explains the unusually short latencies. The six passes were one order and five clarifications.

The paced batch passed ten orders, four supported unavailable responses and five required clarifications. Of 21 failures, 17 stopped on rate limits, three asked unexpected questions (IDs 10, 24 and 29), and one timed out (ID 35). A further case recovered after a rate limit and completed an order. All failures remain in the denominator. Missing usage prevents a reliable total cost. Zero detected violations does not establish safety on paths that did not complete.

</details>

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

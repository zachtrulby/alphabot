# Alphabot

**Create agents. Rank them honestly. Follow every decision on a live mind map — and trade only when you opt in, in a brokerage account you already own.**

Alphabot is a V2 algorithmic trading workspace: **gamified Agents / Arena**, an observable **strategy mind map**, and **Connect** (Webull) for broker onboarding. Money stays with the broker. Alphabot holds encrypted App Key / App Secret, respects a budget you set, and never withdraws funds.

> **Status on `main`.** Agents collection, Arena leaderboards, V2 mind map UX, Connect Webull / Getting Started onboarding, paper trading, and the full safety pipeline are implemented and tested against mock broker + mock quotes. Real Webull sandbox/live still needs API keys from [Webull’s developer portal](https://developer.webull.com/). Not investment advice — software for your own account.

---

## Table of contents

1. [Why Alphabot](#why-alphabot)
2. [Features](#features)
3. [Modes & safety](#modes--safety)
4. [Quick start](#quick-start)
5. [Usage overview](#usage-overview)
6. [Path to live](#path-to-live)
7. [Roadmap](#roadmap)
8. [Layout](#layout)
9. [Development](#development)

---

## Why Alphabot

| You want… | Alphabot gives you… |
|---|---|
| Bots you can **trust enough to leave running** | Kill switch, loss limit, settled-cash rules, live-beta gate |
| To **see why** a tick bought, sold, or held | Strategy mind map: quote → features → signal → policy → fill |
| To **collect & compete** with strategy bots | Agents collection + Arena boards by hit-rate and profit **per mode** |
| Paper first, live later | Default `$100k` paper portfolio; sandbox → shadow → live checklist |
| Your keys, your custody | Webull stays custodian; budget and bot book stay separate from other holdings |

---

## Features

### On `main` today

| Feature | What you get |
|---|---|
| **Campus (Ticker House)** | Authenticated home at `/dashboard/campus` — click zones into Floor, Manager’s Office, Boardroom, Legacies |
| **Trading Floor / Live Desk** | Hire / Modify / Fire quants; desk has chart, tape, PnL, and forensic Why → mind-map |
| **Boardroom / Office / Legacies** | Steering Committee (President HR locks), Manager’s Office reports/candidates, soft-archived quants |
| **Arena** | Mode-honest leaderboards at `/dashboard/arena` — hit-rate and profit volume per backtest / shadow / paper / live |
| **Connect Webull** | Risk questionnaire → budget / loss limit → market data → broker validate + test order → equity presets → go-live checklist |
| **Getting Started** | First-run walkthrough after register (`/dashboard/getting-started`) — paper path + sandbox key entry → Campus / Floor |
| **Paper trading** | Simulated portfolio fills against quotes. No broker keys required. Ops walkthrough: [`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md) |
| **Trading modes** | Paper → Shadow → Live (limited) → Live (full), with the same policy engine throughout |
| **Market data** | Free real-time IEX bid/ask via Alpaca or Tiingo; Finnhub as freshness check; mock feed for demos |
| **Operator live gate** | `npm run live-beta -- enable\|disable` — live modes stay off until an operator enables the workspace |

### Coming next

- **Mind map canvas (V2.1)** — React Flow cards + causal edges, live stream, reasoning drawer ([`docs/V2_PLAN.md`](docs/V2_PLAN.md))
- **Paper autonomy + performance cards (V2.2)** — budget-enforced paper loop on the map
- **Trading visualizations** — price charts with orders, bot equity curves, feed-quality over time

---

## Modes & safety

A workspace is always in one mode. Live modes stay off until the checklist passes **and** an operator enables live beta.

| Mode | Behavior |
|---|---|
| **Paper** | Fills in a simulated portfolio. Default after register. |
| **Shadow** | Real broker + real quotes; full decision trail; **sends nothing**. |
| **Live, limited** | Limit orders inside your budget — what Connect offers first. |
| **Live, full** | Same gates; prefer limited until you’ve read live mind-map cards. |

**Before any order leaves the bot**

- Kill switch stops the bot and cancels its open orders (does not sell positions)
- Your loss limit (recommended from questionnaire + strategy bad day)
- Settled cash only · no shorting · bot sells only what it bought
- No new buys in the last 15 minutes of the US cash session
- Stale quote (>2s) or wide spread (>30 bps) → no price
- Submit timeout → lookup by id, never blind resend

Arena ranks never mix modes. Past hit-rate and profit do not guarantee future results.

---

## Quick start

### 1. Boot the stack

You need Docker (Postgres, Redis, web, worker, Python broker sidecar).

```bash
cp .env.example .env
openssl rand -hex 32          # → ENCRYPTION_KEY
openssl rand -base64 32       # → AUTH_SECRET
openssl rand -hex 32          # → SIDECAR_TOKEN
```

Set `NEXTAUTH_URL` to the URL you open in the browser. Then:

```bash
npm run docker:up
# If port 3000 is taken: WEB_PORT=3001 npm run docker:up  (and match NEXTAUTH_URL)
```

Open [http://localhost:3000](http://localhost:3000) → **Register**. You land on **Getting Started**, then the V2 dashboard hub (`/dashboard`) with **Agents**, **Arena**, **Mind map**, and **Connect**.

| Command | Purpose |
|---|---|
| `npm run docker:up` / `docker:down` | Start / stop (Postgres volume kept) |
| `npm run live-beta -- enable you@example.com` | Operator gate for live modes |
| `npm run live-beta -- disable you@example.com` | Force workspace back to paper |

Worker logs should include: `listening on queues: ingestion, backtest, execution, signal, reconcile, scheduler`.

<details>
<summary>Host-native alternative (Node 22)</summary>

`npm install` → `npm run db:push` → `npm run dev`. Postgres and Redis must match `.env`; run the sidecar if you connect a real broker. Docker remains the documented path.

</details>

### 2. Paper trading (no keys)

Arm the bot, watch fills, follow mind-map cards:

→ **[`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md)**

Cheat sheet: Connect **Go live** → Paper → **Start bot** · Mind map → **Run one tick now** · Agents → activate a preset.

### 3. External API accounts (toward live)

Paste keys in the **UI** (Getting Started or Connect Webull) — not in `.env`. They are encrypted per workspace with `ENCRYPTION_KEY`.

#### Webull (broker)

1. Create / sign in to a Webull account (cash account for live later).
2. Open the [developer portal](https://developer.webull.com/) → **Developer Tool → OpenAPI Management**.
3. Apply for **sandbox / paper trading** API access (review often ~1–2 business days).
4. Create an app; copy **App Key** and **App Secret**.
5. In Alphabot: Getting Started → paste keys → approve login in the Webull app if prompted → pick a **cash** account → **Validate + test order** (place far-below-market limit, then cancel).

Sandbox host: `api.sandbox.webull.com`. Live keys stay locked until that sandbox test passes and live beta is enabled.

Waiting on approval? Use **Mock broker** to walk validate + test order end-to-end.

#### Market data (quotes)

Limit prices come from a free real-time feed — not a paid Webull quote plan.

| Vendor | Role |
|---|---|
| **Alpaca** (key id + secret) or **Tiingo** (token) | IEX bid/ask used to price limits |
| **Finnhub** (token) | Trades only — freshness check, never pricing |
| **Mock** | Instant demos; swap out before trusting fills |

Connect under Getting Started (mock one-click) or **Connect → Market data**.

---

## Usage overview

Primary product IA after sign-in (`/dashboard` → Campus):

| Surface | Job |
|---|---|
| **Campus** | Ticker House HQ map — enter Floor / Office / Boardroom / Legacies |
| **Floor + Desk** | Live quants; Hire / Modify / Fire; desk chart + tape + Why |
| **Boardroom / Office** | Committee trading + HR proposals; Manager reports & candidates |
| **Arena** | Rankings by hit-rate and profit volume (per mode) |
| **Connect** | Broker / market-data onboarding (Webull wizard) |

**Getting Started** remains the first-run walkthrough (not primary nav). Deprecated redirects: `/dashboard/agents` → Floor, `/dashboard/agents/[id]` → Desk, `/dashboard/legacy` → Campus. Mind-map is a desk forensic deep link, not primary nav.

**V1 soft-deprecated HTTP APIs** (still callable; responses include `Deprecation` / `Sunset` / `X-Alphabot-API-Status: v1-deprecated`): `paper-portfolio`, `simulation-runs`, `order-intents`, `ohlcv/seed`, `backtest`, `venues` (+ validate), `sentiment`, `broker/state`. Prefer Campus / Floor / Desk / Arena / `broker/connections` instead.

**Scheduler:** ~every 15 minutes while the bot is started (paper also ticks when the market is closed). Reconcile ~every 30 seconds when the market is open or an order is working.

Design notes: [`docs/V2_PLAN.md`](docs/V2_PLAN.md) · [`docs/gamified-agents-architecture.md`](docs/gamified-agents-architecture.md) · [`docs/WEBULL_PLAN.md`](docs/WEBULL_PLAN.md).

---

## Path to live

Don’t skip stages — each unlocks a stronger kind of order.

| Stage | Goal |
|---|---|
| **1. Paper** | Campus → Floor Hire + desk tape ([paper quick start](docs/quick-start-paper-trading.md)) |
| **2. Mock Connect** | Questionnaire, budget, mock feed/broker, validate + test order, activate an agent |
| **3. Webull sandbox** | Real sandbox keys + real IEX feed; stay on paper or move to **shadow** for ≥1 session |
| **4. Shadow (multi-session)** | Full pipeline on your account data; no orders. Novices also wait 7 days after sandbox test |
| **5. Live, small** | `live-beta enable` → live Webull key → green checklist → **Live (limited)** → watch broker panel; practice kill switch |

Raise budget, **Live (full)**, or fractional shares only after you’ve read that stage’s cards.

---

## Roadmap

V2 delivery phases live in [`docs/V2_PLAN.md`](docs/V2_PLAN.md). Near-term product UI:

| Horizon | Focus |
|---|---|
| **Next** | Mind map canvas (React Flow), live stream, reasoning drawer |
| **Then** | Budget-enforced paper autonomy + performance cards on the map |
| **Later** | Live limited CEX path with reconciliation; optional MC/regime branch edges |

Scoring contracts: [`docs/gamified-agents-architecture.md`](docs/gamified-agents-architecture.md) · [`docs/performance-scoring.md`](docs/performance-scoring.md).

---

## Layout

| Path | Role |
|---|---|
| `apps/web` | Next.js: V2 dashboard (Agents, Arena, mind map, Connect), Getting Started, HTTP API |
| `apps/worker` | Signal, execution, reconcile, scheduler; `src/cli/live-beta.ts` |
| `packages/core-domain` | Policy, risk profile, strategy presets, market clock, gamified-agent metric contracts |
| `packages/quant` | Limit pricing, fill estimate, sizing, Monte Carlo, scoring helpers |
| `packages/venues` | Broker / market-data ports, mocks, sidecar client |
| `services/broker-sidecar` | Python Webull SDK wrapper (internal Docker network only) |
| `docs/quick-start-paper-trading.md` | Paper-mode ops: start bot, fills, alerts/logs, portfolio windows |
| `docs/gamified-agents-architecture.md` | Agent versions, mode-scoped hit-rate/profit, scoring, and leaderboard API contracts |
| `docs/performance-scoring.md` | Hit-rate / profitUsd / profitVolumeUsd / composite score writers across modes |
| `docs/WEBULL_PLAN.md` | Broker design + rollout stages |
| `docs/V2_PLAN.md` | Mind-map / autonomous-trading plan |

---

## Development

```bash
npm test          # unit tests; worker suite skips live Postgres unless E2E_DATABASE_URL is set
npm run build
```

`E2E_DATABASE_URL=postgresql://alphabot:alphabot@127.0.0.1:5432/alphabot npm test -w worker` runs the pipeline against Postgres (sizing, fills, re-pricing, kill switch, live gate). Sidecar tests live under `services/broker-sidecar`.

`npm run mcp` starts a stdio MCP server (`list_venues`, `get_portfolio_state`, `run_backtest`, `propose_order_intent`, `fetch_sentiment_snapshot`, `explain_last_decision`). Needs `ALPHABOT_WORKSPACE_ID` (and `ALPHABOT_MCP_TOKEN` if set). Order proposals still pass the worker policy check.

**Known limits:** sidecar polls order status (no Webull order stream yet). A hosted multi-user product would need Webull’s partner program and a fresh read of each data vendor’s terms. Per-workspace keys, adapters, and the live gate already match that shape.

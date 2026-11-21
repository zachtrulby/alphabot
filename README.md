# Alphabot

**Research a strategy. Watch every decision. Trade only when you opt in — in a brokerage account you already own.**

Alphabot is an algorithmic trading workspace for quants: run strategy bots at scale, follow each tick on a live mind map, and (after a readiness checklist) place policy-gated orders through **your** Webull cash account. Money stays with the broker. Alphabot holds encrypted App Key / App Secret, respects a budget you set, and never withdraws funds.

> **Status on `main`.** Paper trading, Getting Started / Webull walkthrough, Connect Webull wizard, V2 mind map UX, and the full safety pipeline are implemented and tested against mock broker + mock quotes. Real Webull sandbox/live still needs API keys from [Webull’s developer portal](https://developer.webull.com/). Not investment advice — software for your own account.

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
| Paper first, live later | Default `$100k` paper portfolio; sandbox → shadow → live checklist |
| Your keys, your custody | Webull stays custodian; budget and bot book stay separate from other holdings |

---

## Features

### On `main` today

| Feature | What you get |
|---|---|
| **Paper trading** | Simulated portfolio fills against quotes. No broker keys required. Ops walkthrough: [`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md) |
| **Getting Started** | In-app walkthrough after register (`/dashboard/getting-started`): workspace defaults, full **Webull sandbox** signup path, App Key / App Secret in the UI (encrypted per workspace) |
| **Connect Webull wizard** | Risk questionnaire → budget / loss limit → market data → broker validate + test order → equity presets → go-live checklist |
| **V2 strategy mind map** | Two-pane live decision chain (Market → … → Fill), stage chips, live fill strip, `+$notional` burst animations on new fills |
| **Trading modes** | Paper → Shadow → Live (limited) → Live (full), with the same policy engine throughout |
| **Market data** | Free real-time IEX bid/ask via Alpaca or Tiingo; Finnhub as freshness check; mock feed for demos |
| **Research loop** | Crypto + equity presets, synthetic OHLCV seeding, Monte Carlo backtest queue |
| **Operator live gate** | `npm run live-beta -- enable|disable` — live modes stay off until an operator enables the workspace |

### Coming next (product UI not shipped)

- **Gamified agents** — rank and improve strategy bots by **hit-rate** and **profit** across **backtest / shadow / paper / live**, with mode-honest scores (paper never looks like live). **On `main` now:** architecture doc + Zod API contracts + pure scoring helpers in `packages/core-domain` ([`docs/gamified-agents-architecture.md`](docs/gamified-agents-architecture.md)). **Not shipped yet:** leaderboards, agent collection UI, or live metric pipelines.
- **Trading visualizations** — price charts with orders, bot equity curves, feed-quality over time. Card timeline is live; charts are next. See [Roadmap](#roadmap).

---

## Modes & safety

A workspace is always in one mode. Live modes stay off until the checklist passes **and** an operator enables live beta.

| Mode | Behavior |
|---|---|
| **Paper** | Fills in a simulated portfolio. Default after register. |
| **Shadow** | Real broker + real quotes; full decision trail; **sends nothing**. |
| **Live, limited** | Limit orders inside your budget — what the wizard offers first. |
| **Live, full** | Same gates; prefer limited until you’ve read live mind-map cards. |

**Before any order leaves the bot**

- Kill switch stops the bot and cancels its open orders (does not sell positions)
- Your loss limit (recommended from questionnaire + strategy bad day)
- Settled cash only · no shorting · bot sells only what it bought
- No new buys in the last 15 minutes of the US cash session
- Stale quote (>2s) or wide spread (>30 bps) → no price
- Submit timeout → lookup by id, never blind resend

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

Open [http://localhost:3000](http://localhost:3000) → **Register**. You land on **Getting Started**, then the dashboard in **paper** mode (`$100,000` cash, Balanced crypto preset).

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

Arm the bot, watch fills, follow mind-map cards and portfolio windows:

→ **[`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md)**

Cheat sheet: wizard **Go live** → Paper → **Start bot** · Mind map → **Run one tick now** · Dashboard → **Test buy BTC/USDT ($250)**.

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

Connect under Getting Started (mock one-click) or **Connect Webull → Market data**.

In-app detail for the full signup + key paste path: **Dashboard → Getting Started**.

---

## Usage overview

| Surface | Job |
|---|---|
| **Dashboard** | Mode, kill switch, paper portfolio, research tools, order intents; broker panel when connected |
| **Getting Started** | First-run Webull sandbox + keys + mind-map orientation |
| **Connect Webull** | Full readiness wizard (risk → budget → data → broker → strategy → go live) |
| **Strategy mind map** | Per-symbol tick runs; live decision chain and fill theater |

**Scheduler:** ~every 15 minutes while the bot is started (paper also ticks when the market is closed). Reconcile ~every 30 seconds when the market is open or an order is working.

Design notes for the broker path: [`docs/WEBULL_PLAN.md`](docs/WEBULL_PLAN.md). Mind-map product direction: [`docs/V2_PLAN.md`](docs/V2_PLAN.md).

---

## Path to live

Don’t skip stages — each unlocks a stronger kind of order.

| Stage | Goal |
|---|---|
| **1. Paper** | Learn dashboard + mind map ([paper quick start](docs/quick-start-paper-trading.md)) |
| **2. Mock wizard** | Questionnaire, budget, mock feed/broker, validate + test order, activate an equity preset |
| **3. Webull sandbox** | Real sandbox keys + real IEX feed; stay on paper or move to **shadow** for ≥1 session |
| **4. Shadow (multi-session)** | Full pipeline on your account data; no orders. Novices also wait 7 days after sandbox test |
| **5. Live, small** | `live-beta enable` → live Webull key → green checklist → **Live (limited)** → watch broker panel; practice kill switch |

Raise budget, **Live (full)**, or fractional shares only after you’ve read that stage’s cards.

---

## Roadmap

### Trading visualizations

Today: numbers, tables, and the mind-map card timeline. Data for charts already exists (quotes, orders, fills, bot book, Monte Carlo). Next builds when the workflow above is in daily use:

| Horizon | Views |
|---|---|
| **Next** | Price + bot orders for one session/symbol · working-order panel · mind map as pan/zoom graph |
| **Then** | Bot equity / cash / positions · backtest equity curve · feed quality · fill-estimate calibration · shadow replay |
| **Later** | Bad-day MC distribution · multi-symbol day board · re-price ladder · preset compare |

No order-book heatmap or sub-second tape — free IEX + a 15-minute cycle don’t support them. Personal holdings stay separate from the bot book.

### Gamified agents

Architecture contracts are on `main` ([`docs/gamified-agents-architecture.md`](docs/gamified-agents-architecture.md) + `packages/core-domain` scoring helpers). Product UI (agent collection, arena / leaderboards, live metric pipelines) is still ahead. Treat strategy profiles as **agents** scored by hit-rate and profit **per mode** (backtest / shadow / paper / live). Mind map stays the “why”; arena / collection is the long game. Do not treat landing-page “rate performance objectively” copy as a shipped leaderboard.

---

## Layout

| Path | Role |
|---|---|
| `apps/web` | Next.js: dashboard, Getting Started, wizard, mind map, HTTP API |
| `apps/worker` | Signal, execution, reconcile, scheduler; `src/cli/live-beta.ts` |
| `packages/core-domain` | Policy, risk profile, strategy presets, market clock, gamified-agent metric contracts |
| `packages/quant` | Limit pricing, fill estimate, sizing, Monte Carlo |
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

# Alphabot

**Ticker House** — a virtual firm HQ where you manage algorithmic trading quants on a live floor, clear HR as Board President, and only send real orders when you opt in through a brokerage account you already own.

Alphabot is a paper-first algorithmic trading workspace. Money stays with the broker. Alphabot holds encrypted App Key / App Secret, respects a budget you set, and never withdraws funds.

> **Status on `main` (Phases 0–7).** Campus map, Trading Floor / Live Desk, Manager’s Office, Boardroom, Wall of Legacies, concurrent quants (≤20), Arena, Connect Webull, Getting Started, mind-map forensics, beta feedback inbox, and the full safety pipeline ship against mock broker + mock quotes. Real Webull sandbox/live still needs API keys from [Webull’s developer portal](https://developer.webull.com/). Not investment advice — software for your own account.

---

## Table of contents

1. [What it is](#what-it-is)
2. [Value prop](#value-prop)
3. [How to use the app](#how-to-use-the-app)
4. [Get started](#get-started)
5. [Modes & safety](#modes--safety)
6. [Path to live](#path-to-live)
7. [Layout & development](#layout--development)
8. [Docs that still apply](#docs-that-still-apply)

---

## What it is

Alphabot is a **sim trading firm** you operate from **Ticker House**: a kitschy HQ map into rooms where virtual bot pilots (quants) run rules-based strategies. You hire and manage them on paper, then graduate the same policy engine toward live brokerage execution when you choose.

Primary product home after sign-in is **Campus** (`/dashboard` → `/dashboard/campus`), not a collection hub or ops dashboard.

---

## Value prop

Play the **quantitative analytics trading manager** in paper mode: hire strategy quants, watch desks, and learn the firm’s rhythm without risking capital.

Switch to **live mode** to run the gambit of the trading floor as **floor manager** — executing your own algorithmic strategies as virtual bot pilots you manage — under kill switch, budget, and live-beta gates, in a brokerage account you already own.

You are also **Board President**: the steering board owns trading decisions; you alone clear Hire / Modify / Fire.

---

## How to use the app

### Campus map (home)

Authenticated home is the **Ticker House** campus map. Click brass plaques to enter:

| Room | Route | Job |
|---|---|---|
| **Trading Floor** | `/dashboard/floor` | Running quants · Hire / Modify / Fire · open a Live Desk |
| **Live Desk** | `/dashboard/floor/[id]` | One quant’s chart, tape, PnL, and Why → mind map |
| **Manager’s Office** | `/dashboard/floor/office` | Reports to the board · hiring candidates |
| **Boardroom** | `/dashboard/committee` | Steering Committee · trading evals · HR proposals |
| **Wall of Legacies** | `/dashboard/legacies` | Soft-archived (Fired) quants — recoverable |

Primary chrome: **Campus · Floor · Boardroom · Legacies · Arena · Connect**. Mind map is a desk forensic deep link, not a primary nav peer.

### Hire / Modify / Fire

| Verb | Meaning |
|---|---|
| **Hire** | Create (and optionally arm) a quant from preset, blank, or clone |
| **Modify** | Change contract — symbols, risk dials, publish/activate a version |
| **Fire** | Stop trading and soft-archive to the Wall of Legacies (recoverable) |

**President** may Hire / Modify / Fire directly from Floor or Desk at any time. The **board** may only **propose** HR; Fire proposals need a written rationale. You clear or reject before anything executes. Trading decisions (entries, sizing within policy) are board-owned and do not need President consensus.

**Concurrent ceiling:** up to **20** quants trading at once. Start / Hire paths block at the cap with clear UX.

### Supporting surfaces

| Surface | Job |
|---|---|
| **Arena** | Mode-honest leaderboards (hit-rate / profit volume per paper · shadow · live · …) |
| **Connect** | Webull wizard — risk, budget, market data, validate + test order, go-live checklist |
| **Mind map** | Forensic decision chain (Market → … → Fill); open from a Live Desk |
| **Getting Started** | First-run walkthrough after register (not primary nav) |
| **Beta feedback** | In-app form + President inbox (`/dashboard/feedback`) |

### Deprecated redirects

Old Agents / legacy URLs still resolve so bookmarks don’t break:

| Old URL | Redirects to |
|---|---|
| `/dashboard/agents` | Trading Floor |
| `/dashboard/agents/[id]` | Live Desk |
| `/dashboard/legacy` | Campus |

### V1 soft-deprecated HTTP APIs

Still callable for clients / MCP / scripts. Responses include `Deprecation`, `Sunset`, and `X-Alphabot-API-Status: v1-deprecated` (via `v1DeprecatedJson`). Prefer Campus / Floor / Desk / Arena / `broker/connections` instead.

- `GET /api/v1/paper-portfolio`
- `GET /api/v1/simulation-runs`
- `GET/POST /api/v1/order-intents`
- `POST /api/v1/ohlcv/seed`
- `POST /api/v1/backtest`
- `GET/POST /api/v1/venues` (+ `venues/[id]/validate`)
- `GET/POST /api/v1/sentiment`
- `GET /api/v1/broker/state`

---

## Get started

### 1. Boot with Docker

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

Open [http://localhost:3000](http://localhost:3000) → **Register**.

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

### 2. Register → Getting Started → Campus

1. **Register** → land on **Getting Started** (`/dashboard/getting-started`).
2. Finish or skip to **Campus**.
3. Enter the **Trading Floor** → **Hire Basic strategy** (novice first quant).
4. Stay on **paper** first — default ~`$100k` simulated portfolio; no broker keys required.
5. Open the quant’s **Live Desk** for chart + tape; use **Why** / mind map when you want the decision chain.

Ops detail for paper fills, alerts, and portfolio windows: [`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md).

### 3. Keys live in the UI (toward live)

Paste Webull App Key / App Secret and market-data tokens in **Getting Started** or **Connect** — **not** in `.env`. They are encrypted per workspace with `ENCRYPTION_KEY`.

**Webull (broker):** developer portal → sandbox / paper OpenAPI → create app → paste keys in Alphabot → approve login if prompted → pick a **cash** account → **Validate + test order**. Waiting on approval? Use **Mock broker**.

**Market data (quotes):** Alpaca or Tiingo for IEX bid/ask pricing; Finnhub trades for freshness only; **Mock** for demos. Limit prices do not use a paid Webull quote plan.

---

## Modes & safety

A workspace is always in one mode. Live modes stay off until the Connect checklist passes **and** an operator enables live beta.

| Mode | Behavior |
|---|---|
| **Paper** | Fills in a simulated portfolio. Default after register. |
| **Shadow** | Real broker + real quotes; full decision trail; **sends nothing**. |
| **Live, limited** | Limit orders inside your budget — what Connect offers first. |
| **Live, full** | Same gates; prefer limited until you’ve read live desk / mind-map cards. |

**Before any order leaves a quant**

- Kill switch stops trading quants and cancels their open orders (does not sell positions)
- Your loss limit (recommended from questionnaire + strategy bad day)
- Settled cash only · no shorting · bot sells only what it bought
- No new buys in the last 15 minutes of the US cash session
- Stale quote (>2s) or wide spread (>30 bps) → no price
- Submit timeout → lookup by id, never blind resend

Arena ranks never mix modes. Past hit-rate and profit do not guarantee future results.

**Scheduler:** ~every 15 minutes while quants are started (paper also ticks when the market is closed). Reconcile ~every 30 seconds when the market is open or an order is working.

---

## Path to live

Don’t skip stages — each unlocks a stronger kind of order.

| Stage | Goal |
|---|---|
| **1. Paper** | Campus → Floor → Hire Basic strategy → desk tape ([paper quick start](docs/quick-start-paper-trading.md)) |
| **2. Mock Connect** | Questionnaire, budget, mock feed/broker, validate + test order |
| **3. Webull sandbox** | Real sandbox keys + real IEX feed; stay on paper or move to **shadow** for ≥1 session |
| **4. Shadow (multi-session)** | Full pipeline on your account data; no orders. Novices also wait 7 days after sandbox test |
| **5. Live, small** | `live-beta enable` → live Webull key → green checklist → **Live (limited)** → practice kill switch |

Raise budget, **Live (full)**, or fractional shares only after you’ve read that stage’s cards.

---

## Layout & development

| Path | Role |
|---|---|
| `apps/web` | Next.js: Campus, Floor, Desk, Office, Boardroom, Legacies, Arena, Connect, Getting Started, HTTP API |
| `apps/worker` | Signal, execution, reconcile, scheduler; `src/cli/live-beta.ts` |
| `packages/core-domain` | Policy, risk profile, strategy presets, market clock, metric contracts |
| `packages/quant` | Limit pricing, fill estimate, sizing, Monte Carlo, scoring helpers |
| `packages/venues` | Broker / market-data ports, mocks, sidecar client |
| `services/broker-sidecar` | Python Webull SDK wrapper (internal Docker network only) |

```bash
npm test          # unit tests; worker suite skips live Postgres unless E2E_DATABASE_URL is set
npm run build
```

`E2E_DATABASE_URL=postgresql://alphabot:alphabot@127.0.0.1:5432/alphabot npm test -w worker` runs the pipeline against Postgres (sizing, fills, re-pricing, kill switch, live gate). Sidecar tests live under `services/broker-sidecar`.

`npm run mcp` starts a stdio MCP server for venue / portfolio / backtest / order-intent helpers. Needs `ALPHABOT_WORKSPACE_ID` (and `ALPHABOT_MCP_TOKEN` if set). Order proposals still pass the worker policy check.

**Known limits:** sidecar polls order status (no Webull order stream yet). A hosted multi-user product would need Webull’s partner program and a fresh read of each data vendor’s terms.

---

## Docs that still apply

| Doc | Scope |
|---|---|
| [`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md) | Paper-mode ops: start bot, fills, alerts/logs, portfolio windows |
| [`docs/WEBULL_PLAN.md`](docs/WEBULL_PLAN.md) | Broker design + rollout stages |
| [`docs/gamified-agents-architecture.md`](docs/gamified-agents-architecture.md) | Quant versions, mode-scoped hit-rate/profit, scoring, leaderboard contracts |
| [`docs/performance-scoring.md`](docs/performance-scoring.md) | Hit-rate / profitUsd / profitVolumeUsd / composite score writers |
| [`docs/V2_PLAN.md`](docs/V2_PLAN.md) | Mind-map / autonomous-trading engineering notes (supporting surface) |

Product IA for Ticker House (Campus → rooms, HR locks, ≤20 concurrent) lives in the project plan store separately from this repo; treat this README as the shipped usage guide for Phases 0–7 on `main`.

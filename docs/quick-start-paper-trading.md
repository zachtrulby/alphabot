# Quick start: paper trading

Run Alphabot in its default **paper** mode, watch fills as they land, and follow opens/closes through mind-map cards, audit logs, and the paper portfolio over several time windows.

Paper mode fills against quotes in a simulated portfolio. No broker keys required. Optional Alpaca (primary) or Webull sandbox connect is available in Getting Started — skip anytime. Product-facing guides (Alpaca / Webull / Skip, Floor, trade kinds): public docs at **https://zachtrulby.github.io/alphabot/** (source in `docs/site/`; `npm run docs:preview` locally).

![Dashboard open in paper mode](../media/paper-trade-open.png)

---

## 1. Boot the default paper workspace

```bash
cp .env.example .env
openssl rand -hex 32          # ENCRYPTION_KEY
openssl rand -base64 32       # AUTH_SECRET
openssl rand -hex 32          # SIDECAR_TOKEN
```

Set `NEXTAUTH_URL=http://localhost:3000` (or match `WEB_PORT` if you remap the port).

```bash
npm run docker:up
```

Open [http://localhost:3000](http://localhost:3000) → **Register**. You land on **Getting Started** (`/dashboard/getting-started`). The **Broker (optional)** stage lets you connect Alpaca paper keys, pick Webull, or **Skip for now** into Campus paper. Defaults:

| Default | Value |
|---|---|
| Mode | `paper` |
| Paper cash | `$100,000` |
| Active profile | Balanced crypto (`BTC/USDT`, `ETH/USDT`, `SOL/USDT`) |
| Kill switch | Off |

The walkthrough’s optional broker step covers Alpaca paper signup (API Key ID / Secret, account cash) first; Webull sandbox remains available. Connecting stores credentials for later Live — it does **not** enable Live (`confirm: true` + kill off still required in Connect). Confirm on **Campus** (`/dashboard/campus`) or the **Trading safety** status bar (Paper / Kill / Bot): mode is **paper**, kill is off. Use **Turn kill off to trade** on Campus, Floor, Getting Started, or Connect if kill is on. Worker logs should include:

`listening on queues: ingestion, backtest, execution, signal, reconcile, scheduler`

---

## 2. Open (start) the bot

**Start bot** lives on Getting Started’s Floor stage, Campus safety bar, or the Connect wizard’s **Go live** step.

1. Open **Connect** → `/dashboard/connect/webull` (Alpaca primary + Webull tabs)
2. You can skip broker/data keys for this walkthrough (paper uses the mock feed when none is connected)
3. On **Go live**, keep mode **Paper** → click **Start bot**

That arms the scheduler (`POST /api/v1/bot` → `{ "action": "start" }`). In paper mode the bot ticks about every **15 minutes** even when the US cash session is closed (`TICK_INTERVAL_MINUTES`, default `15`).

**Faster loop (optional):** on **Mind map** (`/dashboard/mind-map`) click **Run one tick now** to queue one pass over every symbol in the active profile.

![Go live · Start bot in paper mode](../media/paper-trade-bot-running.png)

---

## 3. Watch real-time paper trades

There is no WebSocket trade stream yet. Treat these surfaces as live:

| Surface | What to watch | Cadence |
|---|---|---|
| **Paper portfolio** (dashboard) | Cash + positions JSON after each fill | Refresh after ticks / test buy |
| **Order intents** (dashboard) | `pending` → `executed` / `rejected` | After each intent |
| **Mind map** | Per-symbol run cards ending in `PnLUpdate` | After each tick |
| **Broker / live panel** | Snapshot when a broker is connected | Polls every **15s** |

**Smoke fill (immediate):** Dashboard → **Test buy BTC/USDT ($250)**. That creates an order intent, the worker fills at the ask, and the paper portfolio updates.

**Autonomous fill:** leave the bot running, or force **Run one tick now**. Open the newest mind-map run. A completed trade ends with a card like:

`Paper fill · buy … @ $…` → paper cash after the fill.

Buys fill at the **ask**, sells at the **bid**. Holds are normal — most ticks do not trade.

![Paper portfolio mid-session after fills](../media/paper-trade-executing.png)

![Order intents with executed paper buys](../media/paper-trade-orders.png)

![Mind-map tick cards (snapshot → features → HOLD)](../media/paper-trade-mindmap-cards.png)

![Multi-timeframe FeatureVector · z1h / z24h](../media/paper-trade-multitf.png)

---

## 4. Alerts and logs on open/close

Alphabot has **no notification center** and does not send email, Slack, push, or toast alerts yet. Capture opens and closes from the decision trail and audit log:

### In-app status (not a notification inbox)

- Dashboard status line — e.g. **`KILL_SWITCH Kill switch is enabled`**, seed confirmations, intent ids, bot start
- Mind-map **`PnLUpdate`** — fill alert (open or add-to / reduce position)
- Mind-map **`PolicyDecision` / `ErrorOrReject`** — trade wanted but blocked (kill switch, budget, etc.)

### Logs

| Log | Where | What you see on open/close |
|---|---|---|
| Mind-map run | `/dashboard/mind-map` → run → cards | Quote → signal → policy → **`PnLUpdate`** with side, qty, px, cash |
| Audit event | DB `AuditEvent` / MCP `explain_last_decision` | `order_executed` with `{ mode: "paper", px, qty }` |
| Order intent | Dashboard order list | Status `executed`, `executedAt` set |
| Paper portfolio | Dashboard **Paper portfolio** | Position added/increased on buy; qty reduced or removed on sell |
| Worker stdout | Docker worker logs | Queue listener line (fills are not printed per order) |

**Open a position:** buy fill → new/updated row in positions + `PnLUpdate` + `order_executed`.

**Close a position:** sell fill that brings qty ≈ 0 → row removed from positions + `PnLUpdate` + `order_executed`.

In a typical default Balanced crypto capture session, **opens/adds dominate** (test buys and any entry signals). Mean-reversion **closes are thinner** — many ticks end in HOLD — so expect more buy fills than sells when you first walk this path.

![Kill-switch status banner on the dashboard](../media/paper-trade-alerts.png)

![Mind-map PolicyDecision → PnLUpdate paper fill](../media/paper-trade-logs.png)

---

## 5. Paper portfolio PnL across time windows (PIP)

**PIP** here means the **paper portfolio** (cash + positions) plus simulation / mind-map **PnL** surfaces — not a separate product named “PIP.” Read that picture at different time expenditures:

| Window | What to do | What “good” looks like |
|---|---|---|
| **Immediate (~seconds)** | **Test buy BTC/USDT ($250)** | Cash down ~$250; BTC/USDT appears in positions; mind-map `PnLUpdate` for that intent |
| **Single tick (~1–2 min)** | **Run one tick now** for each symbol in the profile | New run per symbol; hold *or* buy/sell with policy + fill cards |
| **Scheduler cadence (~15 min)** | Leave **Start bot** on; wait one interval (or set `TICK_INTERVAL_MINUTES` lower in `.env` for demos) | Fresh runs without clicking; portfolio drifts only on fills |
| **Session (hours)** | Keep the bot running through several ticks | Order intents accumulate; positions open and close as signals flip; audit trail of `order_executed` |
| **Multi-day** | Leave paper mode on overnight (paper ticks while the market is closed) | Compare cash/positions day over day; optional: switch equity preset via the wizard and repeat |

Optional equity demo (still paper, still no keys): wizard → Mock market data + Mock broker → Validate → activate **Equities · Conservative** → Paper + **Start bot**. Then watch SPLG / SCHD / XLF runs the same way.

![PIP · paper portfolio and simulation PnL](../media/paper-trade-pip.png)

![Positions after successive opens / adds](../media/paper-trade-positions.png)

---

## 6. Safety checks while you watch

1. Turn **Kill on** from the Campus / Floor / Connect status bar → **Run one tick now** → policy card should fail on the kill switch; no new fill.
2. **Turn kill off to trade**, then **Start bot** again only if you want autonomous ticks to resume.
3. **Stop bot** on the wizard disarms the scheduler; it does not cancel working live orders (irrelevant in paper).
4. **Live (limited)** in Connect always shows an **Are you sure?** confirm; the API requires `confirm: true`. Getting Started never enables live.

---

## Cheat sheet

| Goal | Action |
|---|---|
| Default paper account | Register after `docker:up` |
| Arm scheduler | Wizard → Go live → Paper → **Start bot** |
| One immediate decision | Mind map → **Run one tick now** |
| One immediate fill | Dashboard → **Test buy BTC/USDT ($250)** |
| See the “alert” | Mind map → `PnLUpdate` card (or dashboard status line) |
| See the log | `AuditEvent` `order_executed` / order intent `executed` |
| Shorter demo ticks | `TICK_INTERVAL_MINUTES=1` in `.env`, recreate worker |

When you are ready for real quotes and a broker paper API, follow the README [external API accounts](../README.md#3-external-api-accounts-toward-live) and [path to live](../README.md#path-to-live) (Webull sandbox keys + Alpaca/Tiingo). Stay on **paper** or move to **shadow** before any live mode.

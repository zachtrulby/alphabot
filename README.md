# Alphabot

Alphabot is a trading workspace that can research a strategy, explain every decision, and — only after you opt in — place orders in a brokerage account you already own.

Webull stays the custodian. Money and shares stay in your cash account. Alphabot holds an encrypted App Key and App Secret and can trade, read balances, and read positions. It cannot withdraw or transfer funds. It trades a budget you set (a typical first account is $100) and keeps its own book from its own fills. Your other holdings are visible to the bot and are never sold.

Every decision is a card on a mind map: quote, features, risk, signal, the full policy checklist, the limit price and fill estimate, the broker’s response, and the fill.

**Where things stand.** The trading pipeline, Connect Webull wizard, mind map, and safety gates are implemented and tested against a mock broker and a mock quote feed. They have not yet been run against a real Webull sandbox or live account. That needs API keys you apply for in Webull’s developer portal.

This is software for your own account. It is not investment advice, and it is not built to trade other people’s money.

## Capabilities

**Modes.** A workspace is always in one mode. Live modes stay off until a readiness checklist passes, and an operator has to turn live trading on for that workspace.

| Mode | What the bot does |
|---|---|
| Paper | Fills orders against quotes in a simulated portfolio. Starts here. |
| Shadow | Reads the real broker and real quotes, writes the full decision trail, and sends nothing. |
| Live, limited | Sends limit orders, sized inside your budget. This is the mode the wizard offers. |
| Live, full | Same checklist, budget, and loss limit. The dashboard can switch to it after the same gates pass. Prefer limited until you have read a live session’s cards. |

**Safety, applied before any order is sent.**

- Kill switch. Stops the bot and cancels its open orders. It does not sell positions.
- A loss limit you set. The bot recommends one from your questionnaire and from the strategy’s typical bad day, and asks you to confirm anything above that ceiling.
- Settled cash only, so a sale’s proceeds are not spent again the same day.
- The bot sells only shares it bought. It does not short.
- No new buys in the last 15 minutes of the session, and open orders are pulled before the close.
- Orders below $5 are refused. Limit orders are whole shares unless you turn fractional mode on.
- If a submit times out, the bot looks the order up by id. It does not send it again blindly.
- A quote older than 2 seconds, or a spread wider than 30 bps, is not used to price an order.

**How it trades.** The equity presets are 1-hour mean reversion on liquid, low-priced US stocks and ETFs. A buy is priced from the quote by urgency: patient (near the bid), normal (the mid), or urgent (the ask), and never worse than the strategy’s slippage cap. The card shows the estimated chance of a fill. If the order rests past its deadline and the setup still holds, the bot cancels and re-prices one step more aggressively, up to three tries.

**Market data.** Limit prices come from a free real-time feed, not from a paid Webull quote plan. Alpaca and Tiingo provide IEX bid/ask. Finnhub’s free tier is trades only, so it is used as a freshness check and never to set a price. You can connect more than one; the bot uses the freshest usable book and records how far each feed was from the actual fill.

**Also in the workspace.** Crypto research presets (BTC, ETH, SOL), synthetic OHLCV seeding, and a Monte Carlo backtest queue. Registration starts you on the Balanced crypto preset in paper mode with a $100,000 paper portfolio. Equity presets are chosen in the wizard and are the ones meant for a Webull cash account.

## Getting started

After **Register**, Alphabot opens an in-app **Getting Started** walkthrough (`/dashboard/getting-started`): workspace defaults, the full Webull sandbox (paper trading) signup path, App Key / App Secret entered in the UI (encrypted per workspace — not env files), optional market data, and the strategy mind map. Resume it anytime from the dashboard.

For a paper-only ops walkthrough (start the bot, watch fills, mind-map alerts, and portfolio windows), see **[docs/quick-start-paper-trading.md](docs/quick-start-paper-trading.md)**.

You need Docker. The stack is Postgres, Redis, the web app, the worker, and a Python broker sidecar.

```bash
cp .env.example .env
```

Set three secrets in `.env` before the first boot:

```bash
# 32 bytes, hex. Used to encrypt broker and data-vendor keys.
openssl rand -hex 32          # ENCRYPTION_KEY

openssl rand -base64 32       # AUTH_SECRET
openssl rand -hex 32          # SIDECAR_TOKEN
```

`NEXTAUTH_URL` should be the URL you open in the browser. If something else is already on port 3000, set `WEB_PORT` (the app inside the container still listens on 3000) and point `NEXTAUTH_URL` at that same port:

```bash
WEB_PORT=3001 npm run docker:up
```

Otherwise:

```bash
npm run docker:up
```

Open [http://localhost:3000](http://localhost:3000) (or the port you set). Create an account. You land in paper mode.

| Command | What it does |
|---|---|
| `npm run docker:up` | Build and start the stack. The web container applies the database schema on boot. |
| `npm run docker:down` | Stop it. The Postgres volume is kept. |
| `npm run live-beta -- list` | Workspaces allowed to trade live. |
| `npm run live-beta -- enable you@example.com` | Operator gate. Required before any live mode. |
| `npm run live-beta -- disable you@example.com` | Turns the gate off and puts that workspace back on paper. |

The worker must be running for anything that says “queued”: signal ticks, order placement, reconciliation, and backtests. `docker:up` starts it. In the logs you should see `listening on queues: ingestion, backtest, execution, signal, reconcile, scheduler`.

To run the web app and worker on the host instead, use Node 22, `npm install`, `npm run db:push`, then `npm run dev`. Postgres and Redis still have to be reachable at the URLs in `.env`, and the sidecar has to be running if you connect a real broker. Docker is the path the rest of this document assumes.

## Usage

### Dashboard

The top card is the broker panel: connection and environment (sandbox or live), whether the US cash session is open, settled and unsettled cash, cash reserved for open orders, deployed capital against your budget, bot PnL since the budget started, and how much of the loss limit that PnL has used. It refreshes every 15 seconds from the last reconciliation. It does not call the broker on each page load.

Under that you can change mode, set or clear the dollar budget, and turn the kill switch on or off. The rest of the page is the paper portfolio, venue list, research tools (seed bars, queue a backtest), strategy profiles, and recent order intents.

Changing to a live mode from this page fails with a pointer to the checklist until the workspace is actually ready. That is intentional.

### Connect Webull

Open **Connect Webull** from the broker panel. The page is the supported way to go from a new account to a supervised live bot. Steps turn green as the readiness checks pass.

1. **Risk questionnaire.** Experience, how much of the budget you could lose and still leave the bot on, and what you would do after three losing days. Novice answers (little experience, or “I would stop it”) add two extra gates: 7 days on the sandbox before live, and only half the budget during the first live week.
2. **Budget and loss limit.** Set the dollars the bot may have deployed at once. The recommendation is the smaller of your stated comfort and the profile default, raised if it would otherwise trip on an ordinary bad day. Saving above the ceiling asks you to confirm. **Fractional shares** stays off. Turning it on also asks you to confirm: fractional orders are market orders, and the bot only sends them when the spread is tight and the quote is fresh.
3. **Market data.** Connect Alpaca (key id and secret), Tiingo (token), Finnhub (token), or the mock feed. The page tests the feed with a quote for SPLG and, once the bot has been running, shows a 7-day comparison of lag, spread, and fill gap per source.
4. **Broker.** Sandbox first. Paste the App Key and App Secret from Webull’s developer portal. The page polls until you approve the login in the Webull app. Then pick a **cash** account (margin accounts are refused) and run **Validate + test order**. On the sandbox that places a limit buy far below the market and cancels it. A live connection can be created only after that test has passed and the operator has enabled the workspace.
5. **Strategy.** Three equity presets. Conservative is SPLG, SCHD, and XLF. Balanced adds F, T, PFE, and BAC. Experimental swaps in SOFI and INTC and drops the broad dividend and large-cap blend names. Activating one makes it the profile the scheduler runs.
6. **Go live.** The checklist is the same list the API enforces: live beta, questionnaire, validated broker, sandbox test order, a real-time feed, budget, loss limit, kill switch off, and the novice waiting period when it applies. **Start bot** arms the scheduler. **Stop bot** disarms it. Stopping does not cancel orders; the kill switch does.

The mock broker and mock feed are there so you can walk the whole wizard with no keys. They are not a substitute for the sandbox test before live trading.

### Mind map

**Mind map** lists one run per symbol per tick. Open a run and you get the chain in order:

quote (and, when several feeds answered, a lag and spread row for each) → feature vector (1-hour and 24-hour z-scores) → Monte Carlo summary (95% one-day loss on the deployed budget) → signal (buy, sell, or hold, with urgency) → policy checklist → order (limit price, whole shares, estimated fill chance) → broker acceptance → fill, including how far the fill was from the mid that was used to price it.

Re-prices, deadline cancels, rejects, and the weekly loss-limit recommendation are cards on the same run. **Run one tick now** queues a pass over every symbol in the active profile. In shadow mode that pass still sends nothing.

The scheduler does this on its own for a running bot: about every 15 minutes while the US cash session is open (paper mode also ticks while the market is closed), and a reconcile pass every 30 seconds when the market is open or an order is working.

What you see today is the decision, written out. Charts for price, the book, and feed quality are the next views. They are listed under [Roadmap: trading visualizations](#roadmap-trading-visualizations).

### Kill switch and the operator gate

The kill switch is yours. On means: bot stopped, no new orders, open bot orders cancelled. Positions stay put. Off does not by itself start the bot again.

Live trading is not yours to switch on from the UI. An operator enables the workspace:

```bash
npm run live-beta -- enable you@example.com
```

Until that happens, **Live (limited)** stays disabled and the checklist item “Workspace is in the live beta” stays open. `disable` turns the gate off and forces paper mode.

## Demonstration workflow

Walk it in this order. Each stage exists because the next one is allowed to send a kind of order the previous one was not. Skipping ahead is what the checklist is for.

### 1. Paper, and learn the pages

Register, open the dashboard, and confirm the mode is **paper** and the kill switch is off. You already have a $100,000 paper portfolio and the Balanced crypto profile.

Optional, and useful before you touch equities: **Seed OHLCV** for `BTC/USDT`, then **Queue backtest**. After a few seconds the simulation run shows the Monte Carlo result for that profile. This path uses synthetic bars. It tells you whether the worker is consuming jobs. It does not tell you anything about Webull.

### 2. The wizard, with the mock broker

Open **Connect Webull** and answer the questionnaire honestly. The recommendation changes with the answers; “never traded” or “I would stop it” marks you as a novice and adds the 7-day sandbox wait.

Set a budget of `100` and accept the recommended loss limit. Leave fractional shares off.

Under market data, choose **Mock** and **Connect and test**. You should see a bid and ask for SPLG. Under the broker, choose **Mock broker**, connect, choose the cash account, and run **Validate + test order**. The step list should end with a placed-and-cancelled order for one share of F. That order is the bot proving it can submit and cancel. It is not a position.

Activate **Equities · Conservative**. Three symbols is enough to read.

### 3. One tick, read in the mind map

On **Go live**, choose **Paper** and **Start bot**, or on the mind map click **Run one tick now**. Open the newest run for SPLG, SCHD, or XLF.

You want to be able to answer, from the cards alone:

- What was the quote, how old was it, and how wide was the spread?
- Did the signal say hold, buy, or sell, and why (the z-score against the entry threshold)?
- If it wanted to trade, which policy checks passed and which one stopped it?
- If an order was created, what limit, how many whole shares, and what fill chance did the bot claim?

A hold is a normal outcome. The entry is about 1.5 standard deviations below the 1-hour mean (2 for the conservative preset). Most ticks should hold.

Then turn the kill switch on from the dashboard and run another tick. The policy card should fail on the kill switch and no order should appear. Turn it off when you are done reading, and start the bot again only if you mean to leave it running.

### 4. Sandbox, when you have Webull keys

Apply for Webull’s sandbox (paper trading) API access. When the key arrives, disconnect the mock broker and connect **Webull / Sandbox**. Approve the prompt in the Webull app, pick the cash account, and run validation again. The test order now goes to Webull’s sandbox and comes back cancelled.

Add an Alpaca or Tiingo key as well, and remove the mock feed. From here, quotes should be real IEX quotes. Leave the bot on **paper** or move it to **shadow** (shadow needs the validated broker). Let it run through at least one full session and read the runs at the end of the day. Look for stale-quote and wide-spread cards; those are the bot declining to price an order, which is what you want on a thin print.

### 5. Shadow for several sessions

**Shadow** is the first mode that reasons about your actual account: settled cash, buying power, and the bot’s own positions. It still sends no orders. The checklist does not require the live-beta gate for shadow.

Leave it on through at least three sessions (the rollout plan’s bar before live). New traders also wait 7 days after the sandbox test before the live checklist goes green. While you wait, read the weekly risk card when it appears and decide whether the loss limit still matches the bad-day number it quotes.

### 6. Live, small, and reversible

Only after shadow looks boring in the way you want:

1. `npm run live-beta -- enable you@example.com`
2. Connect the **live** Webull key. The form refuses this until the sandbox test has passed and the gate is on. Validate. There is no test order against the live account.
3. Confirm the checklist is fully green. Switch to **Live (limited)** and start the bot.
4. On the first session, place nothing yourself. Watch the broker panel: deployed capital should move only when the bot fills, unsettled cash should rise after a sale, and a second buy the same day should be refused if settled cash does not cover it.
5. Same day, turn the kill switch on while an order is working, or just after one is accepted. The bot stops and the order is cancelled. Confirm that on the order list, then turn the switch off only when you want the bot eligible to run again. Start it explicitly.

To take the workspace back to paper immediately:

```bash
npm run live-beta -- disable you@example.com
```

Raising the budget, switching to **Live (full)**, or turning fractional shares on are later decisions. Do them after you have read the stage’s cards, not on the first afternoon.

## Roadmap: trading visualizations

Today the trading views are numbers, tables, and a card timeline. The broker panel is a snapshot. The wizard’s feed comparison is a 7-day average. Backtest results and paper positions render as JSON. The mind map lists transitions as text. The data for the pictures below is already written (quotes, samples, orders, fills, bot book, Monte Carlo paths, equity curves). The work is drawing it.

Each stage is worth building when the workflow in front of it is in daily use. None of these replace the cards. A chart that cannot be clicked through to the run that produced a point is unfinished.

### Now

| View | What it answers |
|---|---|
| Broker panel | How much settled cash, deployed capital, and loss-limit room is there right now? |
| Order table | What did the bot send today, and did it fill, rest, re-price, or get rejected? |
| Mind-map timeline | Why did this tick buy, sell, hold, or stop? |
| Feed comparison table | Which connected source was faster and closer to fills over the last week? |

### Next: one session, one symbol

The first picture a new user should get after a sandbox or shadow day.

- **Price with the bot’s orders on it.** Hourly bars for the symbol, the 20-bar mean and the entry band (±kσ), and every order from that session: limit price, urgency, re-price steps, fill, and cancel reason. A hold tick is a mark on the bar, not an order.
- **Working order.** While an order is open, the same chart shows bid, ask, the resting limit, the deadline, and the quoted fill chance, updating on the reconcile cadence (about every 30 seconds).
- **Run as a graph.** The mind map’s edges are already a chain. Draw them as nodes you can pan, with the card you already have in the side panel. Rejects and re-prices stay on the run they belong to.

### Then: the book, across days

This is the view you read before raising the budget or leaving shadow.

- **Bot equity.** Realized plus unrealized PnL of the bot’s own book since `budgetStartedAt`, with fills marked. The loss limit is a horizontal line. Deployed capital is a second series against the budget. Paper, shadow, and live are separate lines so a shadow day never looks like a fill.
- **Cash through the session.** Settled, unsettled, and reserved for open orders. This is how you see a good-faith refusal instead of guessing why a second buy did not send.
- **Positions.** Quantity, average cost from the bot’s fills, last price, and unrealized PnL per symbol. Shares the broker reports that the bot did not buy are listed apart and labeled as not tradable.
- **Backtest equity curve.** The curve is already stored on the simulation run. Plot it next to the metrics instead of the JSON block, with the same loss-limit line the live book uses, so a research run and a live week are comparable.

### Then: whether the inputs deserve trust

Build these during the sandbox week, before any live order, because they are how you pick a feed and how you judge the fill estimates.

- **Feed quality over time.** Lag, spread, and fill gap per source, from `MarketDataSample`, not just the 7-day average. The source that actually priced each order is highlighted.
- **Quote guard.** Stale, wide, and no-book decisions on the price chart, so a skipped hour is visible without opening the run.
- **Fill estimate against outcome.** For each limit order, the probability the card claimed and whether it filled inside the deadline. After a few dozen sandbox orders the chart should pull the estimate toward the bot’s own results. Until then it should say the estimate is still the model.
- **Shadow replay.** A shadow run’s intended limit, drawn on the later bars, with “would have filled” or “would have rested” from the subsequent quotes. No order is sent. This is the picture that earns the switch to live.

### Later: risk, and more than one symbol

- **Bad-day distribution.** The Monte Carlo paths behind the 95% one-day loss, with the recommended loss limit, your limit, and the noise floor marked. The weekly `RiskRecommendation` card links here.
- **Day across symbols.** One row per name in the active preset: last z-score, last action, open order, position, and PnL. Click a row to open that symbol’s session chart.
- **Re-price ladder.** The three attempts for one intent on a single axis (patient, mid, urgent), with the quote at each attempt. Useful once live orders start resting, and unnecessary before that.
- **Compare presets.** Two backtest curves, or two shadow weeks, on the same axes: return, worst day, orders per day, and how often the loss limit would have tripped.

### What stays out

No order-book heatmap and no sub-second tape. Free IEX quotes and a 15-minute decision cycle do not support them, and the bot is not built to race other traders. No blended chart of your personal holdings and the bot’s book. Those stay separate so a stock you bought yourself cannot be read as the strategy. No chart is a place to override a policy check. Changing the loss limit, the budget, or the mode stays on the wizard and the dashboard, where the confirmation and the checklist already live.

## Layout

| Path | Role |
|---|---|
| `apps/web` | Next.js app: dashboard, wizard, mind map, HTTP API. |
| `apps/worker` | Signal, execution, reconcile, and the scheduler. `src/cli/live-beta.ts` is the operator gate. |
| `packages/core-domain` | Policy, risk profile, strategy presets, market clock, gamified-agent metric contracts. |
| `packages/quant` | Limit pricing, fill estimate, sizing, Monte Carlo. |
| `packages/venues` | Broker and market-data ports, mock implementations, sidecar client. |
| `services/broker-sidecar` | Python service that wraps the Webull SDK. Reached only over the internal Docker network. |
| `docs/quick-start-paper-trading.md` | Default paper-mode quick start: open bot, watch fills, alerts/logs, portfolio time windows. |
| `docs/gamified-agents-architecture.md` | Agent versions, mode-scoped hit-rate/profit, scoring, and leaderboard API contracts. |
| `docs/performance-scoring.md` | Hit-rate / profitUsd / profitVolumeUsd / composite score writers across modes. |
| `docs/WEBULL_PLAN.md` | Design notes, policy rules, and the rollout stages behind the wizard. |

## Development

```bash
npm test          # unit tests; the worker suite skips live Postgres unless E2E_DATABASE_URL is set
npm run build
```

`E2E_DATABASE_URL=postgresql://alphabot:alphabot@127.0.0.1:5432/alphabot npm test -w worker` runs the pipeline against Postgres: whole-share sizing, fills, re-pricing, the kill switch, and the live gate. The sidecar’s own tests live in `services/broker-sidecar`.

`npm run mcp` starts a stdio MCP server (`list_venues`, `get_portfolio_state`, `run_backtest`, `propose_order_intent`, `fetch_sentiment_snapshot`, `explain_last_decision`). It needs `ALPHABOT_WORKSPACE_ID` and, if you set one, `ALPHABOT_MCP_TOKEN`. Order proposals still go through the worker’s policy check.

Known limits, called out so they are not surprises: the sidecar polls order status instead of subscribing to Webull’s order stream, and a hosted multi-user product would need Webull’s partner program plus a fresh read of each data vendor’s terms. Per-workspace keys, per-connection adapters, and the per-workspace live gate are already how the code is shaped.

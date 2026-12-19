# Webull Integration Plan — Delegated Autonomous Trading (Cash Account)

Goal: a user links their own Webull **cash** account once, sets a dollar budget (e.g. $100), and Alphabot trades on its own through Webull's official OpenAPI. Every decision is visible on the mind map and bounded by policy.

Status: **plan only, decisions locked** (see "Decisions" below).

### Decisions

| Question | Decision | Where it's specified |
|---|---|---|
| Adapter | **Python sidecar** wrapping Webull's official SDK, behind a broker-neutral contract so a native TypeScript adapter can replace it later | Section 6 |
| Loss limit | **User-customizable**, with a bot-recommended value based on risk tolerance, experience and measured volatility; novices get guided defaults | Section 8.1 |
| Market data | **Most real-time feed available, chosen by measured freshness. No paid data:** if Webull charges for real-time API quotes, free vendors (Alpaca, Tiingo, Finnhub) are evaluated instead | Section 9.1 |
| Default order type | **Limit orders**, with the bot proposing the limit price and showing its fill-probability estimate | Sections 9.2–9.3 |
| Fractional shares | **Off by default for every profile, including novices**; opt-in with confirmation | Section 9.3 |

---

## 1. Custody model

- **Webull is the custodian.** Funds and shares stay in the user's Webull account. Alphabot never holds money and cannot withdraw or transfer it; the OpenAPI exposes trading, account and market-data calls only.
- **Alphabot holds delegated trading authority**: the user's App Key and App Secret, stored encrypted in `VenueConnection.encryptedPayload` (existing AES-GCM helpers in `packages/core-domain/src/crypto.ts`).
- **Consent is explicit and revocable**: the user generates the keys, approves the 2FA token in the Webull app, and can revoke at any time with **Reset Key** in Webull (the old key stops working immediately) or with the Alphabot kill switch.
- **Scope**: personal use on the user's own account. Discretionary trading of other people's accounts is investment-adviser activity and out of scope until reviewed by counsel.

---

## 2. Webull facts this plan relies on

| Fact | Source |
|---|---|
| Individual accounts apply for API access in Developer Tool → OpenAPI Management; review takes ~1–2 business days. A separate sandbox (paper trading) application exists. | [Trading API Application](https://developer.webull.com/apis/docs/authentication/IndividualApplicationAPI.md) |
| Requests are signed (HMAC-SHA1) with the App Secret; optional 2FA adds an access token approved once in the Webull app. | [Authentication Overview](https://developer.webull.com/apis/docs/authentication/overview.md) |
| Official SDKs: Python (3.8–3.14) and Java only. Otherwise REST, MQTT (market data) and gRPC (order events). | [SDKs and Tools](https://developer.webull.com/apis/docs/sdk.md) |
| Sandbox host: `api.sandbox.webull.com`. | [SDKs and Tools](https://developer.webull.com/apis/docs/sdk.md) |
| Balance returns `settled_cash`, `unsettled_cash`, `frozen_cash`, `stock_power`. | [Account Balance](https://developer.webull.com/apis/docs/reference/account-balance/) |
| Orders take a `client_order_id` (max 32 chars, unique per account). | [Stock Trading](https://developer.webull.com/apis/docs/trade-api/stock.md) |
| Fractional shares: `MARKET` orders only, quantity in (0, 1], order value at least $5. `entrust_type: AMOUNT` buys by dollar amount but only for less than one share. | [Stock Trading](https://developer.webull.com/apis/docs/trade-api/stock.md) |

**Verify in sandbox before relying on them:** exact US balance field names, rate limits (the JP v1 docs show 2 requests per 2 seconds), order status values, and whether the sandbox supports fractional orders.

---

## 3. Target architecture

```mermaid
flowchart LR
  subgraph web [apps_web]
    Wizard[Connect_Webull_wizard]
    MindMap[Mind_map_UI]
  end
  subgraph worker [apps_worker]
    Signal[Signal_tick]
    Policy[Policy_and_budget]
    Exec[Execution_worker]
    Recon[Reconciler]
  end
  subgraph venues [packages_venues]
    Port[BrokerPort_contract]
    MdPort[MarketDataPort_contract]
    HttpBroker[SidecarBroker_TS_client]
  end
  subgraph sidecar [services_broker_sidecar_Python]
    Api[Broker_neutral_HTTP_API]
    WebullMod[brokers_webull_module]
  end
  Webull[(Webull_OpenAPI)]
  DB[(Postgres)]

  Wizard --> DB
  Signal --> Policy --> Exec --> Port --> HttpBroker --> Api --> WebullMod --> Webull
  Signal --> MdPort --> HttpBroker
  Recon --> Port
  Webull -->|"order events via gRPC"| WebullMod
  Exec --> DB
  Recon --> DB
  DB --> MindMap
```

Key rules:

- **Nothing calls the broker except the execution worker and the reconciler**, and the execution worker only acts on intents that passed policy.
- **The sidecar's HTTP API is broker-neutral** (it mirrors `BrokerPort`, not Webull's request shapes). A future native TypeScript adapter implements `BrokerPort` directly and the sidecar is removed without touching the worker, policy or UI.

---

## 4. Historical gaps (resolved in W0–W9)

The table below described the pre-Webull codebase. All items are closed; see §13.1 for where the fixes live. Remaining work is real-key soak (Alpaca live / Webull sandbox), not contract stubs.

---

## 5. Broker and market-data contracts

Extend `VenuePort` into a trading contract in `packages/venues/src/types.ts`:

```ts
export type BrokerOrderRequest = {
  clientOrderId: string;          // OrderIntent.id (cuid, 25 chars < 32 limit)
  symbol: string;                 // e.g. "AAPL"
  side: "buy" | "sell";           // no "short" in a cash account
  sizing:
    | { kind: "quantity"; quantity: string }   // whole or fractional shares
    | { kind: "amount"; amountUsd: string };   // < 1 share, market only
  orderType: "market" | "limit";
  limitPrice?: string;
  timeInForce: "day";
  session: "core";
};

export type BrokerOrderStatus =
  | "submitted" | "partially_filled" | "filled" | "cancelled" | "rejected" | "unknown";

export type BrokerOrder = {
  clientOrderId: string;
  brokerOrderId?: string;
  status: BrokerOrderStatus;
  filledQuantity: string;
  avgFillPrice?: string;
  rejectReason?: string;
};

export type CashBalances = {
  settledCashUsd: number;
  unsettledCashUsd: number;
  frozenCashUsd: number;
};

export type BrokerPort = VenuePort & {
  getCashBalances(): Promise<CashBalances>;
  getPositions(): Promise<{ symbol: string; quantity: number; avgCost: number }[]>;
  placeOrder(req: BrokerOrderRequest): Promise<BrokerOrder>;
  getOrder(clientOrderId: string): Promise<BrokerOrder>;
  cancelOrder(clientOrderId: string): Promise<BrokerOrder>;
  listOpenOrders(): Promise<BrokerOrder[]>;
};

/** Market data is a separate contract so the feed can differ from the broker (section 9.1). */
export type Quote = {
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  bidSize?: number;
  askSize?: number;
  exchangeTs: number;   // timestamp from the exchange/feed
  receivedTs: number;   // when Alphabot received it; freshness = receivedTs - exchangeTs
  source: string;       // e.g. "webull-mqtt"
};

export type MarketDataPort = {
  readonly id: string;
  getQuote(symbol: string): Promise<Quote>;
  subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void>;
  getBars(symbol: string, timeframe: string, limit: number): Promise<OhlcvBar[]>;
};
```

The worker, policy and mind map depend only on these contracts. The sidecar implements both today; a native TypeScript adapter or a different data vendor can implement either one later.

---

## 6. Adapter: Python sidecar, swappable for TypeScript later

**Decision:** a Python sidecar wraps `webull-openapi-python-sdk`, because the official SDK already handles request signing, the 2FA token flow and gRPC order events. It is built so a native TypeScript adapter can replace it without changes elsewhere.

### 6.1 Layout

```text
services/broker-sidecar/            # Python 3.12, FastAPI
  app/main.py                       # HTTP routes mirroring BrokerPort + MarketDataPort
  app/contract.py                   # Pydantic models = the broker-neutral contract
  app/brokers/base.py               # abstract Broker / MarketData classes
  app/brokers/webull/               # the only Webull-specific code
    client.py                       # SDK client cache per connection
    mapping.py                      # Webull <-> contract field mapping
    events.py                       # gRPC order-event subscriber
  tests/contract/                   # same fixtures as the TS contract tests
  Dockerfile
packages/venues/src/
  broker-port.ts                    # BrokerPort, MarketDataPort, Quote (section 5)
  sidecar/sidecar-broker.ts         # TS client: implements BrokerPort over HTTP
  sidecar/sidecar-market-data.ts    # TS client: implements MarketDataPort over HTTP
  contract-tests/                   # shared suite any BrokerPort must pass
```

### 6.2 Rules that keep it swappable

1. **One contract, two languages.** `contract.py` (Pydantic) and `broker-port.ts` describe the same shapes. The sidecar publishes its OpenAPI schema; a CI check fails if the TypeScript types and the schema drift apart.
2. **Broker-neutral routes**, e.g. `POST /v1/connections/{id}/orders`, `GET /v1/connections/{id}/balances/cash`, `GET /v1/quotes/{symbol}`. No Webull field names cross the boundary; `mapping.py` translates.
3. **Shared contract tests.** The same scenarios (place, duplicate `clientOrderId`, cancel, partial fill, reject) run against the mock broker, the sidecar and any future TypeScript adapter.
4. **Selection by config.** `createBroker(connection)` in `packages/venues` picks `SidecarBroker` or a future `WebullNativeBroker` from a per-connection `adapter` field, so both can run side by side during a migration.

### 6.3 Security and state

- The sidecar listens only on the internal Docker network (no published port) and requires a shared `SIDECAR_TOKEN` header.
- Credentials are decrypted by the worker and sent per request over that internal network. The sidecar keeps them in memory only, in a client cache keyed by connection ID.
- The 2FA access token is long-lived and must survive restarts. Store it encrypted in Postgres (written back through the worker) rather than on the sidecar's disk. Check in sandbox where the SDK persists the token and whether it can be injected.
- Rate limits are enforced in the sidecar per App Key, so all callers share one budget.

---

## 7. Connection wizard (on-rails)

1. **Explain** custody model and risks (section 1), with a link to Webull's application page.
2. **Environment**: choose Sandbox or Live. Live is disabled until a sandbox connection has completed the test order in step 6.
3. **Credentials**: paste App Key and App Secret → stored encrypted as
   `{ broker: "webull", environment, appKey, appSecret, accountId? }`.
4. **Token approval** (if 2FA enabled): show "Approve the request in your Webull app" with a countdown (the SDK waits up to 300 seconds).
5. **Account pick**: call account list; the user selects the **cash** stock account; verify the account type and store `accountId`.
6. **Validation**: read balances and positions; in sandbox, place and cancel a far-from-market limit order to prove trading permissions.
7. **Risk profile**: a short questionnaire (experience, how much of the budget the user could lose without stopping, reaction to a bad week). Saved as `riskProfile`.
8. **Budget and loss limit**: set `tradingBudgetUsd` (default $100). The bot proposes a loss limit with its reasoning (section 8.1); the user accepts or adjusts it.

API additions: `POST /api/v1/venues` accepts `venueKind: "broker"` with a `webull` payload; `POST /api/v1/venues/[id]/validate` runs steps 5–6.

---

## 8. Policy rules for a cash account

Applied in `evaluateOrderIntent` (pure, unit-testable) with context built from **reconciled broker state**, not from local counters:

| Rule | Check |
|---|---|
| Settled cash only | Buy notional ≤ `settledCashUsd − frozenCashUsd`. Prevents good-faith violations. |
| Deployed-capital budget | Cost basis of open positions + pending buys + new buy ≤ `tradingBudgetUsd`. Selling frees budget. |
| Loss limit | If realized + unrealized PnL since budget start ≤ −`lossLimitUsd`, reject and set the kill switch. Value comes from section 8.1. |
| No shorting | `side: "sell"` quantity ≤ held quantity. |
| Minimum order | Notional ≥ $5 (Webull fractional minimum). |
| Market hours | Only during the core session; no new buys in the last N minutes before close (configurable). |
| Symbol allowlist | Symbol must be in the active `StrategyProfile`. |
| Existing rules | Kill switch, shadow mode, daily order cap, max notional. |

`Workspace.tradingBudgetConsumedUsd` becomes a cached value computed by the reconciler (deployed capital), not an incremented counter, so it cannot drift from the broker's truth. Add `Workspace.lossLimitUsd`, `Workspace.budgetStartedAt` and `Workspace.riskProfile`.

### 8.1 Bot-guided loss limit

The loss limit is always the user's choice. The bot's job is to recommend a sensible value and explain it.

**Inputs:**

- `riskProfile` from the questionnaire: `novice | intermediate | experienced` and a tolerance answer.
- Budget `B`.
- Measured risk of the active strategy: the 95% one-day loss estimate from the Monte Carlo engine (`packages/quant`), scaled to the budget, called `dayRisk95`.

**Starting recommendation (fraction of budget):**

| Profile | Recommended loss limit | Example for $100 |
|---|---|---|
| Novice | 10% of `B` | $10 |
| Intermediate | 20% of `B` | $20 |
| Experienced | User's choice, suggested 35% | $35 |

**Adjustments the bot applies and explains:**

- **Too tight to trade:** if the limit is below `3 × dayRisk95`, normal day-to-day noise would likely trip it within a few days. The bot raises the recommendation to `3 × dayRisk95` (capped at the profile ceiling below), or suggests a calmer strategy profile instead.
- **Too loose for the profile:** ceilings of 25% (novice) and 50% (intermediate). Going above requires an explicit confirmation.
- **Hard bounds:** never above `B`, never below $5.

**How it's shown:** a `RiskRecommendation` card on the mind map and in the wizard, e.g. "Recommended loss limit: $12. Your profile suggests $10, but this strategy's typical bad day is about $4, so $10 would likely stop the bot within a week of normal swings." The recommendation is recomputed weekly and when the strategy changes; changes are suggested, never applied automatically.

**Novice extras:** novices start with the `conservative` profile, a 1-week sandbox period is required before live, and the first live week uses half the budget.

**Effect on strategy:** proceeds from a sale settle the next business day (T+1), so with $100 the bot can make roughly one full buy-sell cycle per day. Signal frequency should be tuned to match (e.g. 1h and 24h horizons rather than 5m).

---

## 9. Market data, order type and sizing

### 9.1 Market data: freshest feed wins

**Decisions:** use whichever feed is most real-time, chosen by measurement rather than assumed, and **do not pay for market data**. If Webull's real-time API quotes require a paid subscription, use free vendors instead.

- Every `Quote` carries `exchangeTs` and `receivedTs` (section 5). The data layer tracks freshness (median and 95th-percentile lag) per source and symbol.
- **First check:** in sandbox and on the live account, confirm whether Webull's MQTT quotes are real-time at no extra cost. If yes, Webull joins the candidates below. If they require a paid subscription or are delayed, Webull quotes are not used for trading decisions.
- **Free candidates to evaluate** (as published October 2026; re-check terms before integrating):

  | Vendor | Free real-time coverage | Limits | Notes |
  |---|---|---|---|
  | [Alpaca Basic](https://docs.alpaca.markets/us/docs/about-market-data-api) | IEX exchange only, WebSocket | 30 streamed symbols, 200 REST calls/min | Requires a free Alpaca account; free historical bars (except the latest 15 min) |
  | Tiingo (free) | IEX exchange only, WebSocket | 500 unique symbols/month, 50 REST calls/hour | Tight REST limits; streaming does most of the work |
  | Finnhub (free) | Real-time US trades, WebSocket | 50 streamed symbols, 60 REST calls/min | Free tier is personal, non-commercial use only. **No bid/ask and no free candles**: used only as a freshness reference (last trade), never to set limit prices or build signals |

- **Selection:** each candidate is a `MarketDataPort` implementation. During the sandbox stage, all of them run side by side for at least a week. The bot records freshness, uptime, symbol coverage and how far each feed's quote was from the actual fill price of each sandbox order. The winner becomes primary and the runner-up becomes fallback in `CompositeMarketData`.
- **Staleness guard:** if the best quote is older than `maxQuoteAgeMs` (default 2,000 ms during the core session), the bot does not place new orders and records a `MarketSnapshot` card marked stale.
- **Credentials:** vendor API keys are stored encrypted per workspace, like broker keys, and entered in the wizard.

**The tradeoff of free data:** free real-time feeds generally cover a single exchange (IEX), which handles only a small share of US trading. Its best bid and ask can be wider than, or lag behind, the best prices across all exchanges. Since the bot sets limit prices from these quotes, the plan compensates:

- **Patient and mid-price limits are the default** (section 9.2). Crossing the spread on a single-exchange quote is allowed only when the quote is fresh and the spread is narrow.
- **Spread guard:** if the free feed's spread exceeds a threshold (default 30 bps), the bot treats the quote as unreliable for pricing and skips the trade, recording why.
- **Fill feedback:** the gap between quoted price and actual fill is tracked per symbol and fed back into the limit-price and fill-probability models, so pricing corrects itself over time.
- **Signals are less sensitive:** 1h and 24h signals built from bars are barely affected by single-exchange quotes; the effect is mostly on limit pricing.

**Realistic expectations:** a retail API path is measured in tens to hundreds of milliseconds, so it cannot compete for opportunities that last microseconds. With a $100 cash account limited to about one round trip per day by settlement (section 8), fresh data matters most for **pricing each limit order well** rather than for racing other traders. The plan optimizes for that.

### 9.2 Default order type: bot-guided limit orders

**Decision:** every order is a limit order unless the user opts in to something else. The bot proposes the limit price and explains it.

**How the bot sets the limit price** (from the freshest quote, `mid = (bid + ask) / 2`, `spread = ask − bid`):

| Urgency (from signal) | Buy limit | Sell limit |
|---|---|---|
| Low (24h horizon) | `bid + 0.25 × spread` | `ask − 0.25 × spread` |
| Normal (1h horizon) | `mid` | `mid` |
| High (strong, short-lived signal) | `ask` (marketable) | `bid` (marketable) |

The price is always capped so that expected slippage stays within the strategy's `slippageBps`, and the signal's expected edge must still exceed fees plus slippage at that price, otherwise the order is skipped.

**Fill-probability estimate:** the bot estimates the chance of filling before the order's deadline from recent spread, volatility and where the limit sits in the spread. This starts as a simple model calibrated against the bot's own fills in sandbox, and improves as fills accumulate. It is shown as an estimate with its sample size, e.g. "Estimated fill chance in 10 min: 70% (based on 48 past orders)", never as a guarantee.

**Unfilled orders:** after the deadline (default 10 minutes, shorter for high urgency), the bot cancels and re-prices one step more aggressive, at most 2 times. If the signal has decayed by then, it cancels and records why. Every re-price is its own card.

### 9.3 Sizing under limit-only orders

Webull only allows fractional shares as market orders (section 2). With limit-only orders, the bot trades **whole shares**:

1. `qty = floor(N / limitPrice)`. If `qty = 0`, the symbol is too expensive for the remaining budget: skip it and record `PRICE_ABOVE_BUDGET`.
2. If `qty × limitPrice < $5`, reject (`BELOW_MINIMUM`).
3. Otherwise place `qty` shares at `limitPrice`.

**Consequence for a $100 budget:** only symbols trading below the available budget are tradable, and leftover cash is common (e.g. $100 buys one $62 share). The strategy builder should prefer symbols where whole shares fit comfortably.

**Optional fractional mode (off by default for every profile, including novices):** the user can turn on fractional market orders in settings, guarded by the bot: only when the spread is below a threshold (default 10 bps) and the quote is fresh. Turning it on shows a short explanation of market-order risk and requires confirmation. Each fractional order gets a card explaining why a market order was used.

Record the quote, chosen price, urgency, fill estimate and sizing on the `OrderIntent` card so users can see why, for example, a $100 intent became 1 share at $62.14.

---

## 10. Execution and reconciliation

**Execution worker** (`execution` queue):

1. Load intent → rebuild policy context from a fresh `getCashBalances` / `getPositions` → re-evaluate policy (state may have changed since the intent was created).
2. Size the order (section 9) → `placeOrder` with `clientOrderId = intent.id`.
3. On timeout or network error: **do not resubmit blindly**. Call `getOrder(intent.id)`; only resubmit if Webull reports no such order. The unique `client_order_id` makes this safe.
4. Persist `brokerOrderId`, status and timestamps; emit mind-map cards.

**Reconciler** (new `reconcile` queue, repeating every ~30s while the market is open, plus on demand):

- Consume order events from the sidecar's gRPC subscriber (with polling as a fallback), update `OrderIntent` status, record fills.
- Drive the re-pricing loop for unfilled limit orders (section 9.2).
- Refresh balances and positions; recompute deployed capital and PnL; trigger the loss-limit kill switch.
- Cancel `day` orders the bot still considers open after the close.

**Kill switch** additionally calls `cancelOrder` for all open bot orders.

Schema additions to `OrderIntent`: `brokerOrderId`, `venueConnectionId`, `filledQuantity`, `avgFillPrice`, `feesUsd`, `rejectReason`, `sizingJson`. New `BrokerFill` table if partial fills need history.

---

## 11. Mind map integration

Each execution extends the run's card chain (types already defined in `packages/core-domain/src/mindmap.ts`):

`MarketSnapshot` (quote, source, freshness) → `Signal` → `PolicyDecision` (with every rule's pass/fail and the cash/budget numbers) → `OrderIntent` (limit price, urgency, fill-probability estimate, sizing) → `VenueResponse` (accepted / rejected + reason) → optional re-price cards → `PnLUpdate` (fill price, slippage vs model, deployed capital after fill).

Add a `RiskRecommendation` card type for the loss-limit guidance in section 8.1, linked to the runs it affected.

Rejects produce an `ErrorOrReject` card with the policy code, so users see trades the bot wanted but was not allowed to make. The `signal-tick.ts` stub is replaced by the real quant pipeline in the same phase that enables paper trading against Webull sandbox.

---

## 12. Rollout stages and exit criteria

| Stage | Mode | Exit criteria |
|---|---|---|
| 0. Fail closed | — | Live modes reject with `BROKER_NOT_CONFIGURED` / `LIVE_BROKER_REQUIRED` instead of marking executed |
| 1. Sandbox read | sandbox, `paper` | Wizard connects; balances, positions, quotes shown |
| 2. Sandbox trading | sandbox validate + test order; optional `live_shadow` | Sandbox permission proven via place+cancel test order; shadow reasons on real quotes without sending orders. Autonomous `live_limited` requires a **live** brokerage connection (`LIVE_BROKER` readiness) — it no longer targets paper/sandbox APIs |
| 3. Live shadow | live keys, `live_shadow` | Bot reasons on live data for ≥ 3 trading days; no orders sent |
| 4. Live limited | live keys, `live_limited`, $100 budget | Kill switch tested live (cancels open orders); loss limit tested in sandbox |
| 5. Widen | user raises budget | Only after reviewing stage 4 performance cards |

---

## 13. Work breakdown

| Phase | Tasks | Main files |
|---|---|---|
| **W0 Safety** | Fail-closed live execution; enforce `tradingBudgetUsd` in policy with unit tests | `apps/worker/src/index.ts`, `packages/core-domain/src/policy.ts` |
| **W1 Contracts** | `BrokerPort`, `MarketDataPort`, `Quote`; mock broker and mock feed; shared contract-test suite | `packages/venues/src/broker-port.ts`, `mock-broker.ts`, `contract-tests/` |
| **W2 Sidecar** | FastAPI service, Pydantic contract, Webull module (orders, balances, positions, MQTT quotes, gRPC events), schema-drift CI check, compose service on internal network | `services/broker-sidecar/*`, `packages/venues/src/sidecar/*`, `infra/docker-compose.yml` |
| **W3 Wizard** | Connect flow, token approval UX, account pick, validation, risk questionnaire | `apps/web/src/app/dashboard/connect/webull/*`, `api/v1/venues/*` |
| **W4 Risk guidance** | `dayRisk95` from Monte Carlo, loss-limit recommendation, `RiskRecommendation` card, novice extras | `packages/quant`, `packages/core-domain/src/risk.ts`, `schema.prisma` |
| **W5 Market data** | Adapters for free candidate feeds (Alpaca, Tiingo, Finnhub; Webull only if free), freshness and fill-gap tracking, side-by-side evaluation report, composite feed, staleness and spread guards | `packages/venues/src/market-data/*` |
| **W6 Execution** | Limit pricing by urgency, fill-probability estimate, whole-share sizing, idempotent placement, schema additions | `apps/worker/src/execution/*`, `schema.prisma` |
| **W7 Reconcile** | Order events, re-pricing loop, deployed capital, loss limit, kill-switch cancel | `apps/worker/src/reconcile.ts` |
| **W8 Strategy** | Equity presets with affordable symbols, real signal tick feeding intents, horizon tuning for T+1 | `strategy-profile.ts`, `signal-tick.ts`, `packages/quant` |
| **W9 Mind map** | Market, order, re-price, reject, risk and performance cards | `signal-tick.ts`, mind-map UI |

W0 should land first; it does not depend on Webull API approval. W1 and the non-Webull parts of W4 and W5 can also start before approval arrives.

### 13.1 Implementation status (October 2026)

All ten milestones are implemented and tested against the mock broker and mock feed. Nothing has run against the real Webull sandbox yet (needs approved API keys).

| Phase | Status | Where it lives |
|---|---|---|
| W0 | Done. 17 ordered policy rules; live modes fail closed (`BROKER_NOT_CONFIGURED`, `LIVE_TRADING_DISABLED`, `BUDGET_REQUIRED`, `MARKET_CLOSED`); `LIVE_BROKER` readiness + prefer live connection; operator-only live-beta gate; `live-preflight` CLI | `core-domain/src/policy.ts`, `core-domain/src/live-readiness.ts`, `apps/worker/src/cli/live-beta.ts`, `apps/worker/src/cli/live-preflight.ts` |
| W1 | Done. Shared contract suite passes against the mock broker and, over HTTP, the sidecar | `packages/venues/src/broker-port.ts`, `contract-tests/` |
| W2 | Done, except the gRPC events subscriber: the reconciler polls order detail (the SDK documents it as authoritative). Token-bucket rate limit per App Key | `services/broker-sidecar/` |
| W3 | Done. Wizard: risk questionnaire, budget and loss limit, free data feeds, connect, 2FA token wait, cash-account pick, validation with sandbox test order, strategy, readiness checklist | `apps/web/src/app/dashboard/connect/webull/`, `api/v1/broker/*`, `api/v1/market-data/*`, `api/v1/risk-profile` |
| W4 | Done. Weekly `RiskRecommendation` card | `core-domain/src/risk.ts`, `quant/src/risk.ts` |
| W5 | Done. Alpaca, Tiingo, Finnhub, composite with per-source samples; comparison table in the wizard | `venues/src/market-data/` |
| W6 | Done. Idempotent placement with ID lookup on ambiguous errors; re-price attempts size against the original request | `apps/worker/src/execution.ts`, `lib/orders.ts` |
| W7 | Done. Re-price ladder, deadline and signal-decay cancels, close-of-day cancels, loss-limit trip, kill-switch cancel-all | `apps/worker/src/reconcile.ts` |
| W8 | Done. Equity presets (SPLG, SCHD, XLF, F, T, PFE, BAC, SOFI, INTC), 1h/24h mean-reversion signal, scheduler (ticks in market hours, reconcile every 30 s) | `strategy-profile.ts`, `signal-tick.ts`, `scheduler.ts` |
| W9 | Done. Typed card views: policy checklist, per-source quotes, limit price and fill chance, re-price, rejects, risk | `apps/web/src/app/dashboard/mind-map/card-view.tsx` |

Multi-user extension points already in place: credentials, adapter and environment are per `VenueConnection`; rate limits are per App Key in the sidecar; the live gate is per workspace; execution and reconcile workers run at concurrency 1 (shard by workspace later).

### 13.2 Runbook: first custodial account

**Alpaca (primary custodial path):**

1. `npm run docker:up` (set `SIDECAR_TOKEN`, `ENCRYPTION_KEY`, `AUTH_SECRET` in `.env`). Sidecar is optional for Alpaca-only.
2. Register → Getting Started (optional Alpaca **paper** keys) → hire a quant on paper until paper proof clears (≥50% hit-rate, n≥30).
3. **Connect**: risk questionnaire, $100 budget + loss limit, market data (Alpaca IEX auto-seeds when Alpaca broker keys are saved).
4. Connect Alpaca **paper** keys → **Validate + test order** (proves trading permission).
5. Operator: `npm run live-beta -- enable you@example.com`.
6. Fund the Alpaca **live** account. Create **Live** API Key ID/Secret (separate from paper). Connect them in Connect → Alpaca → Environment **Live** → validate (no live test order).
7. Dry-run: `npm run live-preflight -- you@example.com` — must print `READY` (read-only balance ping; no orders).
8. Connect checklist green → **Live (limited)…** → confirm → **Start bot**.
9. Day one: test **Kill on** (cancels open bot orders; does not flatten). `npm run live-beta -- disable you@example.com` forces paper.

**Webull (sidecar path):**

1. Same docker/env as above (`SIDECAR_TOKEN` required).
2. Connect Webull **sandbox** keys, approve 2FA in the Webull app, pick the **cash** account, **Validate + test order**.
3. Paper proof + operator live-beta as above.
4. Connect **live** Webull keys, validate, `npm run live-preflight -- you@example.com`, then **Live (limited)…**.

---

## 14. Open questions

1. **Multi-user future**: per-user App Keys work for personal use; a hosted multi-user product would need Webull's institutional or partner access and legal review. The same applies to free data tiers: Finnhub's free plan is personal use only, and other vendors' terms must be re-checked before any commercial launch.

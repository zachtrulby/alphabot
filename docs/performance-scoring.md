# Performance scoring (gamified agents)

Implements architecture v0.1 metric contract on top of Agent APIs: mode-scoped **hit-rate**, **profitUsd**, **profitVolumeUsd**, and **composite score**.

See also: [gamified-agents-architecture.md](./gamified-agents-architecture.md).

## Metric modes (lanes)

| `metricMode` | Writer | Source |
|--------------|--------|--------|
| `backtest` | Backtest queue | Monte Carlo `SimulationRun` → `scoreBacktestMetrics` |
| `paper` | Execution (paper sell) | Realized PnL vs paper avg cost |
| `shadow` | Signal tick (`SHADOW_MODE`) | Would-have lots marked vs later mid (`ShadowOpenLot`) |
| `live` | Broker fill apply (sell) | Bot book avg cost via `computeBotBook` |

Mode isolation is enforced with `assertMetricModeForBotMode` — paper never writes `live`.

## Definitions

| Metric | Formula |
|--------|---------|
| **hitRate** | `#hits / #scored decisions` (`pnlUsd > 0`) |
| **profitUsd** | Σ `pnlUsd` (signed). Backtest: `meanReturnPct/100 × maxNotionalUsd` |
| **profitVolumeUsd** | Σ `max(pnlUsd, 0)` (gross winning dollars) |
| **score** | `100 · hitRate · log10(10 + profitVolumeUsd) · min(1, decisionCount / 50)` |
| **eligibility** | `decisionCount < 10` → `insufficient_samples` |

**Scored decisions** exclude Floor-tape `hold` rows and flat open `buy` rows (`pnlUsd === 0`). Holds still appear on the tape; they no longer dilute hit-rate toward 0%.

### Hire / Live floors (product-safe defaults)

| Gate | Floor | Where |
|------|-------|--------|
| Office Hire composite | hit-rate ≥ **55%**, n ≥ **20** scored | `HIRE_MIN_*` in `@alphabot/core-domain` |
| Paper auto-pause | agent paper P/L ≤ **−$100** | worker tick + board inbox (trading autonomy) |
| Live readiness | paper ≥ **50%** hit-rate, n ≥ **30** | `liveReadiness` `PAPER_HIT_RATE` |

Paper-first: hire seeds never auto-promote Live. HR hire/fire stays propose-until-confirm.

`scoreFormulaVersion: 1`. Backtest snapshots use `unit: "simulated"`.

## Persistence

- Ledger: `AgentTradeOutcome` (`idempotencyKey`)
- Projections: `AgentMetricSnapshot` per `(agentId, metricMode, window, scopeKey)`
  - `scopeKey: ""` → agent-level rollup
  - `scopeKey: <agentVersionId>` → version-scoped rollup (recompute / dual-write refresh)
- Shadow: `ShadowOpenLot` until next quote resolve
- Mind-map attribution: `BotRun.agentId` / `BotRun.agentVersionId` (+ mirrored in `metaJson`); list/filter via `GET /api/v1/mind-map/runs?agentId=`

Pure helpers: `@alphabot/core-domain` (`summarizeOutcomes`, `computeAgentScore`, `botRunAttributionSchema`) and `@alphabot/quant` (`scoreBacktestMetrics`, `shadowMarkPnl`, `realizedPnlForLongClose`).

## Paper progression (Epic #46 Phase 1)

Deterministic XP / rank, win streaks, milestone badges, and marketplace graduation gates are derived **only** from verified `AgentTradeOutcome` rows (+ optional `AgentMetricSnapshot` rollups and active `AgentVersion.configHash`). No Prisma columns were added; compute on read via `computeAgentProgression` / `summarizeProgression` in `@alphabot/core-domain`.

| Surface | Payload |
|---------|---------|
| Floor card | Compact `progression` summary on `GET /api/v1/floor` |
| Quant desk | Full `progression` on `GET /api/v1/agents/:id` and `GET /api/v1/agents/:id/progression?mode=` |

### Rank ladder

`Rookie → Apprentice → Contender → Proven → Floor Elite` from XP (trades, hits, profit, consistency, drawdown discipline).

### Graduation gates (marketplace eligibility)

| Gate | Target |
|------|--------|
| Verified closed trades | ≥ `LIVE_MIN_PAPER_DECISIONS` (30) |
| Hit-rate | ≥ `HIRE_MIN_HIT_RATE` (55%) |
| Net PnL | > 0 |
| Max drawdown | ≤ 15% of peak cumulative equity |
| Version provenance | Active version has non-empty `configHash` |

All five must pass for `marketplaceEligible` (Phase 3 reuses this checklist).

## Runtime binding

- `BotInstance.agentVersionId` set on Agent version activate (and kept in sync on signal ticks)
- `StrategyProfile` create dual-writes `Agent` + `AgentVersion` (lazy backfill remains for legacy rows)
- `gamified_agents` feature flag: **absent defaults ON** (V2-exclusive); explicit `enabled: false` still disables routes

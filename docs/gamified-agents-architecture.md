# Gamified agents — systems architecture (v0.1 draft)

**Status:** Shared design draft for API, scoring, product, UX, and QA alignment.  
**Owner track:** Systems architecture (Getting Started / architecture).  
**Requirement:** Ease-of-use modifying agents; gamify by **hit-rate** and **profit** across **backtest**, **shadow**, **paper**, and **live**.  
**Code contracts:** `@alphabot/core-domain` → `gamified-agents.ts` (Zod schemas + scoring helpers).

This document is the contract. Downstream tracks should implement against it and file deltas as RFCs rather than inventing parallel models.

---

## 1. Goals and non-goals

### Goals

| Goal | Meaning |
|------|---------|
| **Easy agent edits** | Users change strategy knobs without fear of losing history; every meaningful change is a **version**. |
| **Mode-honest metrics** | Hit-rate and profit are always scoped to a **metric mode** so paper never looks like live. |
| **Comparable scores** | Leaderboards and “best agent” views use one scoring contract with explicit mode weights and eligibility. |
| **Fit the existing stack** | Extend `StrategyProfile`, `BotInstance`, `SimulationRun`, paper book, shadow intents, and live fills — do not replace the trading loop. |

### Non-goals (v1)

- Guaranteed profitability or “skill ratings” that claim predictive edge beyond observed outcomes.
- Cross-workspace social feed / chat.
- Real-money competitions or prize pools.
- Replacing the mind-map observability model (`BotRun` / cards / edges).

---

## 2. Mapping onto today

Alphabot already has the building blocks; gamification adds **identity + versioning + mode-scoped aggregates**, not a second bot.

| Existing concept | Role today | Gamification role |
|------------------|------------|-------------------|
| `StrategyProfile` + `configJson` (Zod `strategyProfileSchema` v1) | Active strategy knobs | Becomes the **immutable config blob** of an `AgentVersion` |
| `BotInstance` | Runtime process pointer | Continues to run; binds to an **active `AgentVersion`** |
| `Workspace.botMode` (`paper` \| `live_shadow` \| `live_limited` \| `live_full`) | Execution policy | Feeds **metric mode** (see §3.2) |
| `SimulationRun` + `BacktestMetrics` (`winRate`, Sharpe, …) | Monte Carlo backtest | Seeds **backtest** metric snapshots |
| `PaperPortfolio` + paper fills / `PnLUpdate` cards | Simulated book | Source of truth for **paper** profit |
| Shadow policy (`SHADOW_MODE` — no venue send) | Would-have intents | Source for **shadow** hit-rate / hypothetical profit |
| `BrokerOrder` fills + `computeBotBook` | Live / limited book | Source for **live** profit and hit-rate |
| `Workspace.pnlSinceBudgetStartUsd` | Loss-limit window | Remains risk control; **not** the leaderboard PnL series |

**Product language:** call the editable unit an **Agent**. Internally v1 may keep `StrategyProfile` rows as the persistence of versions (see §8 migration) so we do not fork config schemas.

---

## 3. Data model

### 3.1 Core entities

```text
Workspace
  └── Agent                    # durable identity users rename / favorite
        ├── AgentVersion[]     # immutable config + changelog
        ├── AgentMetricSnapshot[]   # rolled-up stats per metricMode × window
        └── (optional) AgentScore[] # denormalized leaderboard rows
BotInstance.strategyProfileId / agentVersionId
  └── runs ticks → OrderIntent / BrokerOrder / SimulationRun / MindMapCard
```

#### `Agent`

| Field | Type | Notes |
|-------|------|--------|
| `id` | cuid | |
| `workspaceId` | fk | Tenancy boundary (1 user ↔ 1 workspace today) |
| `slug` | string | Workspace-unique short name for URLs / MCP |
| `displayName` | string | Editable anytime (does not create a version) |
| `activeVersionId` | fk? | Version the bot should run |
| `origin` | `preset` \| `clone` \| `custom` | Ease-of-use provenance |
| `archivedAt` | datetime? | Soft-hide; metrics retained |

#### `AgentVersion` (immutable)

| Field | Type | Notes |
|-------|------|--------|
| `id` | cuid | |
| `agentId` | fk | |
| `version` | int | Monotonic per agent (1, 2, …) |
| `configJson` | Json | Must validate `strategyProfileSchema` (or successor) |
| `configHash` | string | sha256 of canonical JSON (like today’s `SimulationRun.profileHash`) |
| `changeSummary` | string? | User/system note (“raised maxNotionalUsd”) |
| `createdAt` | datetime | |
| `createdBy` | `user` \| `system` \| `preset` | |

**Ease-of-use rule:** editing knobs always **forks a new version** (draft → publish). Activating a version is an explicit action (`POST …/activate`). Display name / archive do **not** bump version.

**Drafts (optional v1.1):** `status: draft | published`. Only published versions may be activated or appear on public leaderboards. Drafts are private to the workspace.

#### `AgentMetricSnapshot`

Rolled aggregates — **never** mix modes in one row.

| Field | Type | Notes |
|-------|------|--------|
| `id` | cuid | |
| `agentId` | fk | |
| `agentVersionId` | fk? | Null = agent-level rollup across versions (product may hide) |
| `metricMode` | enum | `backtest` \| `paper` \| `shadow` \| `live` |
| `window` | enum | `all` \| `7d` \| `30d` \| `budget_period` |
| `hitRate` | float 0–1 | Defined in §5 |
| `profitUsd` | Decimal | Signed; definition in §5 |
| `profitVolumeUsd` | Decimal | Absolute profit contribution magnitude (see §5) |
| `tradeCount` | int | Closed round-trips or scored decisions |
| `decisionCount` | int | Denominator for hit-rate |
| `maxDrawdownPct` | float? | Optional parity with backtest |
| `sourceWatermark` | datetime | Last event included (idempotent rebuilds) |
| `computedAt` | datetime | |

**Uniqueness:** `(agentVersionId, metricMode, window)` when version-scoped; `(agentId, metricMode, window)` when version is null.

### 3.2 Metric mode vs bot mode

| `Workspace.botMode` / source | `metricMode` | What counts as a “fill” |
|------------------------------|--------------|-------------------------|
| `SimulationRun` / backtest queue | `backtest` | Monte Carlo / sim outcomes only |
| `paper` | `paper` | Paper portfolio fills |
| `live_shadow` | `shadow` | Hypothetical fills from subsequent quotes (no `BrokerOrder` send) |
| `live_limited` / `live_full` | `live` | Broker fills attributed to the bot book |

**Invariant:** Leaderboards and score cards **label `metricMode` prominently**. UI must not sum paper + live into one “profit” without an explicit “combined (weighted)” score that still shows components.

### 3.3 Event grain (append-only, for rebuilds)

Prefer deriving snapshots from existing tables first; add a thin attribution table only when needed:

#### `AgentTradeOutcome` (v1 recommended)

Written by worker when a scored outcome closes (paper fill that closes/reduces, shadow “would have filled”, live fill, or backtest path summary row).

| Field | Notes |
|-------|--------|
| `agentVersionId`, `workspaceId`, `metricMode` | Required |
| `symbol`, `side` | |
| `decisionAt`, `resolvedAt` | |
| `hit` | boolean — see §5 |
| `pnlUsd` | Incremental realized (or marked) PnL for this outcome |
| `notionalUsd` | |
| `orderIntentId` / `brokerOrderId` / `simulationRunId` | Provenance |
| `botRunId` | Mind-map link |

This table is the **scoring ledger**. Snapshots are projections.

---

## 4. API contracts

All routes are workspace-scoped via session (same as `/api/v1/workspace`). JSON field names below are the shared contract; Zod schemas live in `@alphabot/core-domain` (see §9 scaffolding).

### 4.1 Agents CRUD / versions

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/v1/agents` | List agents + active version summary + headline metrics |
| `POST` | `/api/v1/agents` | Create from preset or blank (`origin`, `displayName`, initial `config`) |
| `GET` | `/api/v1/agents/:id` | Agent + versions (pagination) + metric snapshots |
| `PATCH` | `/api/v1/agents/:id` | `displayName`, archive — **no config** |
| `POST` | `/api/v1/agents/:id/versions` | Publish new version from `config` (+ optional `changeSummary`) |
| `POST` | `/api/v1/agents/:id/versions/:versionId/activate` | Point bot at version; sync `StrategyProfile` / `BotInstance` |
| `POST` | `/api/v1/agents/:id/clone` | New agent copying latest (or specified) version |

**Activate semantics:** atomic: write `activeVersionId`, upsert/activate backing `StrategyProfile` with same `configJson`, attach `BotInstance.strategyProfileId`. Emit `AuditEvent`. Do not reset paper portfolio or live budget unless the client sends an explicit `resetPaper: true` / risk confirm (default **preserve** books).

### 4.2 Metrics & leaderboards

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/v1/agents/:id/metrics?mode=&window=` | Snapshots for one agent |
| `GET` | `/api/v1/agents/:id/outcomes?mode=&cursor=` | Ledger page (QA / explainability) |
| `GET` | `/api/v1/agents/:id/progression?mode=` | XP / streaks / badges / marketplace graduation (Phase 1) |
| `GET` | `/api/v1/leaderboard?mode=&window=&scope=` | Ranked rows |
| `POST` | `/api/v1/agents/:id/metrics/recompute` | Ops/QA rebuild from ledger (idempotent) |

Floor aggregate `GET /api/v1/floor` also embeds a compact `progression` summary per agent (additive; existing fields unchanged).

**Leaderboard query**

- `mode`: required (`backtest` \| `paper` \| `shadow` \| `live`) — **no default “all modes mixed”**
- `window`: default `30d`
- `scope`: `workspace` (default, v1) \| `global` (feature-flagged; anonymized display names)

**Row shape**

```ts
type LeaderboardRow = {
  rank: number;
  agentId: string;
  displayName: string;
  version: number;
  metricMode: MetricMode;
  window: MetricWindow;
  hitRate: number;
  profitUsd: number;
  profitVolumeUsd: number;
  score: number;          // §5.3
  tradeCount: number;
  eligibility: "ok" | "insufficient_samples" | "mode_mismatch";
};
```

### 4.3 Compatibility

Until UI fully migrates:

- Keep `/api/v1/strategy-profiles` working; activating a profile **also** ensures an `Agent`/`AgentVersion` exists (lazy backfill).
- Keep `/api/v1/simulation-runs` and `/api/v1/backtest`; on completion, writer upserts a `backtest` snapshot for the active version.
- Getting Started: mention gamification **only** if onboarding must surface hit-rate/profit (see §10) — otherwise leave walkthrough paper-first.

---

## 5. Scoring definitions

### 5.1 Hit-rate

**Definition (v1):** among **scored decisions** in the window,

\[
\mathrm{hitRate} = \frac{\#\{\text{hit}\}}{\#\{\text{scored decisions}\}}
\]

| Mode | Scored decision | Hit |
|------|-----------------|-----|
| **backtest** | Terminal path (or discrete trade proxy from MC summary) | Path/trade return \(> 0\) after fees/slippage (align with `BacktestMetrics.winRate`) |
| **paper** | Closed round-trip **or** sell that realizes PnL; optionally include timed marks if product wants — **default: realized only** | Realized `pnlUsd` \(> 0\) |
| **shadow** | Intent that policy would allow, resolved against later quotes (“would have filled” / expired) | Hypothetical realized PnL \(> 0\) if filled; misses if never fillable |
| **live** | Bot-attributed closed round-trip / realizing sell (`computeBotBook` fills) | Realized `pnlUsd` \(> 0\) |

**Exclusions (all modes):** holds with no order; policy rejects (`SHADOW_MODE` is not a reject in shadow — shadow intents are scored); kill-switch blocks; user-manual broker fills not in bot book.

**Minimum samples:** `decisionCount < 10` → `eligibility: insufficient_samples` (shown, not ranked).

### 5.2 Profit and profit volume

| Metric | Definition |
|--------|------------|
| `profitUsd` | Sum of outcome `pnlUsd` in window (signed). Live/paper use bot book realized (+ optional unrealized flag; **leaderboard default = realized only**). |
| `profitVolumeUsd` | Sum of `max(pnlUsd, 0)` **or** sum of `|pnlUsd|` — **choose one and stick to it.** **v1 decision: sum of positive `pnlUsd` only** (“profit volume” = gross winning dollars). Losing dollars affect `profitUsd` and drawdown, not volume. |

Backtest: map MC `meanReturnPct` × reference notional into `profitUsd` for display, but mark `unit: "simulated"` in API meta so product does not imply cash.

### 5.3 Composite score (leaderboard)

Single scalar for ranking within one `metricMode` + `window`:

\[
\mathrm{score} = 100 \cdot \mathrm{hitRate} \cdot \log_{10}(10 + \mathrm{profitVolumeUsd}) \cdot \mathrm{sampleFactor}
\]

- `sampleFactor = min(1, decisionCount / 50)` — soft ramp so tiny samples cannot dominate.
- **Do not** cross-multiply modes. Optional “career” badge later: weighted sum with fixed weights `{ backtest: 0.1, paper: 0.25, shadow: 0.25, live: 0.4 }` only on an explicit `mode=career` board (feature-flagged).

Scoring package owns pure functions; worker only supplies ledger rows.

---

## 6. Runtime fit (paper / shadow / live / backtest)

```text
Preset / clone / edit  →  AgentVersion (immutable)
         ↓ activate
   StrategyProfile + BotInstance
         ↓
   Scheduler / signal tick / mind-map cards
         ↓
   Policy (mode-aware) → OrderIntent
         ↓
   paper fill | shadow resolve | live BrokerOrder | backtest SimulationRun
         ↓
   AgentTradeOutcome  →  AgentMetricSnapshot  →  Leaderboard API
```

| Mode | Writer | Notes |
|------|--------|-------|
| Paper | `execution` path on paper fill / realizing sell | Same place `PnLUpdate` cards are emitted |
| Shadow | Resolver job or reconcile-style pass on quotes after shadow intents | Must reuse README “shadow replay” semantics |
| Live | On fill / close in reconcile + `computeBotBook` | Exclude non-bot positions |
| Backtest | `backtest` queue after `runMonteCarloBacktest` | Also store raw `metricsJson` as today |

**Mind map:** add optional performance card type later (`AgentScoreCard`) linking to snapshot ids — not required for v1 API.

---

## 7. Safety, fairness, migration

### 7.1 Safety

- **Mode isolation:** never write `metricMode=live` from paper fills.
- **Budget / loss limit unchanged:** gamification reads PnL; it does not relax `evaluateOrderIntent`.
- **Activate does not auto-promote to live.** Mode changes stay on `PATCH /api/v1/workspace`.
- **Global leaderboard:** feature flag; default off; strip emails; allow opt-out per agent.
- **Recompute is idempotent** via `sourceWatermark` + deterministic outcome ids (e.g. hash of provenance fk + mode).

### 7.2 Fairness

- Separate boards per mode and window.
- `insufficient_samples` excluded from rank assignment (still visible in “your agents”).
- Backtest board labeled **simulated**; different visual treatment in UX.

### 7.3 Migration

1. **Lazy backfill:** on first agents list/activate, for each `StrategyProfile` create `Agent` + `AgentVersion` v1 with same `configJson` / hash; set active if `isActive`.
2. **Historical metrics:** optional offline job from `SimulationRun`, paper ledger, broker fills — not blocking API ship.
3. **No breaking change** to `botMode`, policy, or paper portfolio schema in the first PR.
4. **Feature flag** `gamified_agents` (workspace `FeatureFlag`) gates new routes/UI; core types can land earlier.

---

## 8. Workstream guidance

### Backend

- Add Prisma models + migration behind deploy; dual-write outcomes from existing worker paths.
- Implement routes in `apps/web` BFF with Zod from core-domain.
- Prefer projections over heavy joins on dashboard poll.

### Scoring

- Own pure module: `hitRate`, `profitVolumeUsd`, `score`, eligibility.
- Golden tests: mixed wins/losses; shadow non-fills; live vs manual broker sells; backtest `winRate` parity.
- Document formula version in snapshot rows later (`scoreFormulaVersion: 1`) if formula changes.

### Product / UX

- Primary loop: **edit → new version → activate → watch mode-scoped hit-rate & profit**.
- Leaderboard entry points: dashboard strip + agent detail; mind-map remains the “why” surface.
- Never show a single number that mixes paper and live without disclosure.
- Partner with architecture on copy: “Shadow score” ≠ “Live score”.

### QA

- Cases: version fork preserves old snapshot rows; activate mid-session; mode switch does not reattribute past outcomes; recompute matches live projection; flag off hides routes; min-sample gating; tenancy (workspace A cannot read B).

### Getting Started

- **No mandatory onboarding change** for v1 scaffolding.
- If product adds a gamification beat: one line after first paper fills — “Your agent’s paper hit-rate and profit update as fills close” — linking to agent metrics, not leaderboard.

---

## 9. Scaffolding / shared types (implementation note)

Land first in `@alphabot/core-domain`:

- `metricModeSchema`, `metricWindowSchema`
- `agentConfig` reuse of `strategyProfileSchema`
- `leaderboardQuerySchema`, `leaderboardRowSchema`
- `agentMetricsSchema`, scoring helpers + tests

Prisma models and HTTP routes follow in the same or immediate follow-up PR. This doc is the behavioral source of truth even before tables exist.

---

## 10. Open questions (resolve in UX / product sync)

1. Round-trip vs per-fill hit definition for paper/live — **default realized round-trip**; confirm with UX.
2. Whether drafts exist in v1 or only publish-on-save.
3. Global leaderboard timeline (flag default off until privacy review).
4. Career (multi-mode) board weight set — proposed in §5.3, not required for v1.

---

## 11. Document history

| Version | Date | Notes |
|---------|------|-------|
| v0.1 | 2026-11-21 | First shared draft to unblock API, scoring, product, QA |

# Alphabot V2 Plan — Autonomous Trading & Observable “Mind Map”

This document defines **V2 scope**, **UX principles**, **architecture**, and **delivery phases**. It builds on the existing stack (Next.js BFF, Postgres tenancy, BullMQ workers, `StrategyProfile`, policy engine, venue adapters, quant package, MCP tools).

---

## 1. Goals

| Goal | V2 intent |
|------|-----------|
| **Autonomous trading** | Closed loop: market/sentiment inputs → signals from quant backplane → policy → venue execution (within caps), not only manual intents. |
| **Human follow-along** | Any user can **open one bot instance** and **follow** how it thinks and acts **without reading logs**. |
| **Mind map + cards** | Primary UI is a **visual graph**: **cards** as nodes, **connections** as edges. The metaphor is **Markov-chain–like**: **states** (cards) and **transitions** (edges), optionally showing **weights or probabilities** when the system exposes them. |
| **Reasoning + actions + results** | Each transition carries **why** (structured reasoning), **what** (orders/intents), and **outcome** (fill, reject, PnL snapshot). |

**Non-goals for V2 (unless separately scoped):** licensed custody of user fiat/crypto off-exchange; multi-tenant prop desks; guaranteed profitability.

---

## 2. UX principles

### 2.1 Mind map as the main surface

- **One canvas per `BotInstance`** (or per workspace if only one bot): zoom/pan, collapse subtrees.
- **Cards** are first-class: each card has a **type**, **timestamp**, **summary**, **detail drawer**, and **links** to raw artifacts (OHLCV slice hash, MC seed, policy decision JSON).
- **Edges** show **flow of causality**: *Data → Features → Belief / regime → Proposal → Policy → Execution → Market feedback → Updated belief.*

### 2.2 “Markov-chain” semantics (design clarity)

**Product language:** *States and transitions.*

- **States (cards):** discrete stages the bot passes through on each tick or event (e.g. `IngestedBar`, `CovarianceUpdated`, `SignalGenerated`, `IntentCreated`, `OrderFilled`).
- **Transitions (edges):** moves between states. Where the quant layer produces **probabilities** (e.g. regime classifier, MC marginal over next-step action), the UI may show **edge labels** (e.g. \(p = 0.31\)) as *model outputs*, not promises of live edge.
- **Implementation note:** The runtime pipeline can be modeled as a **DAG** (deterministic wiring) with **optional stochastic overlays** (MC / regime). The mind map **visualizes** both: solid edges for *actual path taken* on a tick; dashed or annotated edges for *alternative branches* when the engine emits them.

This gives users an intuitive **chain** they can follow while staying honest about what is *observed path* vs *sampled alternatives*.

### 2.3 Performance “cards”

- **Performance** appears as **cards attached to time windows** (session, day, week) and/or **linked to subtrees** (e.g. “all outcomes under `SignalGenerated` for BTC/USDT”).
- Metrics: exposure vs budget, realized/unrealized PnL (when available), hit rate of proposals approved vs rejected, slippage vs model, drawdown vs `StrategyProfile` caps.

---

## 3. Conceptual architecture

```mermaid
flowchart LR
  subgraph ingest [Ingest]
    M[Market_and_sentiment]
  end
  subgraph quant [Quant_backplane]
    F[Features_and_covariance]
    S[Signals_and_MC]
  end
  subgraph decide [Decide]
    P[Policy_and_budget]
  end
  subgraph execute [Execute]
    V[Venue_adapters]
  end
  subgraph observe [Observe]
    R[Results_and_reconcile]
  end
  subgraph ui [Mind_map_UI]
    C[Cards_and_edges_stream]
  end
  M --> F --> S --> P --> V --> R
  S -.-> C
  P -.-> C
  V -.-> C
  R -.-> C
```

Every stage **emits structured events** consumed by:

1. **Persistence** (Postgres + optional object store for heavy blobs).
2. **Real-time channel** (SSE or WebSocket) for the live mind map.
3. **Optional** MCP tools (`explain_trace`, `get_card`, `list_recent_transitions`) for agents—read-only or proposal-only per policy.

---

## 4. Data model (high level)

New or extended entities (names indicative):

| Concept | Purpose |
|---------|---------|
| **`BotRun` / tick identifier** | Groups all cards for one scheduler tick or event (`runId`, `startedAt`, `symbol`, `workspaceId`). |
| **`MindMapCard`** | Node: `id`, `runId`, `type` (enum), `title`, `payloadJson`, `createdAt`, optional `parentCardId` for hierarchy within a run. |
| **`MindMapEdge`** | Directed edge: `fromCardId`, `toCardId`, `kind` (`causal`, `alternative_branch`, `performance_link`), optional `weight` / `label`. |
| **`TradeReasoning`** | Normalized slice of `payloadJson` for search: decision codes, feature vector summary, policy codes, human-readable summary string. |
| **`ExecutionOutcome`** | Link to `OrderIntent` / venue fill id, status, fees, slippage; referenced by result cards. |

**Indexes:** `(workspaceId, createdAt)`, `(runId)`, `(botInstanceId, createdAt)` for fast timeline and graph loads.

---

## 5. Runtime: autonomous loop + observability

### 5.1 Scheduler / workers

- **Signal worker** (cron or queue): pull latest OHLCV + sentiment → call quant (`features`, covariance, MC, rules) → emit **reasoning cards** + **proposal**.
- **Execution path:** unchanged pattern: create **`OrderIntent`** → policy (budget, kill switch, mode) → executor → venue.
- **Feedback worker:** after fill or reject, emit **outcome cards**, update performance aggregates, optionally **loop back** as an edge to the next tick’s data cards (closing the Markov loop visually).

### 5.2 Budget / spend limit (V2 emphasis)

- **Trading budget** (e.g. user sets **$100 max** concurrent or per-day notional): stored on `Workspace` or `BotInstance`, enforced in policy **before** intent creation.
- **Deposit:** unless entering custodial scope, **“deposit” = funds on the exchange + user confirms API permission**; Alphabot only tracks **allocated budget** in-app. (Document clearly in UI.)

---

## 6. UI specification (mind map)

### 6.1 Layout

- **Canvas:** pan/zoom; minimap; filter by run, symbol, card type, time range.
- **Card types** (examples): `MarketSnapshot`, `FeatureVector`, `RegimeOrCovariance`, `MonteCarloSummary`, `Signal`, `PolicyDecision`, `OrderIntent`, `VenueResponse`, `PnLUpdate`, `ErrorOrReject`.
- **Edges:** color/style by `kind`; tooltip with transition metadata (timestamp, weight if any, policy code).

### 6.2 Card content

- **Front:** icon, one-line summary, severity/color for errors or rejects.
- **Drawer:** structured sections — **Reasoning** (bullets from engine), **Numbers** (key metrics), **Actions** (links to orders), **Results** (fills, reject reasons).

### 6.3 Performance overlay

- **Summary strip** or **sidebar**: KPIs tied to the **selected subtree** or **last N runs**.
- Optional **comparison**: two runs side-by-side (same `StrategyProfile` hash, different seeds or dates).

---

## 7. Tech choices (suggested)

| Area | Suggestion |
|------|------------|
| Graph UI | **React Flow** (or similar) for nodes/edges; card chrome as custom nodes. |
| Real-time | **SSE** first (simpler ops); WebSocket if multiple subscribers or bi-directional needs grow. |
| Event schema | **Versioned JSON** (`schemaVersion` in payload) for forward compatibility. |
| Canvas state | URL query params for `runId` / focus card for shareable links. |

---

## 8. Phased delivery

| Phase | Deliverable |
|-------|-------------|
| **V2.0** | Event model + DB tables + append-only **run timeline API**; minimal **list/timeline UI** (no graph yet); signal worker stub emitting synthetic cards end-to-end. |
| **V2.1** | **Mind map canvas** with cards + causal edges; live stream; reasoning drawer; link intents/outcomes. |
| **V2.2** | **Trading budget** + autonomous loop on **paper**; performance cards; filters. |
| **V2.3** | **Live_limited** execution path to one CEX with reconciliation; edge labels for MC/regime where available. |
| **V2.4** | Markov-style **branch visualization** (alternative MC paths / regime branches) where engine emits them; polish and exports (PNG/JSON trace). |

---

## 9. Risks & disclosures

- **Regulatory:** delegated API trading with user-owned exchange accounts still requires clear **risk disclosure** and **exchange ToS** compliance.
- **Model honesty:** edge weights on the map are **model outputs** or **historical frequencies**, not guarantees of future performance.
- **Privacy:** mind-map payloads may contain strategy parameters; **RBAC** and **no cross-tenant** reads remain mandatory.

---

## 10. Open decisions (to lock before build)

1. **Single global graph** vs **per-symbol subgraphs** on one canvas.
2. **Retention:** how long to keep card rows and large payloads (tiers / TTL).
3. **Branch visualization:** require engine to emit **explicit alternative outcomes** per tick, or **phase to V2.4** only.

---

## Summary

V2 centers on an **observable, card-based mind map** wired as a **state/transition** narrative (Markov-inspired), backed by a **unified event stream** from ingest → quant → policy → execution → outcomes. **Autonomous trading** is layered with **explicit budgets** and **human-readable reasoning** on every material transition so users can **follow the bot** and **judge performance** from the same surface.

---

## Implementation status (repo)

**V2.0 (started):**

- **Schema:** `Workspace.tradingBudgetUsd` / `tradingBudgetConsumedUsd`; `BotRun`, `MindMapCard`, `MindMapEdge` with tenant-scoped indexes.
- **Workers:** BullMQ queue `signal` + stub **`processSignalTick`** (linear causal chain of cards for each tick).
- **API:** `GET /api/v1/mind-map/runs`, `GET /api/v1/mind-map/runs/[runId]`, `POST /api/v1/mind-map/tick`; workspace exposes/patches trading budget.
- **UI:** Dashboard links to **`/dashboard/mind-map`** — run list, transition list, card timeline with payloads.

Apply DB changes: `npm run db:push` (or migrate) after pulling. Requires **Redis + worker** running for tick jobs to persist cards.


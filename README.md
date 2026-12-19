# Alphabot

**Alphabot** is a VC-style trading HQ sim. You play quantitative analytics / floor manager on **Ticker House**: hire AI quants as bot pilots, run them on paper first, and go live only when you opt in through a brokerage account you already own.

Money stays with the broker. Alphabot holds encrypted API credentials, respects a budget you set, and never withdraws funds. Not investment advice — software for your own account.

---

## Showcase

Paper-first path from novice setup to multi-quant desks and HQ Simulation Lab — no live broker keys required.

![Ticker House Campus](media/showcase/02-ticker-house-campus.png)

| Screen | Preview |
|---|---|
| Easy paper setup | [Getting Started](media/showcase/01-easy-setup.png) |
| Trading Floor | [Floor](media/showcase/03-trading-floor.png) |
| Live Quant Desk | [Desk](media/showcase/04-live-quant-desk.png) |
| HQ · Simulation Lab | [HQ](media/showcase/05-trading-hq-sim-lab.png) |

**Trailer** (~60s): [`media/showcase/alphabot-product-trailer.mp4`](media/showcase/alphabot-product-trailer.mp4) · also on the [docs showcase](https://zachtrulby.github.io/alphabot/showcase/) (WebM + stills).

Re-record: `npm run showcase:seed` → start web → `npm run showcase:capture` → `npm run showcase:trailer` (see [`scripts/showcase/README.md`](scripts/showcase/README.md)).

---

## Getting started

```bash
cp .env.example .env
# Set ENCRYPTION_KEY, AUTH_SECRET, SIDECAR_TOKEN (openssl rand …), and NEXTAUTH_URL
npm run docker:up
```

1. Open [http://localhost:3000](http://localhost:3000) → **Register**
2. Getting Started → optional **Alpaca** connect (or Webull / **Skip**) → land on **Campus**
3. Enter the **Trading Floor** → **Hire Basic strategy**
4. Stay on **paper** (default ~$100k sim portfolio; broker keys optional, Live stays off)

That’s it for first paper trades. Product docs (static GitHub Pages): [zachtrulby.github.io/alphabot](https://zachtrulby.github.io/alphabot/) — linked one-way from Campus / Getting Started / Connect. Local preview: `npm run docs:preview`. Ops detail: [`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md).

<details>
<summary>Host-native (Node 22)</summary>

`npm install` → `npm run db:push` → `npm run dev`. Postgres and Redis must match `.env`. Docker is the documented path.

</details>

---

## Campus

Authenticated home is the **Ticker House** campus map. Rooms map who decides and who executes: the board owns trading calls; you (President) clear Hire / Modify / Fire; quants fill from desks you staff.

| Room | Route | Job |
|---|---|---|
| **Campus** | `/dashboard/campus` | HQ map — enter rooms |
| **Trading Floor** | `/dashboard/floor` | Running quants · Hire / Modify / Fire · open a desk |
| **Live Desk** | `/dashboard/floor/[id]` | One quant: chart, tape, PnL, Why |
| **HQ / Sim Lab** | `/dashboard/hq` | Event queue · decision thoughts · animated handoffs |
| **Manager’s Office** | `/dashboard/floor/office` | Board reports · hiring candidates |
| **Boardroom** | `/dashboard/committee` | Steering evals · HR proposals |
| **Wall of Legacies** | `/dashboard/legacies` | Fired quants — soft-archived, recoverable |

**Hire** creates a quant. **Modify** changes its contract. **Fire** stops it and archives to Legacies (restorable). Up to **20** quants can trade at once.

---

## Safety

- **Paper is the default** after register — no broker keys required.
- **Kill switch** stops trading quants and cancels their open orders (does not flatten positions).
- **Live** requires Connect checklist (including a validated **live** brokerage connection) + explicit confirm; live beta is operator-gated (`npm run live-beta -- enable you@example.com`).
- Dry-run before live: `npm run live-preflight -- you@example.com` (read-only balances; no orders).

Broker keys live in the UI (Connect / Getting Started), encrypted per workspace — never in `.env`. Custodial runbook: [`docs/WEBULL_PLAN.md`](docs/WEBULL_PLAN.md) §13.2.

---

## Develop

| Path | Role |
|---|---|
| `apps/web` | Next.js UI + HTTP API |
| `apps/worker` | Signal, execution, reconcile, scheduler |
| `packages/*` | Domain, quant math, venue ports |
| `services/broker-sidecar` | Python Webull wrapper (Docker network only) |

```bash
npm test
npm run build
```

More: [`docs/quick-start-paper-trading.md`](docs/quick-start-paper-trading.md) · [`docs/WEBULL_PLAN.md`](docs/WEBULL_PLAN.md) · [`docs/gamified-agents-architecture.md`](docs/gamified-agents-architecture.md)

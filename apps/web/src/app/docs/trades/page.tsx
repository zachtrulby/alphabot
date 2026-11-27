import Link from "next/link";

export default function DocsTradesPage() {
  return (
    <article className="docs-article">
      <h1>What kinds of trades</h1>
      <p>
        Alphabot quants are <strong>rules-based</strong>: each hired bot follows a published contract (symbols, risk
        dials, strategy version). They are not discretionary chat bots placing random tickets.
      </p>

      <h2>Paper vs Live</h2>
      <ul>
        <li>
          <strong>Paper</strong> (default) — fills against quotes into a simulated portfolio (~$100k cash after
          register). No broker keys required. Skip is fine forever.
        </li>
        <li>
          <strong>Live</strong> — real orders in a brokerage account you already own, only after Connect readiness, kill
          switch off, and an explicit confirm. Live beta is operator-gated. Never implied as required.
        </li>
      </ul>
      <p className="muted">
        Connecting Alpaca or Webull stores credentials for a later Live path; it does not switch you out of paper by
        itself. See <Link href="/docs/accounts">Broker &amp; market accounts</Link>.
      </p>

      <h2>Holds and fills</h2>
      <p>
        Most decision ticks end in a <strong>HOLD</strong> — no order. That is normal. When policy allows a trade, the
        system creates an order intent; paper fills at the ask (buys) or bid (sells). Watch:
      </p>
      <ul>
        <li>
          <strong>Live desk tape</strong> — recent activity for that quant.
        </li>
        <li>
          <strong>Mind map</strong> — decision cards ending in policy / PnL updates when a fill lands.
        </li>
        <li>
          <strong>Paper portfolio</strong> — cash and positions after fills.
        </li>
      </ul>

      <h2>Rules-based quant behavior</h2>
      <p>
        On each tick a quant snapshots market features, scores a signal, and runs through policy (budget, loss limit,
        kill switch, mode). Allowed intents submit; blocked ones show up as policy rejects — not silent failures. Hire
        / Modify changes the contract; Fire archives the quant to Legacies.
      </p>
      <p>
        Concurrent quants can run together (ceiling 20). Start/stop lives on the floor cards, Getting Started, Campus
        safety bar, and Connect’s Go live step (keep mode Paper there for paper runs).
      </p>

      <p className="docs-callout" role="note">
        Not investment advice. Alphabot is software for accounts you control. Prefer paper until you understand holds,
        fills, and the kill switch.
      </p>
    </article>
  );
}

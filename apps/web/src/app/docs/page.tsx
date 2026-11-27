import Link from "next/link";

export default function DocsHomePage() {
  return (
    <article className="docs-article">
      <h1>Alphabot docs</h1>
      <p>
        Alphabot is the Ticker House campus: hire AI quants on the Trading Floor, run them on{" "}
        <strong>paper</strong> by default, and connect a brokerage only when you want a path toward Live later.
      </p>
      <p className="muted">
        These pages stay short and product-facing. Ops detail for local docker/paper loops lives in the repo{" "}
        <code>docs/quick-start-paper-trading.md</code>.
      </p>

      <ul className="docs-card-list">
        <li>
          <Link href="/docs/accounts">
            <strong>Broker &amp; market accounts</strong>
            <span className="muted">Alpaca · Webull · Skip — stay on paper without a broker</span>
          </Link>
        </li>
        <li>
          <Link href="/docs/floor">
            <strong>Trading Floor get-started</strong>
            <span className="muted">Hire · paper · kill switch · Live desk · Office / Boardroom</span>
          </Link>
        </li>
        <li>
          <Link href="/docs/trades">
            <strong>What kinds of trades</strong>
            <span className="muted">Paper vs Live · holds &amp; fills · rules-based quants</span>
          </Link>
        </li>
      </ul>

      <p className="docs-callout" role="note">
        <strong>Paper first.</strong> Skip is a valid first-run choice. Connecting Alpaca or Webull stores keys for
        later — it does not turn Live on. Live always needs Connect readiness plus an explicit confirm with the kill
        switch off.
      </p>
    </article>
  );
}

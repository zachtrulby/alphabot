import Link from "next/link";
import { ALPACA_LINKS, WEBULL_LINKS } from "@/lib/onboarding";

export default function DocsAccountsPage() {
  return (
    <article className="docs-article">
      <h1>Broker &amp; market accounts</h1>
      <p>
        Alphabot can run entirely on its built-in <strong>paper</strong> portfolio. Broker keys are optional: use them
        when you want real quotes or a later Live path. Money stays at the broker; Alphabot only holds encrypted API
        credentials.
      </p>

      <h2>Skip</h2>
      <p>
        In <Link href="/dashboard/getting-started">Getting Started</Link>, <strong>Skip for now</strong> means: stay on
        Alphabot paper, do not connect a brokerage, and continue into Campus / Floor. Skip is recommended for first
        runs. You can link Alpaca or Webull later from{" "}
        <Link href="/dashboard/connect/webull">Connect</Link>. Skipping never blocks paper trading and never enables
        Live.
      </p>

      <h2>Alpaca (primary)</h2>
      <p>
        Alpaca is the primary optional broker. A free paper account is enough to store API keys and see cash balance.
        Connecting does <strong>not</strong> flip Live on.
      </p>
      <ol>
        <li>
          Create a paper account at{" "}
          <a href={ALPACA_LINKS.signup} target="_blank" rel="noreferrer">
            Alpaca signup
          </a>
          .
        </li>
        <li>
          Open the{" "}
          <a href={ALPACA_LINKS.apiKeys} target="_blank" rel="noreferrer">
            paper API keys
          </a>{" "}
          page and copy <strong>Key ID</strong> + <strong>Secret</strong>.
        </li>
        <li>
          Paste them in Getting Started (Broker stage) or Connect → <strong>Alpaca</strong>. Environment defaults to
          sandbox / paper.
        </li>
        <li>Validate the connection. Keys are encrypted per workspace — never put them in <code>.env</code>.</li>
      </ol>
      <p className="muted">
        Official guide:{" "}
        <a href={ALPACA_LINKS.docs} target="_blank" rel="noreferrer">
          Alpaca getting started
        </a>
        .
      </p>

      <h2>Webull</h2>
      <p>
        Webull sandbox OpenAPI is also available. Use App Key / Secret from Webull’s developer portal. Sandbox approval
        can take time — Skip and return from Connect when keys are ready. Mock broker remains available for paper
        demos.
      </p>
      <ol>
        <li>
          Apply at the{" "}
          <a href={WEBULL_LINKS.developerPortal} target="_blank" rel="noreferrer">
            Webull developer portal
          </a>
          .
        </li>
        <li>
          Follow Webull’s{" "}
          <a href={WEBULL_LINKS.apiApplication} target="_blank" rel="noreferrer">
            individual API application
          </a>{" "}
          and{" "}
          <a href={WEBULL_LINKS.authOverview} target="_blank" rel="noreferrer">
            auth overview
          </a>
          .
        </li>
        <li>
          Enter App Key / Secret under Getting Started or Connect → <strong>Webull</strong>, then validate.
        </li>
      </ol>

      <h2>Market data</h2>
      <p>
        Paper ticks can use the built-in <strong>mock feed</strong> (Getting Started → Quotes). Connect also offers free
        real-time vendors (including Alpaca IEX) when you want live quotes without going Live on orders.
      </p>

      <p className="docs-callout" role="note">
        <strong>Live stays gated.</strong> Stored broker credentials prepare a later path. Enabling Live still requires
        the Connect checklist, kill switch off, and an explicit “Are you sure?” confirmation.
      </p>
    </article>
  );
}

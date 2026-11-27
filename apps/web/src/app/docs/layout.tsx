import type { Metadata } from "next";
import Link from "next/link";
import { DocsNav } from "./docs-nav";

export const metadata: Metadata = {
  title: "Alphabot Docs",
  description: "Broker setup, Trading Floor get-started, and what Alphabot trades look like — paper first.",
};

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="docs-shell">
      <header className="docs-header">
        <div>
          <p className="docs-kicker">Alphabot · Ticker House</p>
          <Link className="docs-brand" href="/docs">
            Docs
          </Link>
          <p className="docs-lede muted">
            Paper-first guides for accounts, the Floor, and how trades work. Live is never required.
          </p>
        </div>
        <div className="docs-header-actions">
          <DocsNav />
          <Link className="btn btn-ghost" href="/dashboard/campus">
            Back to Campus
          </Link>
        </div>
      </header>
      <div className="docs-body">{children}</div>
      <footer className="docs-footer muted">
        <Link href="/docs">Docs home</Link>
        <span aria-hidden>·</span>
        <Link href="/dashboard/campus">Campus</Link>
        <span aria-hidden>·</span>
        <Link href="/dashboard/getting-started">Getting Started</Link>
        <span aria-hidden>·</span>
        <Link href="/dashboard/connect/webull">Connect</Link>
      </footer>
    </div>
  );
}

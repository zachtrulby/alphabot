import Link from "next/link";
import { DocsLink } from "@/components/docs-link";

export default function HomePage() {
  return (
    <main style={{ maxWidth: 720, margin: "4rem auto", padding: "0 1.25rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>Alphabot</h1>
      <p className="muted" style={{ marginBottom: "2rem" }}>
        Ticker House — a live virtual trading floor. Hire quants on the Floor, clear HR in the
        Boardroom, and follow every decision from market to fill — with policy-gated execution in a
        brokerage account you already own.
      </p>
      <div className="row">
        <Link className="btn" href="/register">
          Get started
        </Link>
        <Link className="btn btn-ghost" href="/login">
          Sign in
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/campus">
          Campus
        </Link>
        <DocsLink className="btn btn-ghost">Docs</DocsLink>
      </div>
    </main>
  );
}

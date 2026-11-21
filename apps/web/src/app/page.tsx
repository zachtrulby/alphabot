import Link from "next/link";

export default function HomePage() {
  return (
    <main style={{ maxWidth: 720, margin: "4rem auto", padding: "0 1.25rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>Alphabot</h1>
      <p className="muted" style={{ marginBottom: "2rem" }}>
        Algorithmic trading workspace for quants: create custom strategy bots at scale, rate
        performance objectively, and improve from every fill — with policy-gated execution and a
        live mind map of every decision.
      </p>
      <div className="row">
        <Link className="btn" href="/register">
          Get started
        </Link>
        <Link className="btn btn-ghost" href="/login">
          Sign in
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/getting-started">
          Getting Started
        </Link>
        <Link className="btn btn-ghost" href="/dashboard">
          Dashboard
        </Link>
      </div>
    </main>
  );
}

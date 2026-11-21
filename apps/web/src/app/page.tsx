import Link from "next/link";

export default function HomePage() {
  return (
    <main style={{ maxWidth: 720, margin: "4rem auto", padding: "0 1.25rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>Alphabot</h1>
      <p className="muted" style={{ marginBottom: "2rem" }}>
        Modular trading workspace: venues, Monte Carlo backtests, policy-gated execution, and MCP
        tools.
      </p>
      <div className="row">
        <Link className="btn" href="/register">
          Get started
        </Link>
        <Link className="btn btn-ghost" href="/login">
          Sign in
        </Link>
        <Link className="btn btn-ghost" href="/dashboard">
          Dashboard
        </Link>
      </div>
    </main>
  );
}

import Link from "next/link";

export default function HomePage() {
  return (
    <main style={{ maxWidth: 720, margin: "4rem auto", padding: "0 1.25rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>Alphabot</h1>
      <p className="muted" style={{ marginBottom: "2rem" }}>
        Observable mind map and gamified agents: create strategy bots, rank them by mode-honest
        hit-rate and profit, and follow every decision from market to fill — with policy-gated
        execution in a brokerage account you already own.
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
        <Link className="btn btn-ghost" href="/dashboard/agents">
          Agents
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/mind-map">
          Mind map
        </Link>
      </div>
    </main>
  );
}

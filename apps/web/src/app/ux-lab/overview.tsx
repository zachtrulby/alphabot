"use client";
import Link from "next/link";
import { ResourceState, useResource, type Experiment } from "./shared";
export function Overview() {
  const runs = useResource<{ runs: Experiment[] }>("/api/v1/ux-lab/experiments?limit=1");
  const latest = runs.data?.runs[0];
  return <><header className="ux-page-head"><div><p className="ux-eyebrow">Build → simulate → evaluate → improve</p><h1>Strategy Lab</h1><p className="muted">Develop an idea, understand its decisions, and test one change at a time.</p></div></header>
    <ResourceState resource={runs}>{latest ? <section className="card sl-home"><p className="ux-eyebrow">Pick up where you left off</p><h2>{latest.agentDisplayName} · v{latest.version}</h2><p>Last experiment: <strong>{latest.metaJson?.scenario}</strong> synthetic market · seed {latest.metaJson?.seed}.</p><p>Final sample: <strong>{latest.signal.action.toUpperCase()}</strong> — {latest.signal.reason}.</p><p className="muted">Entry sensitivity {latest.config.stdDevEntryMultiplier} · {latest.symbol}. Saved {new Date(latest.createdAt).toLocaleString()}.</p><Link className="btn" href={`/ux-lab/agents/${latest.agentId}?step=evaluate&runId=${latest.id}`}>Continue experimenting</Link><p className="muted">Model evidence, not historical performance or proof of profitability.</p></section> : <section className="card sl-home"><p className="ux-eyebrow">Your first experiment · about five minutes</p><h2>Turn a price-dip idea into a testable strategy.</h2><p>Start with Alphabot’s existing mean-reversion agent. Choose how large a dip it should wait for, try a generated market, then compare one improvement.</p><Link className="btn" href="/ux-lab/experiments">Build your first strategy</Link><p className="muted">No market feed or brokerage account needed. All results are synthetic simulations.</p></section>}</ResourceState>
  </>;
}

"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatUsd, formatHitRate, workspaceLane } from "@/lib/gamified-agents";
import { LabEditor, ResourceState, RunList, Safety, useResource, type Agent, type Governance, type Run, type Workspace } from "./shared";

export function Overview() {
  const router = useRouter();
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const ws = useResource<Workspace>("/api/v1/workspace", revision);
  const bots = useResource<{ runningCount: number }>("/api/v1/bot", revision);
  const agents = useResource<{ agents: Agent[] }>("/api/v1/agents", revision);
  const portfolio = useResource<{ cashUsd: number; positions: { symbol: string; qty: number; avgPx: number }[] }>("/api/v1/paper-portfolio", revision);
  const runs = useResource<{ runs: Run[] }>("/api/v1/mind-map/runs?take=8", revision);
  const governance = useResource<Governance>("/api/v1/committee", revision);
  const feeds = useResource<{ connections: { status: string; label: string }[] }>("/api/v1/market-data/connections", revision);
  const roster = agents.data?.agents;
  const pending = governance.data ? governance.data.hrProposals.length + governance.data.tradingDecisions.length : null;
  const firstAgent = roster?.[0];
  const latestRun = runs.data?.runs.find(run => run.agentId && roster?.some(agent => agent.id === run.agentId));
  const lane = ws.data ? workspaceLane(ws.data.botMode) : null;
  const fresh = runs.data?.runs.length === 0;
  const refresh = () => setRevision(n => n + 1);
  return <>
    <header className="ux-page-head">
      <div><p className="ux-eyebrow">Your workspace · Ticker House</p><h1>A clear view of your agents.</h1><p className="muted">Review what’s running, understand a strategy, and decide what to try next.</p></div>
      <button className="btn btn-ghost" onClick={refresh}>Refresh workspace</button>
    </header>
    <Safety ws={ws} bots={bots} onRefresh={refresh} />
    <section className="ux-welcome card">
      <div><p className="ux-eyebrow">{fresh ? "Start with understanding" : "Your next step"}</p><h2>{fresh ? "Meet an agent before you put it to work." : "Keep the experiment moving."}</h2>
        <p>Agents turn market inputs into proposed decisions. Policy controls execution. Explore a saved configuration, then test it on explicitly synthetic scenarios with protection left on.</p></div>
      <div className="ux-stack">{latestRun ? <Link className="btn" href={`/ux-lab/agents/${latestRun.agentId}?runId=${latestRun.id}`}>Continue last experiment or decision</Link> : firstAgent ? <Link className="btn" href={`/ux-lab/agents/${firstAgent.id}`}>{fresh ? "Understand your first agent" : "Inspect an agent"}</Link>
        : <button className="btn" onClick={() => setCreating(true)} disabled={!agents.data}>Create a strategy agent</button>}
        <Link href="/dashboard/getting-started">Open the existing getting-started guide</Link></div>
    </section>
    <section aria-labelledby="portfolio-title" className="ux-section">
      <div className="ux-section-head"><div><p className="ux-eyebrow">Workspace balances</p><h2 id="portfolio-title">The paper book</h2></div><span className="ux-tag">Paper portfolio · simulated cash</span></div>
      <ResourceState resource={portfolio}>
        {portfolio.data && <>
          <div className="ux-summary-grid">
            <div className="card"><span className="muted">Paper cash</span><strong>{formatUsd(portfolio.data.cashUsd)}</strong><small>Stored cash, not account equity</small></div>
            <div className="card"><span className="muted">Open positions</span><strong>{portfolio.data.positions.length}</strong><small>{portfolio.data.positions.length ? "Shared workspace inventory" : "No simulated holdings"}</small></div>
            <div className="card"><span className="muted">Workspace budget</span><strong>{ws.data ? ws.data.tradingBudgetUsd != null ? formatUsd(ws.data.tradingBudgetUsd) : "Not set" : "Unknown"}</strong><small>Separate from paper cash</small></div>
            <div className="card"><span className="muted">Needs review</span><strong>{pending ?? "Unknown"}</strong><Link href="#decisions">Approvals and Board directives</Link></div>
          </div>
          {portfolio.data.positions.length > 0 && <div className="ux-table-wrap"><table><caption>Stored paper positions · cost basis, not current market value</caption><thead><tr><th>Symbol</th><th>Quantity</th><th>Average entry</th></tr></thead><tbody>{portfolio.data.positions.map(p => <tr key={p.symbol}><th>{p.symbol}</th><td>{p.qty.toLocaleString()}</td><td>{formatUsd(p.avgPx)}</td></tr>)}</tbody></table></div>}
        </>}
      </ResourceState>
      <div className="ux-data-note"><ResourceState resource={feeds}>{feeds.data && <p className="muted">{feeds.data.connections.length === 0 ? "No market-data connection configured. Synthetic experiments remain available; no observed market prices or historical returns are implied." : `${feeds.data.connections.length} data connection(s) configured. Configuration does not establish quote freshness.`}</p>}</ResourceState></div>
    </section>
    <section id="agents" className="ux-section" aria-labelledby="agents-title">
      <div className="ux-section-head"><div><p className="ux-eyebrow">Your strategies</p><h2 id="agents-title">Agent inventory</h2></div><button className="btn btn-ghost" disabled={!agents.data} onClick={() => setCreating(true)}>Create agent</button></div>
      <p className="muted">An active configuration is ready for use. A running agent is executing. These are separate states.</p>
      <ResourceState resource={agents}>
        {roster?.length === 0 ? <div className="card ux-empty"><h3>Your roster is empty.</h3><p>Start from an existing preset. Creating or activating a configuration never starts its bot.</p><button className="btn" onClick={() => setCreating(true)}>Choose a preset</button></div> : <div className="ux-agent-grid">{roster?.map(a => {
          // Exact lane and window: don't silently substitute another period or combine modes.
          const metric = a.metrics?.find(m => m.metricMode === lane && m.window === "30d");
          return <article className="card ux-agent" key={a.id}>
            <div className="ux-section-head"><span className="ux-tag">{a.botStatus === "running" ? "Running" : "Stopped"}</span><span className="muted">{a.activeVersion ? `v${a.activeVersion.version} active` : "No active version"}</span></div>
            <h3><Link href={`/ux-lab/agents/${a.id}`}>{a.displayName}</Link></h3>
            <p className="muted">{a.activeVersion?.config.symbols.join(" · ") ?? "Select a saved version to inspect"}</p>
            <dl className="ux-agent-stats"><div><dt>{lane ?? "Current mode"} · 30d P/L</dt><dd>{metric ? formatUsd(metric.profitUsd) : "No recorded result"}</dd></div><div><dt>Scored decisions</dt><dd>{metric?.decisionCount ?? "—"}</dd></div></dl>
            {metric && <p className="muted">Hit rate {formatHitRate(metric.hitRate)} · {metric.decisionCount < 10 ? "insufficient samples" : "recorded outcomes"}</p>}
            <Link className="btn btn-ghost" href={`/ux-lab/agents/${a.id}`}>Inspect & experiment</Link>
          </article>;
        })}</div>}
      </ResourceState>
    </section>
    <div className="ux-columns">
      <section id="activity" className="ux-section card" aria-labelledby="activity-title">
        <div className="ux-section-head"><div><p className="ux-eyebrow">Pick up where you left off</p><h2 id="activity-title">Recent activity</h2></div><Link href="/dashboard/mind-map">All decision records</Link></div>
        <ResourceState resource={runs}>{runs.data?.runs.length ? <RunList runs={runs.data.runs} /> : <div className="ux-empty"><h3>No decision history yet.</h3><p className="muted">Your first synthetic experiment will save a labeled input, signal, policy, and outcome trail here.</p>{firstAgent && <Link href={`/ux-lab/agents/${firstAgent.id}#experiment`}>Try a synthetic scenario</Link>}</div>}</ResourceState>
      </section>
      <section id="decisions" className="ux-section card" aria-labelledby="decisions-title">
        <div className="ux-section-head"><div><p className="ux-eyebrow">Your attention</p><h2 id="decisions-title">Decisions to review</h2></div><Link href="/dashboard/committee">Open Boardroom</Link></div>
        <ResourceState resource={governance}>{governance.data && (pending === 0 ? <div className="ux-empty"><h3>Nothing awaiting review.</h3><p className="muted">Hire, modify, and fire proposals appear here alongside open trading directives. Merely viewing this page applies none of them.</p></div> : <ul className="ux-list">
          {governance.data.hrProposals.map(p => <li key={p.id}><div><span className="ux-tag">President approval</span><h3>{p.action} · {p.agentDisplayName ?? "New agent"}</h3><p className="muted">{p.rationale ?? "A Board proposal awaits your review."}</p><Link href="/dashboard/committee">Review proposal</Link></div></li>)}
          {governance.data.tradingDecisions.map(d => <li key={d.id}><div><span className="ux-tag">Board directive · {d.kind}</span><h3>{d.summary}</h3><Link href="/dashboard/committee">Review directive</Link></div></li>)}
        </ul>)}</ResourceState>
      </section>
    </div>
    <section className="ux-section ux-destinations" aria-label="Existing Alphabot tools">
      <h2>Keep exploring Ticker House</h2><div className="ux-links"><Link href="/dashboard/floor">Trading Floor</Link><Link href="/dashboard/floor/office">Manager’s Office</Link><Link href="/dashboard/arena">Arena rankings</Link><Link href="/dashboard/legacies">Archived agents</Link></div>
      <p className="muted">These links open the existing application. Execution controls live there; the lab does not start trading.</p>
    </section>
    <LabEditor open={creating} onClose={() => setCreating(false)} budget={ws.data?.tradingBudgetUsd} onSaved={id => { refresh(); if (id) router.push(`/ux-lab/agents/${id}`); }} />
  </>;
}

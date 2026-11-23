"use client";
import Link from "next/link";
import { ResourceState, RunList, useResource, type Agent, type Experiment } from "./shared";
export function AgentLibrary() {
  const agents = useResource<{ agents: Agent[] }>("/api/v1/agents");
  return <><header className="ux-page-head"><div><p className="ux-eyebrow">Your saved strategy identities</p><h1>My Agents</h1><p className="muted">Configurations are versioned. Saving in this lab never activates execution.</p></div><Link className="btn" href="/ux-lab/experiments?new=1">Create an agent</Link></header><ResourceState resource={agents}><div className="ux-agent-grid">{agents.data?.agents.map(a => <article className="card ux-agent" key={a.id}><h2>{a.displayName}</h2><p className="muted">Mean reversion · execution {a.botStatus ?? "unknown"}</p><p>{a.activeVersion ? `Selected operational configuration v${a.activeVersion.version}. Lab versions can be studied independently.` : "Saved for experimentation. No operational configuration selected."}</p><Link className="btn btn-ghost" href={`/ux-lab/agents/${a.id}`}>Build with this agent</Link></article>)}</div>{!agents.data?.agents.length && <p>No agents yet. Create one to start.</p>}</ResourceState></>;
}
export function ExperimentHistory() {
  const runs = useResource<{ runs: Experiment[] }>("/api/v1/ux-lab/experiments?limit=50");
  return <><header className="ux-page-head"><div><p className="ux-eyebrow">Persisted evidence</p><h1>History</h1><p className="muted">Your latest 50 synthetic version results. Each record keeps the configuration, generated inputs, seed, and diagnostic evidence.</p></div></header><section className="card"><ResourceState resource={runs}>{runs.data?.runs.length ? <RunList runs={runs.data.runs} /> : <><h2>No experiments saved yet.</h2><Link className="btn" href="/ux-lab/experiments">Build your first strategy</Link></>}</ResourceState></section></>;
}

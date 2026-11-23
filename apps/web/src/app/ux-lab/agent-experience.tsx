"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import { formatUsd, workspaceLane } from "@/lib/gamified-agents";
import { PnlHeader } from "../dashboard/floor/components/pnl-header";
import { CardView, type CardRow } from "../dashboard/mind-map/card-view";
import { LabEditor, ResourceState, RunList, Safety, useResource, type Agent, type Run, type Workspace } from "./shared";
import type { AgentVersionSummary } from "@/lib/gamified-agents";
import type { BacktestMetrics } from "@alphabot/quant";

type Outcome = { id: string; symbol: string; side: string; metricMode: string; pnlUsd: number; resolvedAt: string; agentVersionId: string; botRunId: string | null };
type RunDetail = { run: Run; cards: CardRow[]; edges: { id: string }[] };
type ExperimentResult = { results: { runId: string; version: number; metrics: BacktestMetrics }[] };
const SCENARIO_LABELS = { trending: "Trending · upward drift", ranging: "Ranging · oscillating prices", volatile: "Volatile · amplified shocks" };
const configLabels: Record<string, string> = { symbols: "Market universe", timeframes: "Configured timeframes", monteCarloPaths: "Monte Carlo paths", maxNotionalUsd: "Maximum notional (USD)", maxDailyOrders: "Daily order cap", maxDrawdownPct: "Drawdown limit (%)", stdDevEntryMultiplier: "Entry threshold (σ)", sentimentWeight: "Sentiment weight", slippageBps: "Slippage (bps)", feeBps: "Fees (bps)", rngSeed: "Configured RNG seed" };
function configValue(version: AgentVersionSummary | undefined, key: string) {
  if (!version) return "—";
  const value = version.config[key as keyof typeof version.config];
  return Array.isArray(value) ? value.join(", ") : value === undefined ? "Not set" : String(value);
}

export function AgentExperience({ agentId, initialRunId }: { agentId: string; initialRunId?: string }) {
  const router = useRouter();
  const [revision, setRevision] = useState(0);
  const agent = useResource<Agent>(`/api/v1/agents/${encodeURIComponent(agentId)}`, revision);
  const ws = useResource<Workspace>("/api/v1/workspace", revision);
  const bots = useResource<{ runningCount: number; bots: { agentId: string | null; agentVersionId: string | null; status: string }[] }>("/api/v1/bot", revision);
  const runs = useResource<{ runs: Run[] }>(`/api/v1/mind-map/runs?agentId=${encodeURIComponent(agentId)}&take=30`, revision);
  const lane = ws.data ? workspaceLane(ws.data.botMode) : null;
  const outcomes = useResource<{ outcomes: Outcome[] }>(lane ? `/api/v1/agents/${encodeURIComponent(agentId)}/outcomes?mode=${lane}&limit=20` : null, revision);
  const [editing, setEditing] = useState(false);
  const [versionA, setVersionA] = useState("");
  const [versionB, setVersionB] = useState("");
  const [scenario, setScenario] = useState<keyof typeof SCENARIO_LABELS>("ranging");
  const [seed, setSeed] = useState("42");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedRun, setSelectedRun] = useState(initialRunId ?? "");
  useEffect(() => { if (initialRunId) setSelectedRun(initialRunId); }, [initialRunId]);
  const detail = useResource<RunDetail>(selectedRun ? `/api/v1/mind-map/runs/${encodeURIComponent(selectedRun)}` : null, revision);
  const versions = agent.data?.versions ?? [];
  const a = versions.find(v => v.id === versionA);
  const b = versions.find(v => v.id === versionB);
  const active = agent.data?.activeVersion;
  const refresh = () => setRevision(n => n + 1);
  useEffect(() => {
    if (!agent.data) return;
    if (!agent.data.versions?.some(v => v.id === versionA)) setVersionA(agent.data.activeVersion?.id ?? agent.data.versions?.[0]?.id ?? "");
  }, [agent.data, versionA]);
  useEffect(() => { if (!selectedRun && runs.data?.runs[0]) setSelectedRun(runs.data.runs[0].id); }, [selectedRun, runs.data]);
  async function simulate(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMessage(null); setFailed(false);
    try {
      const r = await api<ExperimentResult>("/api/v1/ux-lab/experiments", { method: "POST", json: {
        agentId, versionIds: [versionA, ...(versionB ? [versionB] : [])], scenario, seed: Number(seed),
      } });
      if (!r.ok) throw new Error(errText(r.body.error));
      setSelectedRun(r.body.results[0]!.runId);
      router.replace(`/ux-lab/agents/${encodeURIComponent(agentId)}?runId=${encodeURIComponent(r.body.results[0]!.runId)}#experiment-results`, { scroll: false });
      setMessage(`Saved ${r.body.results.length === 2 ? "both version results on identical inputs" : "synthetic result"}. Open the input and decision records below.`);
      refresh();
      document.getElementById("experiment-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) { setFailed(true); setMessage(error instanceof Error ? error.message : "Simulation failed. Nothing was executed."); }
    finally { setBusy(false); }
  }
  function exportRun() {
    if (!detail.data) return;
    const blob = new Blob([JSON.stringify(detail.data, null, 2)], { type: "application/json" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = objectUrl; link.download = `alphabot-synthetic-${detail.data.run.id}.json`; link.click(); URL.revokeObjectURL(objectUrl);
  }
  if (agent.loading || agent.error || !agent.data) return <><Link href="/ux-lab">Workspace</Link><h1>Agent workspace</h1><ResourceState resource={agent} /></>;
  const item = agent.data;
  const runtime = bots.data?.bots.find(bot => bot.agentId === item.id || (item.activeVersion && bot.agentVersionId === item.activeVersion.id));
  const synthetic = detail.data?.run.metaJson?.engine === "ux-001-synthetic";
  const comparisonId = synthetic ? detail.data?.run.metaJson?.comparisonId : null;
  const comparisons = runs.data?.runs.filter(r => comparisonId && r.metaJson?.comparisonId === comparisonId) ?? [];
  const snap = item.metrics?.find(m => m.metricMode === lane && m.window === "30d") ?? null;
  return <>
    <Link href="/ux-lab#agents" className="ux-breadcrumb">Workspace / Agents</Link>
    <header className="ux-page-head"><div><p className="ux-eyebrow">Understand · experiment · iterate</p><h1>{item.displayName}</h1><p className="muted">{active ? `Active configuration v${active.version}` : "No active configuration"} · {bots.data ? runtime?.status ?? "stopped" : "Execution status unknown"}{item.archivedAt ? " · Archived" : ""}</p></div>
      <div className="row"><button className="btn btn-ghost" onClick={refresh}>Refresh</button><button className="btn" disabled={!active || Boolean(item.archivedAt)} onClick={() => setEditing(true)}>Modify agent</button></div>
    </header>
    <Safety ws={ws} bots={bots} onRefresh={refresh} />
    {item.archivedAt && <p className="warn">This agent is archived. <Link href="/dashboard/legacies">Review it in Legacies</Link>.</p>}
    <section className="card ux-section" aria-labelledby="behavior-title">
      <div className="ux-section-head"><div><p className="ux-eyebrow">What this agent does</p><h2 id="behavior-title">A mean-reversion strategy, with boundaries.</h2></div><span className="ux-tag">Existing signal engine</span></div>
      {active ? <>
        <p>Looks for hourly price dips at least <strong>{active.config.stdDevEntryMultiplier} standard deviations</strong> below the recent mean. A daily trend filter can block entries when the market is also falling. With a position, it proposes an exit on reversion or a daily trend breakdown.</p>
        <div className="ux-config-grid"><div><h3>Market universe</h3><div className="row">{active.config.symbols.map(s => <span className="ag-symbol-chip" key={s}>{s}</span>)}</div><p className="muted">Configured horizons: {active.config.timeframes.join(", ")}. The live signal implementation currently uses 1h and 24h bars.</p></div>
          <div><h3>Risk parameters</h3><dl className="kv"><dt>Max notional</dt><dd>{formatUsd(active.config.maxNotionalUsd)}</dd><dt>Daily order cap</dt><dd>{active.config.maxDailyOrders}</dd><dt>Drawdown limit</dt><dd>{active.config.maxDrawdownPct}%</dd><dt>Costs</dt><dd>{active.config.feeBps} bps fees + {active.config.slippageBps} bps slippage</dd></dl></div></div>
        <p className="muted">These are strategy settings, not guarantees or a dedicated portfolio allocation. Execution still needs workspace permission, policy approval, market data, and a running worker.</p>
      </> : <p className="muted">No active version. Use the saved version controls below to inspect a configuration, or choose one in the existing editor.</p>}
    </section>
    <section className="ux-section" aria-label="Recorded agent performance">
      {lane && <PnlHeader mode={lane} modes={[lane]} onMode={() => {}} snap={snap} summary={null} />}
      <p className="muted">Recorded {lane ?? "workspace-mode"} snapshot · exact 30-day window. P/L follows the existing ledger, including open marks where present. Synthetic UX-001 results never enter these metrics. A dash means no recorded snapshot.</p>
    </section>
    <section className="card ux-section" id="experiment" aria-labelledby="experiment-title">
      <p className="ux-eyebrow">A safe place to learn</p><h2 id="experiment-title">Try a synthetic market.</h2>
      <p>Choose saved versions and a scenario. Both versions receive the same generated input dataset and random seed. Protection stays on; no order or portfolio change is made.</p>
      <form className="ux-experiment-form" onSubmit={simulate}>
        <label className="label">Configuration version<select className="input" value={versionA} onChange={e => { setVersionA(e.target.value); if (e.target.value === versionB) setVersionB(""); }}>{versions.map(v => <option value={v.id} key={v.id}>v{v.version}{v.id === active?.id ? " · active" : " · saved"}</option>)}</select></label>
        <label className="label">Compare with<select className="input" value={versionB} onChange={e => setVersionB(e.target.value)}><option value="">Single version</option>{versions.filter(v => v.id !== versionA).map(v => <option value={v.id} key={v.id}>v{v.version}</option>)}</select></label>
        <label className="label">Market scenario<select className="input" value={scenario} onChange={e => setScenario(e.target.value as keyof typeof SCENARIO_LABELS)}>{Object.entries(SCENARIO_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="label">Scenario seed<input className="input" type="number" required min={0} max={4294967295} step={1} value={seed} onChange={e => setSeed(e.target.value)} /></label>
        <button className="btn" disabled={busy || !a || !ws.data || ws.data.botMode !== "paper" || Boolean(item.archivedAt)}>{busy ? "Simulating…" : versionB ? "Compare synthetic simulations" : "Run synthetic simulation"}</button>
      </form>
      {ws.data && ws.data.botMode !== "paper" && <p className="warn">Experiments are available only in paper mode. No mode was changed.</p>}
      {!ws.data && <p className="warn">Workspace safety must load before an experiment can run.</p>}
      {versions.length === 1 && <p className="muted">Only one version saved. Modify the agent to create a second version, then compare both here.</p>}
      <p className="muted">Prototype limits: first configured symbol only, aggregate Monte Carlo paths, and an existing two-bar calibration limit. This is not a historical trade replay.</p>
      <details className="ux-limitations"><summary>What this experiment can and cannot tell you</summary><p>All prices are normalized synthetic units, not historical market data. Results are produced by the existing Monte Carlo engine: first configured symbol, 20 steps per path, configured costs and entry threshold. At most 5,000 paths are supported here.</p><p>The current engine calibrates its return matrix from at most two bars and emits aggregate paths, not a chronological trade replay. Scenario shapes therefore do not establish predictive validity. Budgets, stops, order caps, and sentiment are not applied to its internal path accounting. The saved final-bar signal and policy checklist are separate diagnostics, not invented MC trade decisions.</p></details>
      {message && <p className={failed ? "bad" : "ok"} role={failed ? "alert" : "status"}>{message}</p>}
    </section>
    <section className="card ux-section" aria-labelledby="versions-title">
      <div className="ux-section-head"><div><p className="ux-eyebrow">Every change has a version</p><h2 id="versions-title">Compare configurations</h2></div><button className="btn btn-ghost" disabled={!active || Boolean(item.archivedAt)} onClick={() => setEditing(true)}>Save a new version</button></div>
      <p className="muted">Showing the versions selected above. Changes are highlighted; past configurations remain available. “Make active” chooses a configuration, not a running state.</p>
      <div className="ux-table-wrap"><table><caption>Saved configuration values</caption><thead><tr><th>Setting</th><th>{a ? `v${a.version}` : "Select a version"}</th>{b && <th>v{b.version}</th>}</tr></thead><tbody>{Object.entries(configLabels).map(([key, label]) => <tr key={key} className={b && configValue(a, key) !== configValue(b, key) ? "ux-changed" : undefined}><th>{label}</th><td>{configValue(a, key)}</td>{b && <td>{configValue(b, key)}</td>}</tr>)}</tbody></table></div>
      <p className="muted">{a?.changeSummary ?? "No version note"}{a?.createdAt ? ` · saved ${new Date(a.createdAt).toLocaleString()}` : ""}</p>
    </section>
    <section className="card ux-section" id="experiment-results" aria-labelledby="results-title">
      <div className="ux-section-head"><div><p className="ux-eyebrow">Evidence, with provenance</p><h2 id="results-title">{synthetic ? "Synthetic simulation results" : "Decision lineage"}</h2></div>{detail.data && <button className="btn btn-ghost" onClick={exportRun}>Download record JSON</button>}</div>
      {selectedRun ? <ResourceState resource={detail}>{detail.data && <>
        {synthetic && <><p className="ux-notice">SYNTHETIC SIMULATION · Not historical performance, executed trades, or real profit.</p>
          <p className="muted">{detail.data.run.metaJson?.scenario} · seed {detail.data.run.metaJson?.seed} · generator v1 · shared input hash <code>{detail.data.run.metaJson?.dataHash?.slice(0, 16)}</code></p>
          <div className="ux-table-wrap"><table><caption>Actual engine outputs · identical scenario dataset and seed</caption><thead><tr><th>Version</th><th>Mean path return</th><th>Winning paths</th><th>Engine drawdown</th><th>Paths</th></tr></thead><tbody>{(comparisons.length ? comparisons : [detail.data.run]).map(run => <tr key={run.id}><th>v{run.version}</th><td>{run.metaJson?.metrics?.meanReturnPct.toFixed(3)}%</td><td>{((run.metaJson?.metrics?.winRate ?? 0) * 100).toFixed(1)}%</td><td>{run.metaJson?.metrics?.maxDrawdownPct.toFixed(3)}%</td><td>{run.metaJson?.metrics?.paths}</td></tr>)}</tbody></table></div>
          <p className="muted">Path returns are model outputs, not cash returns. Engine drawdown follows its simulated path sequence; it is not historical peak-to-trough loss.</p></>}
        <p><Link href={`/dashboard/mind-map?agentId=${agentId}&runId=${detail.data.run.id}`}>Open this record in the existing Mind Map</Link></p>
        <div className="ux-stack">{detail.data.cards.map(card => <CardView key={card.id} card={card} />)}</div>
      </>}</ResourceState> : <div className="ux-empty"><h3>No decision record selected.</h3><p className="muted">Run a synthetic experiment or select available history below. No outcome evidence is implied by an idle agent.</p></div>}
    </section>
    <div className="ux-columns"><section className="card ux-section"><h2>Available history</h2><ResourceState resource={runs}>{runs.data?.runs.length ? <RunList runs={runs.data.runs} /> : <p className="muted">No recorded runs yet.</p>}</ResourceState></section>
      <section className="card ux-section"><h2>Recorded {lane ?? "workspace"} outcomes</h2><ResourceState resource={outcomes}>{outcomes.data?.outcomes.length ? <ul className="ux-list">{outcomes.data.outcomes.map(o => <li key={o.id}><div><h3>{o.side} · {o.symbol}</h3><p>{formatUsd(o.pnlUsd)} · {o.metricMode}</p><p className="muted">{new Date(o.resolvedAt).toLocaleString()}</p>{o.botRunId && <Link href={`/dashboard/mind-map?runId=${o.botRunId}&agentId=${agentId}`}>Inspect outcome provenance</Link>}</div></li>)}</ul> : <p className="muted">No recorded outcomes in this lane. Synthetic UX experiments are stored separately and do not manufacture trading results.</p>}</ResourceState></section></div>
    <footer className="ux-links"><Link href={`/dashboard/floor/${agentId}`}>Existing trading desk</Link><Link href={`/dashboard/arena?highlight=${agentId}&mode=${lane ?? "paper"}`}>Compare recorded performance in Arena</Link><Link href="/dashboard/committee">Boardroom</Link></footer>
    <LabEditor open={editing} initial={{ ...item, botStatus: runtime?.status }} budget={ws.data?.tradingBudgetUsd} onClose={() => setEditing(false)} onSaved={() => refresh()} />
  </>;
}

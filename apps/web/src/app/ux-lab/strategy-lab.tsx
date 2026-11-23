"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { strategyProfileSchema, strategyPresets, type StrategyProfile } from "@alphabot/core-domain";
import { AdvancedLinks } from "./workflow-navigation";
import { readWorkflow, workflowHref } from "@/lib/strategy-workflow";
import { PUBLIC_BEHAVIORS, PUBLIC_SCENARIOS, publicSelection, publicStrategyConfig } from "@/lib/public-strategy-demo";
import { api, errText } from "@/lib/api-client";
import type { AgentVersionSummary } from "@/lib/gamified-agents";
import { CardView, type CardRow } from "../dashboard/mind-map/card-view";
import { ResourceState, useResource, type Agent, type Experiment, type Workspace } from "./shared";
const steps = ["build", "simulate", "evaluate", "improve"] as const;
type Step = typeof steps[number];
type Detail = { run: Experiment; cards: CardRow[]; edges: unknown[] };
const scenarios = { trending: "Trending — prices drift upward", ranging: "Ranging — prices move around a level", volatile: "Volatile — larger price swings" };
type Scenario = keyof typeof scenarios;
const sensitivity = [[2, "Patient · wait for larger dips"], [1.5, "Balanced · moderate dips"], [1.2, "Responsive · smaller dips"]] as const;
function Sensitivity({ value, onChange, label = "Dip sensitivity" }: { value: number; onChange: (v: number) => void; label?: string }) {
  return <label className="label">{label}<select className="input" value={value} onChange={e => onChange(Number(e.target.value))}>{!sensitivity.some(([v]) => v === value) && <option value={value}>Current custom threshold · {value}</option>}{sensitivity.map(([v, text]) => <option key={v} value={v}>{text} ({v})</option>)}</select></label>;
}
function Limitations() { return <div className="sl-limits"><strong>What this test cannot show</strong><p>These are synthetic model outputs, not historical performance or evidence of real-world profitability. The existing engine studies only the first market, uses at most two bars to calibrate returns, and simulates 20 steps per path. It does not produce a trade-by-trade replay.</p><details><summary>Model and policy boundaries</summary><p>The final-sample signal and permission checks below are separate diagnostics, not a trace of decisions inside each simulated path. Path calculations use the entry threshold and costs; budget, order caps, drawdown limits, and sentiment are not enforced inside those paths. No live market feed is used. No orders, workers, or portfolio accounting are involved.</p></details></div>; }
export function StrategyLab({ agentId }: { agentId?: string }) {
  const router = useRouter(); const search = useSearchParams();
  const step = steps.includes(search.get("step") as Step) ? search.get("step") as Step : search.get("runId") ? "evaluate" : "build";
  const publicSample = publicSelection(search.get("sample"));
  const runId = search.get("runId"); const createNew = !agentId && search.get("new") === "1";
  const [revision, setRevision] = useState(0);
  const agents = useResource<{ agents: Agent[] }>(!agentId ? "/api/v1/agents" : null, revision);
  const selectedAgent = createNew ? undefined : (agentId ?? search.get("agentId") ?? agents.data?.agents[0]?.id);
  const agent = useResource<Agent>(selectedAgent ? `/api/v1/agents/${selectedAgent}` : null, revision);
  const detail = useResource<Detail>(runId ? `/api/v1/mind-map/runs/${encodeURIComponent(runId)}` : null, revision);
  const ws = useResource<Workspace>("/api/v1/workspace");
  const versionId = search.get("versionId") ?? detail.data?.run.agentVersionId ?? agent.data?.activeVersion?.id ?? agent.data?.versions?.[0]?.id;
  const version = agent.data?.versions?.find(v => v.id === versionId);
  const [config, setConfig] = useState<StrategyProfile>(publicSample ? publicStrategyConfig(publicSample.behavior) : { ...strategyPresets.balanced, name: "My dip strategy", symbols: ["BTC/USDT"] });
  const [name, setName] = useState(publicSample ? publicStrategyConfig(publicSample.behavior).name : "My dip strategy"); const [improved, setImproved] = useState(2);
  const [scenario, setScenario] = useState<Scenario>((search.get("scenario") as Scenario) || "ranging"); const [seed, setSeed] = useState(search.get("seed") ?? "42");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const loaded = useRef(""); const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (version && loaded.current !== version.id) { loaded.current = version.id; setConfig({ ...version.config, ...(search.get("draftEntry") ? { stdDevEntryMultiplier: Number(search.get("draftEntry")) } : {}), ...(search.get("draftMarket") ? { symbols: [search.get("draftMarket")!, ...version.config.symbols.slice(1)] } : {}) }); setName(agent.data?.displayName ?? version.config.name); setImproved(version.config.stdDevEntryMultiplier === 2 ? 1.5 : 2); }
  }, [version, agent.data]);
  useEffect(() => {
    const saved = detail.data?.run.metaJson;
    const chosen = search.get("scenario") ?? saved?.scenario;
    if (chosen && chosen in scenarios) setScenario(chosen as Scenario);
    const chosenSeed = search.get("seed") ?? saved?.seed;
    if (chosenSeed !== undefined && chosenSeed !== null) setSeed(String(chosenSeed));
  }, [detail.data, search]);
  useEffect(() => {
    if (!version) return;
    setConfig(c => ({ ...c,
      stdDevEntryMultiplier: search.has("draftEntry") ? Number(search.get("draftEntry")) : version.config.stdDevEntryMultiplier,
      symbols: search.has("draftMarket") ? [search.get("draftMarket")!, ...version.config.symbols.slice(1)] : version.config.symbols,
      monteCarloPaths: search.has("draftPaths") ? Number(search.get("draftPaths")) : version.config.monteCarloPaths,
    }));
  }, [version, search]);
  useEffect(() => { setError(null); heading.current?.focus(); window.scrollTo({ top: 0 }); }, [step]);
  function patchContext(values: Record<string, string>) {
    const q = new URLSearchParams(search.toString());
    for (const [k,v] of Object.entries(values)) q.set(k,v);
    if (selectedAgent) q.set("agentId", selectedAgent);
    router.replace(`${agentId ? `/ux-lab/agents/${agentId}` : "/ux-lab/experiments"}?${q}`, { scroll: false });
  }
  const context = { ...readWorkflow(search), agentId: selectedAgent, versionId, runId: runId ?? undefined, step, scenario, seed };
  useEffect(() => {
    if (!selectedAgent || !versionId || (runId && detail.loading)) return;
    const q = new URLSearchParams(search.toString());
    const values = { agentId: selectedAgent, versionId, step, scenario, seed };
    let changed = false;
    for (const [k,v] of Object.entries(values)) if (!q.has(k)) { q.set(k,v); changed = true; }
    if (changed) router.replace(`${agentId ? `/ux-lab/agents/${agentId}` : "/ux-lab/experiments"}?${q}`, { scroll: false });
  }, [selectedAgent, versionId, runId, detail.loading, search, router, agentId, step, scenario, seed]);
  const comparisonId = detail.data?.run.metaJson?.comparisonId;
  const comparison = useResource<{ runs: Experiment[] }>(comparisonId ? `/api/v1/ux-lab/experiments?comparisonId=${comparisonId}` : null, revision);
  function go(next: Step, extras: Record<string, string | undefined> = {}, id = selectedAgent) {
    const q = new URLSearchParams(search.toString()); q.delete("new"); q.set("step", next); q.set("workflow", "1"); if (id) q.set("agentId", id);
    for (const [key, value] of Object.entries(extras)) { if (value === undefined) q.delete(key); else q.set(key, value); }
    router.push(`${id ? `/ux-lab/agents/${id}` : "/ux-lab/experiments"}?${q}`, { scroll: false });
  }
  async function action(work: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Could not save. Please try again."); } finally { setBusy(false); }
  }
  async function saveBuild(e: React.FormEvent) {
    e.preventDefault(); await action(async () => {
      const parsed = strategyProfileSchema.safeParse(config);
      if (!parsed.success || !config.symbols.length || config.symbols.length > 8 || config.monteCarloPaths > 5000) throw new Error("Use a market symbol and between 100 and 5,000 simulation paths. Check advanced settings.");
      let saved: AgentVersionSummary; let id = selectedAgent;
      if (!id) {
        const result = await api<{ id: string; version: AgentVersionSummary }>("/api/v1/agents", { method: "POST", json: { displayName: name.trim(), origin: "custom", config: parsed.data, activate: false } });
        if (!result.ok) throw new Error(errText(result.body.error)); id = result.body.id; saved = result.body.version;
      } else if (version && JSON.stringify(parsed.data) === JSON.stringify(strategyProfileSchema.parse(version.config))) { saved = version; }
      else {
        const result = await api<{ version: AgentVersionSummary }>(`/api/v1/agents/${id}/versions`, { method: "POST", json: { config: parsed.data, changeSummary: "Strategy Lab: user saved Build settings", activate: false } });
        if (!result.ok) throw new Error(errText(result.body.error)); saved = result.body.version;
      }
      setRevision(v => v + 1); go("simulate", { versionId: saved.id, scenario, seed, draftEntry: undefined, draftMarket: undefined, draftPaths: undefined, runId: undefined, compareFrom: undefined }, id);
    });
  }
  async function simulate(ids: string[], useSavedScenario = false) {
    await action(async () => {
      const run = detail.data?.run;
      const chosenScenario = useSavedScenario ? run?.metaJson?.scenario : scenario;
      const chosenSeed = useSavedScenario ? run?.metaJson?.seed : Number(seed);
      if (!selectedAgent || !chosenScenario || chosenSeed === undefined || !/^\d+$/.test(String(chosenSeed)) || Number(chosenSeed) > 4294967295) throw new Error("Choose a scenario and whole-number seed from 0 to 4,294,967,295.");
      const result = await api<{ results: { runId: string; versionId: string }[] }>("/api/v1/ux-lab/experiments", { method: "POST", json: { agentId: selectedAgent, versionIds: ids, scenario: chosenScenario, seed: Number(chosenSeed) } });
      if (!result.ok) throw new Error(errText(result.body.error));
      setRevision(v => v + 1); go("evaluate", { runId: result.body.results.at(-1)!.runId, versionId: result.body.results.at(-1)!.versionId, compareFrom: undefined, scenario: chosenScenario, seed: String(chosenSeed) });
    });
  }
  async function saveImprovement() {
    await action(async () => {
      const baseline = detail.data?.cards.find(c => c.cardType === "MarketSnapshot")?.payloadJson as { config?: StrategyProfile } | undefined;
      if (!baseline?.config || !selectedAgent) throw new Error("Load the saved experiment before improving it.");
      if (improved === baseline.config.stdDevEntryMultiplier) throw new Error("Choose a different sensitivity to create an improvement.");
      const result = await api<{ version: AgentVersionSummary }>(`/api/v1/agents/${selectedAgent}/versions`, { method: "POST", json: { config: { ...baseline.config, stdDevEntryMultiplier: improved }, changeSummary: `Strategy Lab: entry threshold ${baseline.config.stdDevEntryMultiplier} → ${improved}; baseline run ${runId}`, activate: false } });
      if (!result.ok) throw new Error(errText(result.body.error));
      setRevision(v => v + 1); go("improve", { versionId: result.body.version.id, compareFrom: detail.data!.run.agentVersionId });
    });
  }
  const rawInput = detail.data?.cards.find(c => c.cardType === "MarketSnapshot")?.payloadJson as { config?: StrategyProfile } | undefined;
  const signal = detail.data?.cards.find(c => c.cardType === "Signal")?.payloadJson as Experiment["signal"] | undefined;
  const policy = detail.data?.cards.find(c => c.cardType === "PolicyDecision")?.payloadJson as Experiment["policy"] | undefined;
  const baseline = rawInput?.config; const improvementSaved = Boolean(search.get("compareFrom") && versionId !== search.get("compareFrom"));
  const blocked = !ws.data || ws.data.botMode !== "paper" || !!agent.data?.archivedAt;
  const changed = !version || JSON.stringify(strategyProfileSchema.parse(version.config)) !== JSON.stringify(strategyProfileSchema.safeParse(config).success ? strategyProfileSchema.parse(config) : config);
  const results = comparison.data?.runs ?? [];
  return <div className="sl-flow"><header className="ux-page-head"><div><p className="ux-eyebrow">A guided strategy experiment</p><h1 ref={heading} tabIndex={-1}>{agent.data?.displayName ?? "Build your strategy"}</h1><p className="muted">Mean reversion · learn from one controlled change at a time.</p></div></header>
    {publicSample && createNew && <aside className="ux-notice" aria-label="Your first saved strategy"><strong>Your idea is ready to build.</strong><p>{PUBLIC_BEHAVIORS[publicSample.behavior].label} · {PUBLIC_SCENARIOS[publicSample.scenario].label} · seed {publicSample.seed}. Your sample settings are here. Name the agent and save it, then run the simulation to create your own decision record. Nothing has been activated or traded.</p></aside>}
    <ol className="sl-steps" aria-label="Experiment steps">{steps.map((s, i) => <li key={s} aria-current={step === s ? "step" : undefined}><span>{i + 1}</span> {s}</li>)}</ol>
    {error && <p className="bad sl-error" role="alert">{error}</p>}
    {agent.error && <ResourceState resource={agent} />}{agents.error && <ResourceState resource={agents} />}
    {((agentId && agent.loading) || (!agentId && agents.loading) || (runId && detail.loading)) ? <p role="status">Loading saved context…</p> : <section className="card sl-step">
      {step === "build" && <form onSubmit={saveBuild} className="ux-stack"><h2>1. Build a price-dip strategy</h2><p>This agent looks for a price dip below its recent average. A daily trend check can hold it back when the wider market is falling. If it holds a position, it looks to exit when the price recovers or the daily trend breaks down.</p>
        {!agentId && <label className="label">Start with<select className="input" value={selectedAgent ?? "new"} onChange={e => router.push(e.target.value === "new" ? "/ux-lab/experiments?new=1" : `/ux-lab/agents/${e.target.value}`)}><option value="new">Create a new agent</option>{agents.data?.agents.map(a => <option key={a.id} value={a.id}>{a.displayName}</option>)}</select></label>}
        {agentId && <><Link href="/ux-lab/my-agents">Choose another agent</Link><label className="label">Saved configuration<select className="input" value={versionId ?? ""} onChange={e => go("build", { versionId: e.target.value, runId: undefined, compareFrom: undefined })}>{agent.data?.versions?.map(v => <option value={v.id} key={v.id}>v{v.version} · {v.changeSummary ?? "Initial configuration"}</option>)}</select></label></>}
        {!selectedAgent && <label className="label">Agent name<input className="input" required maxLength={120} value={name} onChange={e => { setName(e.target.value); setConfig(c => ({ ...c, name: e.target.value })); }} /></label>}
        <div className="sl-fields"><label className="label">Market to study<input className="input" required maxLength={40} value={config.symbols[0] ?? ""} onChange={e => setConfig(c => ({ ...c, symbols: [e.target.value.trim().toUpperCase(), ...c.symbols.slice(1)] }))} onBlur={e => patchContext({ draftMarket: e.target.value.trim().toUpperCase() })} /><small>Synthetic prices only. No connection to this market.</small></label><Sensitivity value={config.stdDevEntryMultiplier} onChange={v => { setConfig(c => ({ ...c, stdDevEntryMultiplier: v })); patchContext({ draftEntry: String(v) }); }} /></div>
        <p className="muted">Patient waits for a larger dip; responsive considers smaller dips. These adjust one threshold within the same strategy, rather than selecting different algorithms.</p>
        <details><summary>Advanced settings and risk configuration</summary><div className="sl-fields"><label className="label">Simulation paths<input className="input" type="number" min={100} max={5000} step={1} required value={config.monteCarloPaths} onChange={e => setConfig(c => ({ ...c, monteCarloPaths: Number(e.target.value) }))} onBlur={e => patchContext({ draftPaths: e.target.value })} /></label><label className="label">Entry threshold (standard deviations)<input className="input" type="number" min={0.1} max={20} step={0.1} required value={config.stdDevEntryMultiplier} onChange={e => setConfig(c => ({ ...c, stdDevEntryMultiplier: Number(e.target.value) }))} onBlur={e => patchContext({ draftEntry: e.target.value })} /></label></div><p>Stored risk settings: maximum notional ${config.maxNotionalUsd}; {config.maxDailyOrders} orders/day; drawdown limit {config.maxDrawdownPct}%. Path simulations do not enforce these risk limits. Costs: {config.feeBps} bps fee + {config.slippageBps} bps slippage. Markets: {config.symbols.join(", ")} (only the first is simulated).</p><details><summary>Full configuration</summary><pre className="sl-json">{JSON.stringify(config, null, 2)}</pre></details></details>
        <div className="sl-actions"><Link href={workflowHref("/ux-lab", context)}>Back to Home</Link><button className="btn" disabled={busy || !!agent.data?.archivedAt || (!!selectedAgent && !version)}>{busy ? "Saving…" : changed ? "Save strategy & continue" : "Continue to Simulate"}</button></div><small className="muted">Saving creates an immutable version. It does not select an operational version or start execution.</small>
      </form>}
      {step === "simulate" && <form className="ux-stack" onSubmit={e => { e.preventDefault(); if (versionId) void simulate([versionId]); }}><h2>2. Simulate a synthetic market</h2><p>Test whether v{version?.version} waits or signals an entry under generated price conditions, then inspect the existing engine’s calculated path outcomes.</p><p className="sl-context">{version?.config.symbols[0]} · dip threshold {version?.config.stdDevEntryMultiplier} · {version?.config.monteCarloPaths} paths</p><label className="label">Market conditions<select className="input" value={scenario} onChange={e => { setScenario(e.target.value as Scenario); patchContext({ scenario: e.target.value }); }}>{Object.entries(scenarios).map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label><details><summary>Reproducibility settings</summary><label className="label">Scenario seed<input className="input" type="number" required min={0} max={4294967295} step={1} value={seed} onChange={e => { setSeed(e.target.value); patchContext({ seed: e.target.value }); }} /></label><p>Same configuration, scenario, and seed produce the same calculated results. Current seed: {seed}.</p></details><p className="ux-notice">Synthetic simulation — no historical market data, orders, or portfolio changes.</p><Limitations /><div className="sl-actions"><button className="btn btn-ghost" type="button" onClick={() => go("build")}>Back</button><button className="btn" disabled={busy || blocked || !versionId}>{busy ? "Simulating & saving…" : "Run synthetic simulation"}</button></div>{blocked && <p className="warn">A loaded, paper-mode workspace and an available agent are required. No workspace mode was changed.</p>}</form>}
      {(step === "evaluate" || step === "improve") && <ResourceState resource={detail}>{!detail.data || detail.data.run.agentId !== selectedAgent || detail.data.run.metaJson?.engine !== "ux-001-synthetic" ? <><h2>No synthetic result selected.</h2><Link className="btn" href={selectedAgent ? `/ux-lab/agents/${selectedAgent}` : "/ux-lab/experiments"}>Build an experiment</Link></> : step === "evaluate" ? <div className="ux-stack"><p className="ux-eyebrow">Saved synthetic result · v{detail.data.run.version}</p><h2>3. {signal?.action === "hold" ? "The final sample did not trigger an entry." : `The final sample proposed ${signal?.action ?? "an action"}.`}</h2><p>{signal?.reason}. This is one saved signal diagnostic with no starting position, not an executed trade or a path-level replay.</p><section><h3>What the agent decided</h3><p><strong>{signal?.action.toUpperCase()}</strong> · {detail.data.run.symbol}. The separate Monte Carlo model saved calculated path outcomes below. These are model outputs, not cash returns.</p></section><section><h3>What influenced it</h3><p>{detail.data.run.metaJson.scenario} synthetic scenario · seed {detail.data.run.metaJson.seed} · dip threshold {baseline?.stdDevEntryMultiplier}. The signal used generated hourly and daily prices; sentiment was not supplied.</p></section><section><h3>Policy outcomes</h3><p>{policy?.checks.some(c => !c.ok) ? "The diagnostic permission check was blocked." : "The diagnostic permission checks passed."} {policy?.checks.filter(c => !c.ok).map(c => c.code === "KILL_SWITCH" ? "Workspace protection is on; it prevents order execution while allowing this synthetic experiment." : `${c.code}: ${c.detail}`).join(" ")} No order was created. For HOLD, the policy checks a hypothetical buy only to explain safeguards.</p></section><Limitations />
        {results.length > 1 && <section><h3>What changed between versions</h3><p>Same scenario, seed, and generated input hash. {results.map(r => `v${r.version}: threshold ${r.config.stdDevEntryMultiplier}, final ${r.signal.action.toUpperCase()}, mean path return ${r.metaJson?.metrics?.meanReturnPct.toFixed(3)}%`).join("; ")}.</p><p>{new Set(results.map(r => r.signal.action)).size === 1 ? "The final-sample action stayed the same. A parameter change does not guarantee a different decision." : "The final-sample action changed."} These are actual stored engine outputs, not a recommendation to deploy.</p></section>}
        <details><summary>Calculated metrics and comparison detail</summary><ResourceState resource={comparison}><div className="ux-table-wrap"><table><caption>Synthetic path calculations · not historical performance</caption><thead><tr><th>Version</th><th>Threshold</th><th>Mean path return</th><th>Winning paths</th><th>Model drawdown</th></tr></thead><tbody>{results.map(r => <tr key={r.id}><th>v{r.version}</th><td>{r.config.stdDevEntryMultiplier}</td><td>{r.metaJson?.metrics?.meanReturnPct.toFixed(3)}%</td><td>{((r.metaJson?.metrics?.winRate ?? 0) * 100).toFixed(1)}%</td><td>{r.metaJson?.metrics?.maxDrawdownPct.toFixed(3)}%</td></tr>)}</tbody></table></div></ResourceState></details>
        <p><Link href={workflowHref("/dashboard/mind-map", context)}>Open exact experiment in Decision Chain</Link> · Your tested version and return step stay in the URL.</p><details><summary>Inspect saved inputs, decisions, and lineage</summary><p>Input → final signal → diagnostic policy; input → independent model outcomes. Full causal lineage and per-trade replay are unavailable.</p><p>Agent {selectedAgent} · version {detail.data.run.agentVersionId} · input hash <code>{detail.data.run.metaJson.dataHash}</code></p><div className="ux-stack">{detail.data.cards.map(c => <CardView key={c.id} card={c} />)}</div><button className="btn btn-ghost" onClick={() => { const url = URL.createObjectURL(new Blob([JSON.stringify(detail.data, null, 2)], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = `synthetic-${runId}.json`; a.click(); URL.revokeObjectURL(url); }}>Download lineage JSON</button></details>
        <div className="sl-actions"><button className="btn btn-ghost" onClick={() => go("simulate")}>Back to Simulate</button><button className="btn" onClick={() => { setImproved(baseline?.stdDevEntryMultiplier === 2 ? 1.5 : 2); go("improve", { compareFrom: undefined, versionId: detail.data!.run.agentVersionId }); }}>Improve one setting</button></div>
      </div> : <div className="ux-stack"><h2>4. Change one thing, then test again</h2><p>Original v{detail.data.run.version}: dip threshold <strong>{baseline?.stdDevEntryMultiplier}</strong> · {detail.data.run.metaJson.scenario} · seed {detail.data.run.metaJson.seed}.</p><p>A larger threshold waits for deeper dips. A smaller threshold considers shallower dips. Keep all other settings fixed so the comparison is understandable.</p>{!improvementSaved ? <><Sensitivity label="New dip sensitivity" value={improved} onChange={setImproved} /><p className="muted">The original version stays intact. Saving records your change and baseline experiment; it does not activate the new version.</p><div className="sl-actions"><button className="btn btn-ghost" onClick={() => go("evaluate")}>Back</button><button className="btn" disabled={busy || improved === baseline?.stdDevEntryMultiplier} onClick={() => void saveImprovement()}>{busy ? "Saving…" : "Save improvement as new version"}</button></div></> : <><p className="ux-notice" role="status">Saved v{version?.version} with threshold {version?.config.stdDevEntryMultiplier}. Original v{detail.data.run.version} is preserved.</p><p>Test both versions against identical generated inputs. Scenario and seed are locked to the original experiment.</p><div className="sl-actions"><button className="btn btn-ghost" onClick={() => go("evaluate", { versionId: detail.data!.run.agentVersionId, compareFrom: undefined })}>Back to original result</button><button className="btn" disabled={busy || blocked || !versionId} onClick={() => void simulate([detail.data!.run.agentVersionId, versionId!], true)}>{busy ? "Comparing…" : "Test again · compare both versions"}</button></div></>}
      </div>}</ResourceState>}
    </section>}
    <AdvancedLinks context={context} />
  </div>;
}

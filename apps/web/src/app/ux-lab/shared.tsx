"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import { api, errText } from "@/lib/api-client";
import type { AgentSummary, AgentVersionSummary } from "@/lib/gamified-agents";
import { AgentEditorSheet } from "../dashboard/gamified/agent-editor-sheet";
import type { BacktestMetrics } from "@alphabot/quant";

export type Workspace = { workspaceId: string; botMode: string; killSwitch: boolean; liveTradingEnabled: boolean; tradingBudgetUsd: number | null; lossLimitUsd: number | null };
export type Agent = AgentSummary & { botStatus?: string; archivedAt?: string | null; versions?: AgentVersionSummary[]; updatedAt?: string };
export type Run = { id: string; agentId: string | null; agentDisplayName: string | null; version: number | null; symbol: string | null; status: string; cardCount: number; createdAt: string; metaJson: { engine?: string; source?: string; scenario?: string; seed?: number; dataHash?: string; comparisonId?: string; metrics?: BacktestMetrics; simulationRunId?: string } | null };
export type Governance = { hrProposals: { id: string; action: string; agentDisplayName: string | null; rationale: string | null }[]; tradingDecisions: { id: string; kind: string; summary: string; agentDisplayName: string | null }[] };
export type Resource<T> = { data: T | null; error: string | null; loading: boolean };

export function useResource<T>(url: string | null, revision = 0): Resource<T> {
  const [state, setState] = useState<Resource<T>>({ data: null, error: null, loading: true });
  useEffect(() => {
    const controller = new AbortController();
    if (!url) { setState({ data: null, error: null, loading: false }); return; }
    setState({ data: null, error: null, loading: true });
    void api<T>(url, { signal: controller.signal, cache: "no-store" }).then(r => {
      if (controller.signal.aborted) return;
      setState(r.ok ? { data: r.body, error: null, loading: false } : {
        data: null, loading: false, error: r.status === 401 ? "Your session expired. Sign in again." : errText(r.body.error),
      });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ data: null, error: "Could not load this section. Check your connection and refresh.", loading: false });
    });
    return () => controller.abort();
  }, [url, revision]);
  return state;
}

export function ResourceState({ resource, empty, children }: { resource: Resource<unknown>; empty?: string; children?: React.ReactNode }) {
  if (resource.loading) return <p className="muted" role="status">Loading…</p>;
  if (resource.error) return <p className="bad" role="alert">{resource.error} <Link href="/ux-lab/sign-in">Sign in</Link></p>;
  return <>{children ?? <p className="muted">{empty}</p>}</>;
}

export function LabShell({ children, name, localLab }: { children: React.ReactNode; name: string; localLab: boolean }) {
  const pathname = usePathname();
  return <div className="ux-frame">
    <a className="ux-skip" href="#workspace-content">Skip to workspace</a>
    <aside className="ux-sidebar">
      <Link className="ux-brand" href="/ux-lab"><span className="ux-monogram" aria-hidden="true">A</span><span>Alphabot<small>Ticker House</small></span></Link>
      <div className="ux-eyebrow ux-nav-caption">Your workspace</div>
      <nav aria-label="Experience lab">
        <Link href="/ux-lab" aria-current={pathname === "/ux-lab" ? "page" : undefined}>Overview</Link>
        <Link href="/ux-lab#agents" aria-current={pathname.includes("/agents/") ? "page" : undefined}>Agents</Link>
        <Link href="/ux-lab#activity">Experiments & activity</Link>
        <Link href="/ux-lab#decisions">Decisions to review</Link>
      </nav>
      <div className="ux-sidebar-bottom">
        <p className="ux-eyebrow">UX-001 · prototype</p>
        <p className="muted">{localLab ? "Local lab · trading workers are intentionally offline." : "Synthetic experiments never send orders."}</p>
        <Link href="/dashboard/campus">Explore the existing Campus</Link>
        <p className="ux-account">{name}</p>
        <button className="campus-text-btn" onClick={() => void signOut({ callbackUrl: "/ux-lab/sign-in" })}>Sign out</button>
      </div>
    </aside>
    <main id="workspace-content" className="ux-main">{children}</main>
  </div>;
}

export function Safety({ ws, bots, onRefresh }: { ws: Resource<Workspace>; bots: Resource<{ runningCount: number }>; onRefresh: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function protect() {
    setBusy(true); setMessage(null);
    try {
      const r = await api("/api/v1/kill-switch", { method: "POST", json: { enabled: true } });
      if (!r.ok) throw new Error(errText(r.body.error));
      setMessage("Kill switch engaged. Bots stopped; cancellation requested. Positions remain unchanged.");
      onRefresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not engage protection."); }
    finally { setBusy(false); }
  }
  return <section className="safety-bar ux-safety" aria-label="Workspace safety">
    <div className="safety-bar-chips" role="status">
      <span className={`safety-chip ${ws.data?.botMode === "paper" ? "is-ok" : "is-warn"}`}>Mode · <strong>{ws.data?.botMode.replaceAll("_", " ") ?? "Unknown"}</strong></span>
      <span className={`safety-chip ${ws.data?.killSwitch ? "is-ok" : "is-warn"}`}>Kill switch · <strong>{ws.data ? ws.data.killSwitch ? "ON · protected" : "OFF" : "Unknown"}</strong></span>
      <span className="safety-chip">Running agents · <strong>{bots.data?.runningCount ?? "Unknown"}</strong></span>
      <span className="safety-chip">Live permission · <strong>{ws.data ? ws.data.liveTradingEnabled ? "enabled" : "disabled" : "Unknown"}</strong></span>
    </div>
    {ws.error && <p className="bad" role="alert">Safety status unavailable: {ws.error}</p>}
    {bots.error && <p className="bad" role="alert">Execution status unavailable: {bots.error}</p>}
    {ws.data && !ws.data.killSwitch && <button className="btn btn-danger" disabled={busy} onClick={() => void protect()}>Engage kill switch</button>}
    <p className="muted">Synthetic experiments work with protection on. They never start agents or change execution mode.</p>
    {message && <p role="status">{message}</p>}
  </section>;
}

export function LabEditor({ open, initial, budget, onClose, onSaved }: { open: boolean; initial?: Agent | null; budget?: number | null; onClose: () => void; onSaved: (id?: string) => void }) {
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const container = wrapper.current;
    const controls = () => Array.from(container?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, textarea, summary, a[href]') ?? []).filter(e => e.getClientRects().length);
    controls()[0]?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = controls(); const first = list[0]; const last = list.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || !container?.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      if (!e.shiftKey && (document.activeElement === last || !container?.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => { document.removeEventListener("keydown", trap); previous?.focus(); };
  }, [open]);
  return <div ref={wrapper}><AgentEditorSheet open={open} initial={initial?.activeVersion ? {
    id: initial.id, displayName: initial.displayName, config: initial.activeVersion.config,
    activeVersionId: initial.activeVersion.id, isActive: initial.botStatus === "running",
  } : null} tradingBudgetUsd={budget} onClose={onClose} onSaved={opts => onSaved(opts?.id)} /></div>;
}

export function RunList({ runs }: { runs: Run[] }) {
  return <ul className="ux-list">{runs.map(run => <li key={run.id}>
    <div><span className="ux-tag">{run.metaJson?.engine === "ux-001-synthetic" ? "Synthetic simulation" : "Decision record"}</span>
      <h3><Link href={run.agentId ? `/ux-lab/agents/${run.agentId}?runId=${run.id}` : `/dashboard/mind-map?runId=${run.id}`}>
        {run.agentDisplayName ?? "Workspace"}{run.version ? ` · v${run.version}` : ""}
      </Link></h3>
      <p className="muted">{run.metaJson?.scenario ? `${run.metaJson.scenario} · seed ${run.metaJson.seed}` : `${run.symbol ?? "All symbols"} · ${run.status}`} · {run.cardCount} records</p>
    </div>
    <time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString()}</time>
  </li>)}</ul>;
}

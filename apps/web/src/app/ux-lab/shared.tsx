"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { readWorkflow, workflowHref, workflowNavigation } from "@/lib/strategy-workflow";
import { signOut } from "next-auth/react";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import type { AgentSummary, AgentVersionSummary } from "@/lib/gamified-agents";
import type { StrategyProfile } from "@alphabot/core-domain";
import type { BacktestMetrics } from "@alphabot/quant";

export type Workspace = { workspaceId: string; botMode: string; killSwitch: boolean; liveTradingEnabled: boolean; tradingBudgetUsd: number | null; lossLimitUsd: number | null };
export type Agent = AgentSummary & { botStatus?: string; archivedAt?: string | null; versions?: AgentVersionSummary[]; updatedAt?: string };
export type Run = { id: string; agentId: string | null; agentDisplayName: string | null; version: number | null; symbol: string | null; status: string; cardCount: number; createdAt: string; metaJson: { engine?: string; source?: string; scenario?: string; seed?: number; dataHash?: string; comparisonId?: string; metrics?: BacktestMetrics; simulationRunId?: string } | null };
export type Experiment = Run & { agentVersionId: string; config: StrategyProfile; signal: { action: string; reason: string; z1h?: number; z24h?: number }; policy: { checks: { code: string; ok: boolean; detail: string }[] } };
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
  if (resource.error) return <p className="bad" role="alert">{resource.error} {resource.error.includes("session") ? <Link href="/ux-lab/sign-in">Sign in</Link> : <button className="btn btn-ghost" onClick={() => window.location.reload()}>Reload</button>}</p>;
  return <>{children ?? <p className="muted">{empty}</p>}</>;
}

export function LabShell({ children, name, localLab }: { children: React.ReactNode; name: string; localLab: boolean }) {
  const pathname = usePathname();
  const ws = useResource<Workspace>("/api/v1/workspace");
  const search = useSearchParams();
  const context = readWorkflow(search);
  if (pathname.includes("/agents/")) context.agentId = pathname.split("/").at(-1);
  const destinations = workflowNavigation(context);
  const current = pathname === "/ux-lab" ? "Home" : pathname === "/ux-lab/my-agents" ? "My Agents" : pathname === "/ux-lab/history" ? "History" : "Experiments";
  return <div className="ux-frame">
    <a className="ux-skip" href="#workspace-content">Skip to workspace</a>
    <aside className="ux-sidebar">
      <Link className="ux-brand" href={workflowHref("/ux-lab", context)}><span className="ux-monogram" aria-hidden="true">A</span><span>Alphabot<small>Strategy Lab</small></span></Link>
      <nav aria-label="Strategy Lab">{destinations.map(([label, href]) => <Link key={href} href={href} aria-current={label === current ? "page" : undefined}>{label}</Link>)}</nav>
      <div className="ux-sidebar-bottom">
        <p className="ux-eyebrow">UX-002 · local prototype</p>
        <Link href={workflowHref("/dashboard/campus", context)}>Ticker House · original interface</Link>
        <p className="ux-account">{name}</p>
        <button className="campus-text-btn" onClick={() => void signOut({ callbackUrl: "/ux-lab/sign-in" })}>Sign out</button>
      </div>
    </aside>
    <main id="workspace-content" className="ux-main">
      <div className="sl-safety" role="status"><strong>Simulation only</strong> · Synthetic data · No orders
        <span>{ws.loading ? "Checking workspace…" : ws.error ? "Workspace status unavailable" : ws.data?.botMode === "paper" && !ws.data.liveTradingEnabled && ws.data.killSwitch ? "Paper workspace · protection on" : "Workspace protections differ — check before continuing"}{localLab ? " · Local lab" : ""}</span>
      </div>{children}
    </main>
  </div>;
}

export function RunList({ runs }: { runs: Run[] }) {
  return <ul className="ux-list">{runs.map(run => <li key={run.id}>
    <div><span className="ux-tag">{run.metaJson?.engine === "ux-001-synthetic" ? "Synthetic simulation" : "Decision record"}</span>
      <h3><Link href={run.agentId ? `/ux-lab/agents/${run.agentId}?step=evaluate&runId=${run.id}` : `/dashboard/mind-map?step=evaluate&runId=${run.id}`}>
        {run.agentDisplayName ?? "Workspace"}{run.version ? ` · v${run.version}` : ""}
      </Link></h3>
      <p className="muted">{run.metaJson?.scenario ? `${run.metaJson.scenario} · seed ${run.metaJson.seed}` : `${run.symbol ?? "All symbols"} · ${run.status}`} · {run.cardCount} records</p>
    </div>
    <time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString()}</time>
  </li>)}</ul>;
}

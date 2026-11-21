"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  formatHitRate,
  formatUsd,
  parseVersionConfig,
  snapshotForMode,
  type AgentSummary,
  type MetricMode,
  workspaceLane,
} from "@/lib/gamified-agents";
import { AgentEditorSheet } from "../../gamified/agent-editor-sheet";

type AgentDetail = AgentSummary & {
  versions?: { id: string; version: number; config: unknown }[];
  metrics?: AgentSummary["metrics"];
};

export function AgentDetailClient() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [mode, setMode] = useState<MetricMode>("paper");
  const [msg, setMsg] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [a, w] = await Promise.all([
      api<AgentDetail>(`/api/v1/agents/${id}`),
      api<{ botMode: string }>("/api/v1/workspace"),
    ]);
    if (a.status === 404) {
      setMsg(errText(a.body.error) || "Not found or feature disabled");
      return;
    }
    if (!a.ok) {
      setMsg(errText(a.body.error));
      return;
    }
    setAgent(a.body);
    setMode(w.ok ? workspaceLane(w.body.botMode) : "paper");
    setMsg(null);
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function activate() {
    const versionId = agent?.activeVersion?.id;
    if (!versionId) {
      setMsg("No version to activate");
      return;
    }
    const r = await api(`/api/v1/agents/${id}/versions/${versionId}/activate`, {
      method: "POST",
      json: {},
    });
    setMsg(r.ok ? "Activated" : errText(r.body.error));
    void refresh();
  }

  const config = parseVersionConfig(agent?.activeVersion?.config);

  if (!agent && !msg) {
    return (
      <main className="ag-shell">
        <p className="muted">Loading agent…</p>
      </main>
    );
  }

  if (!agent) {
    return (
      <main className="ag-shell">
        <p className="bad">{msg ?? "Not found"}</p>
        <Link href="/dashboard/agents">← Agents</Link>
      </main>
    );
  }

  const snap = snapshotForMode(agent.metrics, mode, "30d");

  return (
    <main className="ag-shell">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <p className="ag-kicker">Agent detail</p>
          <h1 style={{ margin: "0.2rem 0 0" }}>
            {agent.displayName}{" "}
            {agent.isActive ? <span className="ag-pill ag-pill--ok">Active</span> : null}
            {agent.activeVersion ? (
              <span className="muted" style={{ fontSize: "0.85rem", fontWeight: 400 }}>
                {" "}
                v{agent.activeVersion.version}
              </span>
            ) : null}
          </h1>
        </div>
        <Link className="btn btn-ghost" href="/dashboard/agents">
          ← Agents
        </Link>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      <section className="card" style={{ marginTop: "1rem" }}>
        <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Arena · {mode}</h2>
        {snap && snap.eligibility === "ok" ? (
          <p style={{ margin: 0 }}>
            {formatHitRate(snap.hitRate)} · {formatUsd(snap.profitUsd)} · n={snap.decisionCount}
            {snap.metricMode === "backtest" ? " · simulated" : ""}
          </p>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Warming up — need more scored decisions in this lane.
          </p>
        )}
      </section>

      <section className="card" style={{ marginTop: "1rem" }}>
        <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Config</h2>
        {config ? (
          <div className="kv">
            <span className="muted">Symbols</span>
            <span>{config.symbols.join(", ")}</span>
            <span className="muted">Timeframes</span>
            <span>{config.timeframes.join(", ")}</span>
            <span className="muted">Max notional</span>
            <span>${config.maxNotionalUsd}</span>
            <span className="muted">Max daily orders</span>
            <span>{config.maxDailyOrders}</span>
            <span className="muted">Max drawdown</span>
            <span>{config.maxDrawdownPct}%</span>
          </div>
        ) : (
          <p className="muted">No active version config.</p>
        )}
      </section>

      <div className="row" style={{ marginTop: "1rem" }}>
        {!agent.isActive ? (
          <button className="btn" type="button" onClick={() => void activate()}>
            Activate
          </button>
        ) : null}
        <button
          className="btn btn-ghost"
          type="button"
          onClick={() => setSheetOpen(true)}
          disabled={!config}
        >
          Edit
        </button>
        <Link className="btn btn-ghost" href="/dashboard/mind-map">
          Watch live
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/arena">
          Arena
        </Link>
      </div>

      <AgentEditorSheet
        open={sheetOpen}
        initial={
          config
            ? {
                id: agent.id,
                displayName: agent.displayName,
                config,
                activeVersionId: agent.activeVersion?.id,
                isActive: agent.isActive,
              }
            : null
        }
        onClose={() => setSheetOpen(false)}
        onSaved={(opts) => {
          void refresh();
          if (opts?.watch) router.push("/dashboard/mind-map");
        }}
      />
    </main>
  );
}

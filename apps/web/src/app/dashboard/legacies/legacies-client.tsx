"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  formatHitRate,
  formatUsd,
  snapshotForMode,
  type AgentSummary,
  workspaceLane,
} from "@/lib/gamified-agents";
import { DashboardNav } from "../dashboard-nav";
import { QuantAvatar } from "../components/quant-avatar";

type AgentsResponse = { agents: (AgentSummary & { archivedAt?: string | null })[] };

export function LegaciesClient() {
  const router = useRouter();
  const [agents, setAgents] = useState<(AgentSummary & { archivedAt?: string | null })[]>([]);
  const [lane, setLane] = useState(workspaceLane("paper"));
  const [msg, setMsg] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [w, a] = await Promise.all([
      api<{ botMode: string }>("/api/v1/workspace"),
      api<AgentsResponse>("/api/v1/agents?archived=1"),
    ]);
    if (w.ok) setLane(workspaceLane(w.body.botMode));
    if (a.status === 404) {
      setMsg("Gamified agents are off for this workspace.");
      return;
    }
    if (a.ok) {
      setAgents(a.body.agents ?? []);
      setMsg(null);
    } else {
      setMsg(errText(a.body.error));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function restore(id: string, name: string) {
    setRestoringId(id);
    const r = await api(`/api/v1/agents/${id}/restore`, { method: "POST", json: {} });
    setRestoringId(null);
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    setMsg(`Restored “${name}” to the Floor (idle).`);
    void refresh();
    router.push(`/dashboard/floor/${id}`);
  }

  return (
    <main className="ag-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · retired quants</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Wall of Legacies
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "36rem" }}>
            Fired quants are soft-archived here — recoverable, never hard-deleted.
          </p>
        </div>
        <DashboardNav includeHome={false} />
      </div>

      <div className="row" style={{ marginBottom: "1rem" }}>
        <Link className="btn btn-ghost" href="/dashboard/campus">
          ← Campus
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/floor">
          ← Floor
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/marketplace">
          Marketplace →
        </Link>
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      {agents.length === 0 ? (
        <section className="card">
          <p className="muted" style={{ margin: 0 }}>
            No retired quants yet. Fire someone from the Floor and they will appear here.
          </p>
        </section>
      ) : (
        <div className="ag-grid">
          {agents.map((agent) => {
            const snap = snapshotForMode(agent.metrics, lane, "30d");
            return (
              <article key={agent.id} className="ag-card legacy-card">
                <div className="quant-avatar-row">
                  <QuantAvatar
                    id={agent.id}
                    slug={agent.slug}
                    name={agent.displayName}
                    size={44}
                    status="legacy"
                  />
                  <div>
                    <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{agent.displayName}</h2>
                    <Link
                      href={`/dashboard/marketplace?agentId=${encodeURIComponent(agent.id)}`}
                      className="ag-pill mkt-pill-link"
                      title="Open Quants Marketplace provenance"
                    >
                      Legacy
                    </Link>
                    {snap && snap.hitRate >= 0.55 && snap.decisionCount >= 30 ? (
                      <Link
                        href={`/dashboard/marketplace?agentId=${encodeURIComponent(agent.id)}`}
                        className="prog-grad prog-grad--ok mkt-pill-link"
                      >
                        Marketplace Eligible
                      </Link>
                    ) : null}
                  </div>
                </div>
                {agent.archivedAt ? (
                  <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
                    Fired {new Date(agent.archivedAt).toLocaleString()}
                  </p>
                ) : null}
                <div className="ag-mini-stats muted">
                  {snap ? (
                    <>
                      {formatHitRate(snap.hitRate)} · {formatUsd(snap.profitUsd)} · n={snap.decisionCount}
                    </>
                  ) : (
                    "No stats on record"
                  )}
                </div>
                <div className="row ag-card-actions">
                  <button
                    className="btn"
                    type="button"
                    disabled={restoringId === agent.id}
                    onClick={() => void restore(agent.id, agent.displayName)}
                  >
                    Restore to Floor
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CardView, type CardRow } from "./card-view";

type RunRow = {
  id: string;
  symbol: string | null;
  status: string;
  createdAt: string;
  cardCount: number;
  edgeCount: number;
};

type EdgeRow = {
  id: string;
  fromCardId: string;
  toCardId: string;
  kind: string;
  label: string | null;
  weight: number | null;
};

export function MindMapClient() {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    cards: CardRow[];
    edges: EdgeRow[];
  } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    const res = await fetch("/api/v1/mind-map/runs");
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(j.error ?? "Failed to load runs");
      return;
    }
    setRuns(j.runs ?? []);
  }, []);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void (async () => {
      const res = await fetch(`/api/v1/mind-map/runs/${selectedId}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(j.error ?? "Load failed");
        return;
      }
      setDetail({ cards: j.cards ?? [], edges: j.edges ?? [] });
    })();
  }, [selectedId]);

  async function triggerTick() {
    setMsg(null);
    const res = await fetch("/api/v1/mind-map/tick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Queued job ${j.jobId}` : (j.error ?? "Queue failed"));
    setTimeout(() => void loadRuns(), 1200);
  }

  const cardTitle = (id: string) => detail?.cards.find((c) => c.id === id)?.title ?? id.slice(0, 8);

  return (
    <main style={{ maxWidth: 960, margin: "2rem auto", padding: "0 1.25rem" }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "1rem" }}>
        <h1 style={{ margin: 0 }}>Mind map (V2)</h1>
        <Link className="btn btn-ghost" href="/dashboard">
          ← Dashboard
        </Link>
      </div>

      <p className="muted" style={{ marginTop: 0 }}>
        Each <strong>run</strong> is one bot decision for one symbol: market snapshot → features → risk → signal →
        policy → order → broker response → fill. Execution, re-pricing and cancels attach to the run that created
        the order.
      </p>

      {msg ? <p style={{ color: "var(--ok)" }}>{msg}</p> : null}

      <section className="card" style={{ marginBottom: "1rem" }}>
        <h2 style={{ marginTop: 0 }}>Signal tick</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Runs the active strategy once for every symbol in the current mode. In shadow mode nothing is sent to the broker.
          Requires the worker process.
        </p>
        <button className="btn" type="button" onClick={() => void triggerTick()}>
          Run one tick now
        </button>
      </section>

      <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))" }}>
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Runs</h2>
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {runs.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    marginBottom: "0.35rem",
                    border: selectedId === r.id ? "1px solid var(--accent)" : "1px solid var(--border)",
                  }}
                  onClick={() => setSelectedId(r.id)}
                >
                  <div style={{ fontSize: "0.85rem", color: "var(--muted)" }}>
                    {new Date(r.createdAt).toLocaleString()}
                  </div>
                  <div>
                    {r.symbol ?? "—"} · {r.cardCount} cards · {r.edgeCount} edges
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {runs.length === 0 ? <p className="muted">No runs yet.</p> : null}
        </section>

        <section className="card" style={{ gridColumn: "span 2 / auto" }}>
          <h2 style={{ marginTop: 0 }}>Run detail</h2>
          {!selectedId ? (
            <p className="muted">Select a run.</p>
          ) : !detail ? (
            <p className="muted">Loading…</p>
          ) : (
            <>
              <h3 style={{ fontSize: "1rem", marginBottom: "0.5rem" }}>Transitions</h3>
              <ul style={{ paddingLeft: "1.1rem", marginBottom: "1.25rem" }}>
                {detail.edges.map((e) => (
                  <li key={e.id} style={{ marginBottom: "0.25rem" }}>
                    <span style={{ color: "var(--muted)" }}>{e.kind}</span> · {cardTitle(e.fromCardId)} →{" "}
                    {cardTitle(e.toCardId)}
                    {e.label ? ` (${e.label})` : ""}
                    {e.weight != null ? ` · p=${e.weight}` : ""}
                  </li>
                ))}
              </ul>
              <h3 style={{ fontSize: "1rem", marginBottom: "0.5rem" }}>Cards (timeline)</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                {detail.cards.map((c) => (
                  <CardView key={c.id} card={c} />
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

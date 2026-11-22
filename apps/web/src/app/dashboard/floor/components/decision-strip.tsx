"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

const PIPELINE = [
  { key: "MarketSnapshot", label: "Market" },
  { key: "FeatureVector", label: "Features" },
  { key: "Signal", label: "Signal" },
  { key: "PolicyDecision", label: "Policy" },
  { key: "OrderIntent", label: "Order" },
  { key: "VenueResponse", label: "Venue" },
  { key: "PnLUpdate", label: "Fill" },
] as const;

type RunRow = {
  id: string;
  symbol: string | null;
  status: string;
  cardCount: number;
};

type CardRow = { id: string; cardType: string };

function stageState(types: Set<string>, key: string): "done" | "current" | "idle" {
  if (!types.has(key)) {
    const idx = PIPELINE.findIndex((s) => s.key === key);
    const anyLater = PIPELINE.slice(idx + 1).some((s) => types.has(s.key));
    return anyLater ? "done" : "idle";
  }
  const idx = PIPELINE.findIndex((s) => s.key === key);
  const later = PIPELINE.slice(idx + 1).some((s) => types.has(s.key));
  return later ? "done" : "current";
}

type Props = {
  agentId: string;
  symbol?: string | null;
};

export function DecisionStrip({ agentId, symbol }: Props) {
  const [run, setRun] = useState<RunRow | null>(null);
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ agentId, take: "1" });
    if (symbol) params.set("symbol", symbol);
    const res = await fetch(`/api/v1/mind-map/runs?${params}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(j.error ?? "Failed to load runs");
      return;
    }
    const latest = (j.runs as RunRow[] | undefined)?.[0] ?? null;
    setRun(latest);
    if (!latest) {
      setTypes(new Set());
      return;
    }
    const detail = await fetch(`/api/v1/mind-map/runs/${latest.id}`);
    const d = await detail.json().catch(() => ({}));
    if (!detail.ok) {
      setMsg(d.error ?? "Failed to load run");
      return;
    }
    const cards = (d.cards as CardRow[] | undefined) ?? [];
    setTypes(new Set(cards.map((c) => c.cardType)));
    setMsg(null);
  }, [agentId, symbol]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, [load]);

  const mindMapHref = useMemo(() => {
    const q = new URLSearchParams({ agentId });
    if (run?.id) q.set("runId", run.id);
    if (symbol) q.set("symbol", symbol);
    return `/dashboard/mind-map?${q}`;
  }, [agentId, run?.id, symbol]);

  return (
    <section className="card desk-decision-strip">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>Decision strip</h2>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
            {run
              ? `Latest run · ${run.symbol ?? "—"} · ${run.status} · ${run.cardCount} cards`
              : "No mind-map runs for this quant yet"}
          </p>
        </div>
        <Link className="btn btn-ghost" href={mindMapHref}>
          Full mind map →
        </Link>
      </div>
      {msg ? <p className="muted">{msg}</p> : null}
      <div className="mm-pipeline desk-pipeline" style={{ marginTop: "0.85rem" }}>
        {PIPELINE.map((s, i) => {
          const st = stageState(types, s.key);
          return (
            <span key={s.key} style={{ display: "contents" }}>
              {i > 0 ? <span className="mm-pipeline-arrow">→</span> : null}
              <span
                className={`mm-pipeline-step${st === "done" ? " is-done" : ""}${
                  st === "current" ? " is-current mm-stage-active" : ""
                }`}
              >
                {s.label}
              </span>
            </span>
          );
        })}
      </div>
    </section>
  );
}

"use client";

import { useMemo, useState } from "react";
import { filterHqEvents, type HqEvent, type HqQueueStatus, type HqRoom } from "@alphabot/core-domain";
import { QuantAvatar } from "../../components/quant-avatar";

const STAGES: Array<{ id: "" | HqRoom; label: string }> = [
  { id: "", label: "All stages" },
  { id: "quant_desk", label: "Quant Desk" },
  { id: "risk_boardroom", label: "Risk / Boardroom" },
  { id: "venue_execution", label: "Venue / Execution" },
  { id: "reconcile_fill", label: "Reconcile / Fill" },
];

const STATUSES: Array<{ id: "" | HqQueueStatus; label: string }> = [
  { id: "", label: "Any status" },
  { id: "queued", label: "Queued" },
  { id: "in_flight", label: "In flight" },
  { id: "completed", label: "Completed" },
  { id: "rejected", label: "Rejected" },
];

export function HqTraceInspector(props: { events: HqEvent[] }) {
  const units = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of props.events) {
      if (e.unitId) map.set(e.unitId, e.unitLabel ?? e.unitId);
    }
    return [...map.entries()].slice(0, 20);
  }, [props.events]);

  const [unitId, setUnitId] = useState("");
  const [stage, setStage] = useState<"" | HqRoom>("");
  const [queueStatus, setQueueStatus] = useState<"" | HqQueueStatus>("");

  const traces = useMemo(() => {
    return filterHqEvents(props.events, {
      kind: "decision_trace",
      unitId: unitId || undefined,
      stage: stage || undefined,
      queueStatus: queueStatus || undefined,
    })
      .slice()
      .reverse()
      .slice(0, 40);
  }, [props.events, unitId, stage, queueStatus]);

  return (
    <section className="hq-panel" aria-label="Decision unit thoughts and trace inspector">
      <header className="hq-panel-head">
        <h2>Decision Thoughts & Trace</h2>
        <p className="muted">Filter by unit / stage — up to 20 quants stay scannable</p>
      </header>
      <div className="hq-filters row">
        <label>
          Unit
          <select value={unitId} onChange={(ev) => setUnitId(ev.target.value)}>
            <option value="">All units</option>
            {units.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Stage
          <select value={stage} onChange={(ev) => setStage(ev.target.value as "" | HqRoom)}>
            {STAGES.map((s) => (
              <option key={s.id || "all"} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select
            value={queueStatus}
            onChange={(ev) => setQueueStatus(ev.target.value as "" | HqQueueStatus)}
          >
            {STATUSES.map((s) => (
              <option key={s.id || "any"} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ul className="hq-trace-list">
        {traces.length === 0 ? (
          <li className="muted">No decision traces in the current window.</li>
        ) : (
          traces.map((e) => {
            const p = e.payload as {
              thesis?: string;
              signal?: string;
              confidence?: number;
              policyVerdict?: string;
              riskVerdict?: string;
              action?: string;
              skipReason?: string;
              marketContext?: { symbol?: string };
            };
            return (
              <li key={e.id} className="hq-trace-item">
                <div className="hq-trace-top">
                  <span className="quant-avatar-inline">
                    <QuantAvatar
                      id={e.unitId}
                      name={e.unitLabel}
                      size={28}
                      status="idle"
                    />
                    <strong>{e.unitLabel ?? e.unitId ?? "Unit"}</strong>
                  </span>
                  <span className="hq-pill">{e.stage?.replace(/_/g, " ") ?? "—"}</span>
                  {p.signal ? <span className={`hq-pill hq-pill--sig hq-pill--${p.signal}`}>{p.signal}</span> : null}
                  {typeof p.confidence === "number" ? (
                    <span className="muted">{Math.round(p.confidence * 100)}%</span>
                  ) : null}
                </div>
                <p>{p.thesis ?? p.action ?? "Decision update"}</p>
                <p className="muted">
                  {[p.marketContext?.symbol, p.policyVerdict, p.riskVerdict, p.skipReason]
                    .filter(Boolean)
                    .join(" · ") || e.createdAt}
                </p>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}

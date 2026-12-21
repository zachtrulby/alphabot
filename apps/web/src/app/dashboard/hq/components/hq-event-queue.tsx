"use client";

import type { HqEvent } from "@alphabot/core-domain";
import { QuantAvatar } from "../../components/quant-avatar";

function latestByCorrelation(events: HqEvent[]): HqEvent[] {
  const map = new Map<string, HqEvent>();
  for (const e of events) {
    if (e.kind !== "queue_state" || !e.queueStatus) continue;
    const key = e.correlationId ?? e.orderIntentId ?? e.id;
    const prev = map.get(key);
    if (!prev || e.seq >= prev.seq) map.set(key, e);
  }
  return [...map.values()].sort((a, b) => b.seq - a.seq);
}

export function HqEventQueue(props: { events: HqEvent[] }) {
  const latest = latestByCorrelation(props.events);
  const queued = latest.filter((e) => e.queueStatus === "queued");
  const active = latest.filter((e) => e.queueStatus === "in_flight");
  const recent = latest.filter((e) => e.queueStatus === "completed" || e.queueStatus === "rejected").slice(0, 12);

  return (
    <section className="hq-panel" aria-label="Current event queue">
      <header className="hq-panel-head">
        <h2>Current Event Queue</h2>
        <p className="muted">Queued · active · recent decisions / orders</p>
      </header>
      <div className="hq-queue-cols">
        <QueueCol title="Queued" items={queued} tone="queued" />
        <QueueCol title="In flight" items={active} tone="active" />
        <QueueCol title="Recent" items={recent} tone="recent" />
      </div>
    </section>
  );
}

function QueueCol(props: {
  title: string;
  items: HqEvent[];
  tone: "queued" | "active" | "recent";
}) {
  return (
    <div className={`hq-queue-col hq-queue-col--${props.tone}`}>
      <h3>
        {props.title} <span className="hq-count">{props.items.length}</span>
      </h3>
      <ul className="hq-queue-list">
        {props.items.length === 0 ? (
          <li className="muted hq-queue-empty">None</li>
        ) : (
          props.items.map((e) => {
            const payload = e.payload as { label?: string; detail?: string };
            return (
              <li key={e.id} className={`hq-queue-item hq-status--${e.queueStatus ?? "queued"}`}>
                <span className="quant-avatar-inline">
                  {e.unitId || e.unitLabel ? (
                    <QuantAvatar id={e.unitId} name={e.unitLabel} size={24} status="idle" />
                  ) : null}
                  <strong>{payload.label ?? e.unitLabel ?? e.kind}</strong>
                </span>
                <span className="muted">{payload.detail ?? e.stage ?? e.queueStatus}</span>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}

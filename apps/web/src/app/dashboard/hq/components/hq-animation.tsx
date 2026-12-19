"use client";

import { useEffect, useMemo, useState } from "react";
import type { HqEvent, HqRoom } from "@alphabot/core-domain";

const ROOMS: Array<{ id: HqRoom; label: string }> = [
  { id: "quant_desk", label: "Quant Desk" },
  { id: "risk_boardroom", label: "Risk / Boardroom" },
  { id: "venue_execution", label: "Venue / Execution" },
  { id: "reconcile_fill", label: "Reconcile / Fill" },
];

type Pulse = { id: string; from: HqRoom; to: HqRoom; label: string };

export function HqAnimation(props: { events: HqEvent[]; reducedMotion?: boolean }) {
  const [pulses, setPulses] = useState<Pulse[]>([]);

  const activeRooms = useMemo(() => {
    const set = new Set<HqRoom>();
    for (const e of props.events.slice(-30)) {
      if (e.stage) set.add(e.stage);
    }
    return set;
  }, [props.events]);

  useEffect(() => {
    const latest = props.events[props.events.length - 1];
    if (!latest || latest.kind !== "room_handoff") return;
    const p = latest.payload as { fromRoom?: HqRoom; toRoom?: HqRoom; label?: string };
    if (!p.fromRoom || !p.toRoom) return;
    const pulse: Pulse = {
      id: latest.id,
      from: p.fromRoom,
      to: p.toRoom,
      label: p.label ?? "handoff",
    };
    setPulses((prev) => [...prev.slice(-4), pulse]);
    if (props.reducedMotion) return;
    const t = setTimeout(() => {
      setPulses((prev) => prev.filter((x) => x.id !== pulse.id));
    }, 2200);
    return () => clearTimeout(t);
  }, [props.events, props.reducedMotion]);

  return (
    <section className="hq-panel hq-anim" aria-label="Animated HQ interactions">
      <header className="hq-panel-head">
        <h2>HQ Interactions</h2>
        <p className="muted">Live handoffs · Quant Desk → Risk → Venue → Reconcile</p>
      </header>
      <div className="hq-rooms" role="list">
        {ROOMS.map((room, i) => (
          <div key={room.id} className="hq-room-wrap" role="listitem">
            <div
              className={`hq-room${activeRooms.has(room.id) ? " is-active" : ""}`}
              data-room={room.id}
            >
              <span className="hq-room-label">{room.label}</span>
            </div>
            {i < ROOMS.length - 1 ? <span className="hq-room-rail" aria-hidden /> : null}
          </div>
        ))}
        {!props.reducedMotion
          ? pulses.map((p) => (
              <div
                key={p.id}
                className={`hq-pulse hq-pulse--${p.from}-to-${p.to}`}
                title={p.label}
                aria-hidden
              />
            ))
          : null}
      </div>
      {props.reducedMotion && pulses.length > 0 ? (
        <p className="hq-reduced-note muted" role="status">
          Latest handoff: {pulses[pulses.length - 1]!.label}
        </p>
      ) : null}
      <ul className="hq-handoff-log muted">
        {props.events
          .filter((e) => e.kind === "room_handoff")
          .slice(-6)
          .reverse()
          .map((e) => {
            const p = e.payload as { label?: string; fromRoom?: string; toRoom?: string };
            return (
              <li key={e.id}>
                {p.label ?? `${p.fromRoom} → ${p.toRoom}`} · {e.unitLabel ?? e.unitId ?? "unit"}
              </li>
            );
          })}
      </ul>
    </section>
  );
}

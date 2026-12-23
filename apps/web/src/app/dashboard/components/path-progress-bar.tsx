"use client";

import type { PathGate } from "@/lib/path-to-first-live-trade";
import { pathGatesDoneCount } from "@/lib/path-to-first-live-trade";
import { requestOpenLiveReadiness } from "@/lib/live-readiness-ui";

export function PathProgressBar(props: { gates: PathGate[]; className?: string }) {
  const done = pathGatesDoneCount(props.gates);
  const total = props.gates.length;

  return (
    <section
      className={`path-bar${props.className ? ` ${props.className}` : ""}`}
      aria-label="Path to First Live Trade"
    >
      <div className="path-bar-head">
        <strong>Path to First Live Trade</strong>
        <span className="muted">
          {done}/{total} gates
        </span>
      </div>
      <ol className="path-bar-gates">
        {props.gates.map((g) => {
          const mark = g.status === "done" ? "✓" : g.status === "active" ? "●" : "○";
          return (
            <li key={g.id} className={`path-gate path-gate--${g.status}`}>
              <span className="path-gate-mark" aria-hidden>
                {mark}
              </span>
              <span className="path-gate-body">
                <span className="path-gate-label">{g.label}</span>
                {g.status === "active" && g.id === "paper_soak" && g.progress != null ? (
                  <span
                    className="path-gate-meter"
                    role="progressbar"
                    aria-valuenow={Math.round(g.progress * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <span style={{ width: `${Math.round(g.progress * 100)}%` }} />
                  </span>
                ) : null}
                {g.status !== "done" && g.id === "webull_funded" && g.cta ? (
                  <button
                    type="button"
                    className="path-gate-cta"
                    onClick={() => requestOpenLiveReadiness()}
                  >
                    {g.cta}
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

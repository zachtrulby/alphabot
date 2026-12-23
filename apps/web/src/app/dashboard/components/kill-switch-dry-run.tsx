"use client";

import { useState } from "react";

/**
 * Paper-safe UI dry-run: Pause → Resume Desk once.
 * Does not call the real kill-switch API — Day-1 confidence drill only.
 */
export function KillSwitchDryRun(props: {
  open: boolean;
  onComplete: () => void;
  onSkip: () => void;
}) {
  const [phase, setPhase] = useState<"intro" | "paused" | "done">("intro");

  if (!props.open) return null;

  return (
    <div className="ks-dry-root" role="dialog" aria-modal="true" aria-labelledby="ks-dry-title">
      <div className="ks-dry-card">
        <p className="ag-kicker" style={{ margin: 0 }}>
          10-second drill
        </p>
        <h2 id="ks-dry-title" style={{ margin: "0.25rem 0 0.5rem", fontSize: "1.2rem" }}>
          Kill Switch dry-run
        </h2>
        <p className="muted" style={{ margin: "0 0 1rem", fontSize: "0.9rem" }}>
          Paper-safe UI only — you hold the red button. Pause the desk, then resume once.
        </p>

        {phase === "intro" ? (
          <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
            <button className="btn btn-danger" type="button" onClick={() => setPhase("paused")}>
              Pause Desk
            </button>
            <button className="btn btn-ghost" type="button" onClick={props.onSkip}>
              Skip for now
            </button>
          </div>
        ) : null}

        {phase === "paused" ? (
          <div>
            <p className="warn" style={{ margin: "0 0 0.75rem", fontSize: "0.9rem" }}>
              Desk paused (dry-run). Resume when ready.
            </p>
            <button
              className="btn"
              type="button"
              onClick={() => {
                setPhase("done");
                props.onComplete();
              }}
            >
              Resume Desk
            </button>
          </div>
        ) : null}

        {phase === "done" ? (
          <p className="ok" style={{ margin: 0, fontSize: "0.9rem" }}>
            You control the red button. Floor is yours.
          </p>
        ) : null}
      </div>
    </div>
  );
}

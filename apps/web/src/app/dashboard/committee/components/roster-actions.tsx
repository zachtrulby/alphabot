"use client";

import { formatHitRate, formatUsd } from "@/lib/gamified-agents";
import { QuantAvatar } from "../../components/quant-avatar";

export type PerformanceRow = {
  agentId: string;
  displayName: string;
  rank: number | null;
  hitRate: number;
  profitUsd: number;
  score: number;
  tradeCount: number;
  decisionCount: number;
  eligibility: string;
  pendingHrAction: string | null;
  isActive: boolean;
};

export function RosterActions(props: {
  rows: PerformanceRow[];
  busy: boolean;
  fireDraft: { agentId: string; rationale: string } | null;
  onFireDraftChange: (draft: { agentId: string; rationale: string } | null) => void;
  onProposeHire: () => void;
  onProposeModify: (agentId: string, name: string) => void;
  onProposeFire: (agentId: string, rationale: string) => void;
  onProposeTrading: (agentId: string, name: string, kind: "pause" | "reduce_notional" | "note") => void;
}) {
  return (
    <section className="card cm-board">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Performance board</h2>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
            HR CTAs propose only — President must clear. Trading evals apply without a vote.
          </p>
        </div>
        <button className="btn" type="button" disabled={props.busy} onClick={props.onProposeHire}>
          Propose Hire
        </button>
      </div>

      {props.rows.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          No scored quants yet. Hire from the Floor, then return when Arena metrics warm up.
        </p>
      ) : (
        <ul className="cm-board-list">
          {props.rows.map((r) => {
            const drafting = props.fireDraft?.agentId === r.agentId;
            return (
              <li key={r.agentId} className="cm-board-row">
                <div className="cm-board-main">
                  <span className="cm-board-rank muted">
                    {r.rank != null ? `#${r.rank}` : "—"}
                  </span>
                  <QuantAvatar
                    id={r.agentId}
                    name={r.displayName}
                    size={36}
                    status={r.isActive ? "live" : "idle"}
                  />
                  <div>
                    <strong>{r.displayName}</strong>
                    {r.pendingHrAction ? (
                      <span className="ag-pill ag-pill--warm">Pending {r.pendingHrAction}</span>
                    ) : null}
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      {formatHitRate(r.hitRate)} · {formatUsd(r.profitUsd)} · score{" "}
                      {r.score.toFixed(2)} · n={r.decisionCount}
                    </div>
                  </div>
                </div>
                <div className="cm-board-actions">
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={props.busy || Boolean(r.pendingHrAction)}
                    onClick={() => props.onProposeModify(r.agentId, r.displayName)}
                  >
                    Propose Modify
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={props.busy || Boolean(r.pendingHrAction)}
                    onClick={() =>
                      props.onFireDraftChange(
                        drafting ? null : { agentId: r.agentId, rationale: "" },
                      )
                    }
                  >
                    Propose Fire
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={props.busy}
                    onClick={() => props.onProposeTrading(r.agentId, r.displayName, "pause")}
                  >
                    Pause trade
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={props.busy}
                    onClick={() =>
                      props.onProposeTrading(r.agentId, r.displayName, "reduce_notional")
                    }
                  >
                    Cut size
                  </button>
                </div>
                {drafting ? (
                  <div className="cm-fire-draft">
                    <label className="muted" htmlFor={`fire-${r.agentId}`}>
                      Fire rationale (required)
                    </label>
                    <textarea
                      id={`fire-${r.agentId}`}
                      rows={3}
                      value={props.fireDraft?.rationale ?? ""}
                      placeholder="e.g. Losing too frequently; not adjusting on past performance."
                      onChange={(e) =>
                        props.onFireDraftChange({
                          agentId: r.agentId,
                          rationale: e.target.value,
                        })
                      }
                    />
                    <div className="row" style={{ gap: "0.5rem" }}>
                      <button
                        className="btn"
                        type="button"
                        disabled={props.busy || !(props.fireDraft?.rationale.trim())}
                        onClick={() => {
                          const rationale = props.fireDraft?.rationale.trim() ?? "";
                          if (!rationale) return;
                          props.onProposeFire(r.agentId, rationale);
                        }}
                      >
                        Submit Fire proposal
                      </button>
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => props.onFireDraftChange(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

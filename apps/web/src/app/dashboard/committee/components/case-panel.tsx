"use client";

export type HrCase = {
  id: string;
  action: string;
  status: string;
  agentId: string | null;
  agentDisplayName: string | null;
  rationale: string | null;
  payload: unknown;
  createdAt: string;
  resolutionNote: string | null;
};

export type TradingCase = {
  id: string;
  kind: string;
  status: string;
  agentId: string | null;
  agentDisplayName: string | null;
  summary: string;
  detail: string | null;
  createdAt: string;
  appliedAt: string | null;
};

export function CasePanel(props: {
  hr: HrCase | null;
  trading: TradingCase | null;
  busy: boolean;
  onClearHr: (id: string) => void;
  onRejectHr: (id: string) => void;
  onApplyTrading: (id: string) => void;
  onDismissTrading: (id: string) => void;
}) {
  const { hr, trading } = props;

  if (!hr && !trading) {
    return (
      <section className="card cm-case">
        <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>Case detail</h2>
        <p className="muted" style={{ margin: 0 }}>
          Select a queue item. HR awaits your clearance as Board President; trading decisions are
          board-owned.
        </p>
      </section>
    );
  }

  if (hr) {
    const pending = hr.status === "pending";
    return (
      <section className="card cm-case">
        <p className="ag-kicker">HR proposal · President gate</p>
        <h2 style={{ margin: "0.2rem 0 0.5rem", fontSize: "1.2rem", textTransform: "capitalize" }}>
          {hr.action}
          {hr.agentDisplayName ? ` · ${hr.agentDisplayName}` : ""}
        </h2>
        <p className="muted" style={{ margin: "0 0 0.75rem", fontSize: "0.85rem" }}>
          Status: {hr.status} · filed {new Date(hr.createdAt).toLocaleString()}
        </p>
        {hr.rationale ? (
          <div className="cm-rationale">
            <strong>Rationale</strong>
            <p style={{ margin: "0.35rem 0 0" }}>{hr.rationale}</p>
          </div>
        ) : hr.action === "fire" ? (
          <p className="warn">Missing fire rationale — reject or ask board to refile.</p>
        ) : null}
        {hr.resolutionNote ? (
          <p className="muted" style={{ fontSize: "0.85rem" }}>
            Note: {hr.resolutionNote}
          </p>
        ) : null}
        {pending ? (
          <div className="row" style={{ gap: "0.5rem", marginTop: "1rem", flexWrap: "wrap" }}>
            <button
              className="btn"
              type="button"
              disabled={props.busy}
              onClick={() => props.onClearHr(hr.id)}
            >
              Clear (execute)
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              disabled={props.busy}
              onClick={() => props.onRejectHr(hr.id)}
            >
              Reject
            </button>
          </div>
        ) : null}
      </section>
    );
  }

  if (!trading) return null;

  const open = trading.status === "open";
  return (
    <section className="card cm-case">
      <p className="ag-kicker">Trading decision · board-owned</p>
      <h2 style={{ margin: "0.2rem 0 0.5rem", fontSize: "1.2rem" }}>
        {trading.kind}
        {trading.agentDisplayName ? ` · ${trading.agentDisplayName}` : ""}
      </h2>
      <p style={{ margin: "0 0 0.5rem" }}>{trading.summary}</p>
      {trading.detail ? (
        <p className="muted" style={{ margin: "0 0 0.75rem", whiteSpace: "pre-wrap" }}>
          {trading.detail}
        </p>
      ) : null}
      <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
        Status: {trading.status} · opened {new Date(trading.createdAt).toLocaleString()}
        {trading.appliedAt ? ` · applied ${new Date(trading.appliedAt).toLocaleString()}` : ""}
      </p>
      {open ? (
        <div className="row" style={{ gap: "0.5rem", marginTop: "1rem", flexWrap: "wrap" }}>
          <button
            className="btn"
            type="button"
            disabled={props.busy}
            onClick={() => props.onApplyTrading(trading.id)}
          >
            Apply (board)
          </button>
          <button
            className="btn btn-ghost"
            type="button"
            disabled={props.busy}
            onClick={() => props.onDismissTrading(trading.id)}
          >
            Dismiss
          </button>
        </div>
      ) : null}
    </section>
  );
}

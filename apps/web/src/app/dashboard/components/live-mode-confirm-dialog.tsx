"use client";

type Props = {
  open: boolean;
  toMode: "live_limited" | "live_full";
  budgetUsd: number | null;
  lossLimitUsd: number | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/** Explicit intent gate before real-money live modes. */
export function LiveModeConfirmDialog(props: Props) {
  if (!props.open) return null;
  const label = props.toMode === "live_full" ? "Live (full)" : "Live (limited)";
  return (
    <div className="live-confirm-backdrop" role="presentation" onClick={props.onCancel}>
      <div
        className="live-confirm-dialog card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="live-confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="live-confirm-title" style={{ marginTop: 0 }}>
          Are you sure?
        </h2>
        <p>
          You are about to switch to <strong>{label}</strong>. Quant bots will place{" "}
          <strong>real orders</strong> in your connected brokerage account under your budget and loss limit.
        </p>
        <ul className="muted" style={{ paddingLeft: "1.1rem", fontSize: "0.9rem" }}>
          <li>Budget: {props.budgetUsd != null ? `$${props.budgetUsd}` : "not set"}</li>
          <li>Loss limit: {props.lossLimitUsd != null ? `$${props.lossLimitUsd}` : "not set"}</li>
          <li>Paper and shadow stay available — you can switch back anytime.</li>
        </ul>
        <p className="warn" style={{ fontSize: "0.9rem" }}>
          Only continue if you intend to trade live with your quant bots.
        </p>
        <div className="row" style={{ justifyContent: "flex-end", gap: "0.5rem", marginTop: "1rem" }}>
          <button className="btn btn-ghost" type="button" disabled={props.busy} onClick={props.onCancel}>
            Cancel
          </button>
          <button className="btn btn-danger" type="button" disabled={props.busy} onClick={props.onConfirm}>
            Yes, enable {label}
          </button>
        </div>
      </div>
    </div>
  );
}

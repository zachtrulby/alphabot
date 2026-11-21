"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type State = {
  connection: { label: string; environment: string | null; status: string; lastValidatedAt: string | null } | null;
  market: { isOpen: boolean; minutesToClose: number; date: string };
  account: {
    settledCashUsd: number;
    unsettledCashUsd: number;
    frozenCashUsd: number;
    positions: { symbol: string; quantity: number; avgCost: number; lastPrice?: number }[];
    refreshedAt: string;
  } | null;
  budget: {
    tradingBudgetUsd: number | null;
    deployedCapitalUsd: number;
    lossLimitUsd: number | null;
    pnlSinceBudgetStartUsd: number;
    budgetStartedAt: string | null;
  };
  orders: {
    id: string;
    symbol: string;
    side: string;
    status: string;
    quantity: number;
    limitPrice: number | null;
    filledQuantity: number;
    avgFillPrice: number | null;
    attempt: number;
    urgency: string;
    cancelReason: string | null;
    rejectReason: string | null;
    createdAt: string;
  }[];
};

const usd = (n: number | null | undefined) => (n == null ? "—" : `$${n.toFixed(2)}`);

export function LivePanel() {
  const [s, setS] = useState<State | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/v1/broker/state");
    if (r.ok) setS(await r.json());
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  if (!s) return null;
  const b = s.budget;
  const lossUsed = b.lossLimitUsd ? Math.max(0, -b.pnlSinceBudgetStartUsd) / b.lossLimitUsd : 0;

  return (
    <section className="card" style={{ marginBottom: "1rem" }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Broker</h2>
        <Link className="btn btn-ghost" href="/dashboard/connect/webull">
          {s.connection ? "Manage Webull →" : "Connect Webull →"}
        </Link>
      </div>
      {!s.connection ? (
        <p className="muted">No validated broker connection yet.</p>
      ) : (
        <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", marginTop: "0.75rem" }}>
          <div className="kv">
            <span className="muted">Connection</span>
            <span>
              {s.connection.label} <span className={s.connection.environment === "live" ? "warn" : "muted"}>({s.connection.environment})</span>
            </span>
            <span className="muted">Market</span>
            <span>{s.market.isOpen ? `open · ${s.market.minutesToClose} min to close` : "closed"}</span>
            <span className="muted">Settled cash</span>
            <span>{usd(s.account?.settledCashUsd)}</span>
            <span className="muted">Unsettled</span>
            <span>{usd(s.account?.unsettledCashUsd)}</span>
            <span className="muted">Held for orders</span>
            <span>{usd(s.account?.frozenCashUsd)}</span>
            <span className="muted">Refreshed</span>
            <span>{s.account ? new Date(s.account.refreshedAt).toLocaleTimeString() : "—"}</span>
          </div>
          <div className="kv">
            <span className="muted">Budget</span>
            <span>{usd(b.tradingBudgetUsd)}</span>
            <span className="muted">Deployed</span>
            <span>{usd(b.deployedCapitalUsd)}</span>
            <span className="muted">Bot PnL</span>
            <span className={b.pnlSinceBudgetStartUsd >= 0 ? "ok" : "bad"}>{usd(b.pnlSinceBudgetStartUsd)}</span>
            <span className="muted">Loss limit</span>
            <span>
              {usd(b.lossLimitUsd)}
              {b.lossLimitUsd ? <span className={lossUsed > 0.75 ? "bad" : "muted"}> · {Math.round(lossUsed * 100)}% used</span> : null}
            </span>
          </div>
        </div>
      )}
      {s.orders.length > 0 ? (
        <table style={{ width: "100%", fontSize: "0.85rem", marginTop: "1rem", borderCollapse: "collapse" }}>
          <thead>
            <tr className="muted">
              <th align="left">Time</th>
              <th align="left">Order</th>
              <th align="right">Limit</th>
              <th align="right">Filled</th>
              <th align="left">Status</th>
            </tr>
          </thead>
          <tbody>
            {s.orders.map((o) => (
              <tr key={o.id} style={{ borderTop: "1px solid var(--border)" }}>
                <td>{new Date(o.createdAt).toLocaleTimeString()}</td>
                <td>
                  {o.side.toUpperCase()} {o.quantity} {o.symbol}
                  <span className="muted"> · try {o.attempt} · {o.urgency}</span>
                </td>
                <td align="right">{usd(o.limitPrice)}</td>
                <td align="right">
                  {o.filledQuantity > 0 ? `${o.filledQuantity} @ ${usd(o.avgFillPrice)}` : "—"}
                </td>
                <td className={o.status === "filled" ? "ok" : o.status === "rejected" ? "bad" : undefined}>
                  {o.status}
                  {o.cancelReason ? <span className="muted"> ({o.cancelReason.replace("_", " ")})</span> : null}
                  {o.rejectReason ? <span className="muted"> ({o.rejectReason})</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

"use client";

import type { StrategyProfile } from "@alphabot/core-domain";

/**
 * Collapsed "Quant Internals" — buries raw strategy knobs (entryK, windows, etc.)
 * away from Managing Partner Day-1 surfaces.
 */
export function QuantInternalsDrawer(props: {
  config?: StrategyProfile | null;
  title?: string;
}) {
  const c = props.config;
  if (!c) return null;

  const rows: { key: string; value: string }[] = [
    { key: "entryK", value: String(c.stdDevEntryMultiplier ?? "—") },
    { key: "window1h", value: String(c.window1h ?? "—") },
    { key: "window24h", value: String(c.window24h ?? "—") },
    { key: "symbols", value: Array.isArray(c.symbols) ? c.symbols.join(", ") : "—" },
    { key: "maxNotionalUsd", value: `$${c.maxNotionalUsd}` },
    { key: "maxDailyOrders", value: String(c.maxDailyOrders) },
    { key: "maxDrawdownPct", value: `${c.maxDrawdownPct}%` },
    { key: "slippageBps", value: String(c.slippageBps) },
    { key: "feeBps", value: String(c.feeBps) },
  ];

  return (
    <details className="quant-internals">
      <summary>{props.title ?? "Quant Internals"}</summary>
      <dl className="quant-internals-grid">
        {rows.map((r) => (
          <div key={r.key} className="quant-internals-row">
            <dt>{r.key}</dt>
            <dd>
              <code>{r.value}</code>
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

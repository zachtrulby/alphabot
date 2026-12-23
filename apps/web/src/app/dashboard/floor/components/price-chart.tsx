"use client";

import { useMemo } from "react";

export type ChartBar = {
  ts: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type ChartMarker = {
  id: string;
  kind: "signal" | "fill" | "order";
  ts: string;
  side: string | null;
  price: number | null;
  label: string;
};

type Props = {
  bars: ChartBar[];
  markers: ChartMarker[];
  symbol: string;
  timeframe: string;
  seeded?: boolean;
  loading?: boolean;
  /** "ok" | "empty" | "unavailable" from the chart API; anything but ok shows an honest no-data message. */
  status?: string | null;
  reason?: string | null;
  source?: string | null;
};

const W = 640;
const H = 260;
const PAD = { top: 16, right: 12, bottom: 28, left: 48 };

function markerColor(kind: ChartMarker["kind"], side: string | null): string {
  if (kind === "signal") return "#34d399";
  if (kind === "order") return "var(--accent)";
  if (side?.toLowerCase() === "sell") return "var(--bad, #f87171)";
  return "var(--ok)";
}

export function PriceChart({ bars, markers, symbol, timeframe, loading, status, reason, source }: Props) {
  const geom = useMemo(() => {
    if (bars.length < 2) return null;
    const closes = bars.map((b) => b.close);
    const highs = bars.map((b) => b.high);
    const lows = bars.map((b) => b.low);
    const minP = Math.min(...lows);
    const maxP = Math.max(...highs);
    const span = Math.max(maxP - minP, maxP * 0.002, 1e-6);
    const minT = new Date(bars[0]!.ts).getTime();
    const maxT = new Date(bars[bars.length - 1]!.ts).getTime();
    const tSpan = Math.max(maxT - minT, 1);
    const innerW = W - PAD.left - PAD.right;
    const innerH = H - PAD.top - PAD.bottom;

    const xAt = (ts: number) => PAD.left + ((ts - minT) / tSpan) * innerW;
    const yAt = (p: number) => PAD.top + ((maxP - p) / span) * innerH;

    const line = bars
      .map((b, i) => {
        const x = xAt(new Date(b.ts).getTime());
        const y = yAt(b.close);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");

    const candles = bars.map((b) => {
      const x = xAt(new Date(b.ts).getTime());
      const yO = yAt(b.open);
      const yC = yAt(b.close);
      const yH = yAt(b.high);
      const yL = yAt(b.low);
      const up = b.close >= b.open;
      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(Math.abs(yC - yO), 1.2);
      return { x, yH, yL, bodyTop, bodyH, up };
    });

    const placed = markers
      .map((m) => {
        const ts = new Date(m.ts).getTime();
        if (ts < minT || ts > maxT + 60_000) return null;
        const price =
          m.price != null && Number.isFinite(m.price)
            ? m.price
            : (() => {
                // Snap to nearest bar close when payload has no price.
                let best = bars[0]!;
                let bestD = Math.abs(new Date(best.ts).getTime() - ts);
                for (const b of bars) {
                  const d = Math.abs(new Date(b.ts).getTime() - ts);
                  if (d < bestD) {
                    best = b;
                    bestD = d;
                  }
                }
                return best.close;
              })();
        return {
          ...m,
          x: xAt(Math.min(Math.max(ts, minT), maxT)),
          y: yAt(Math.min(Math.max(price, minP), maxP)),
        };
      })
      .filter(Boolean) as (ChartMarker & { x: number; y: number })[];

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const p = maxP - t * span;
      return { y: yAt(p), label: p >= 1000 ? p.toFixed(0) : p.toFixed(2) };
    });

    return { line, candles, placed, yTicks, last: closes[closes.length - 1]! };
  }, [bars, markers]);

  return (
    <section className="card desk-chart">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 style={{ margin: 0, fontSize: "1rem" }}>
          {symbol} <span className="muted" style={{ fontWeight: 400, fontSize: "0.8rem" }}>{timeframe}</span>
        </h2>
        <span className="muted" style={{ fontSize: "0.75rem" }}>
          {loading ? "Loading…" : status && status !== "ok" ? "no data" : source ? "real prices · " + source : "real prices"}
          {geom ? ` · last ${geom.last.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : ""}
        </span>
      </div>
      {!geom ? (
        <p className="muted" style={{ marginBottom: 0 }}>
          {loading
            ? "Loading bars…"
            : status === "unavailable"
              ? (reason ?? "Real price data is unavailable right now.")
              : (reason ?? "No real price data for this symbol yet.")}
        </p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          height={H}
          role="img"
          aria-label={`${symbol} price chart`}
          className="desk-chart-svg"
        >
          {geom.yTicks.map((t) => (
            <g key={t.y}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={t.y}
                y2={t.y}
                stroke="var(--border)"
                strokeWidth={1}
                opacity={0.6}
              />
              <text x={4} y={t.y + 3} fill="var(--muted)" fontSize={10}>
                {t.label}
              </text>
            </g>
          ))}
          {geom.candles.map((c, i) => (
            <g key={i} opacity={0.35}>
              <line x1={c.x} x2={c.x} y1={c.yH} y2={c.yL} stroke={c.up ? "var(--ok)" : "#f87171"} strokeWidth={1} />
              <rect
                x={c.x - 2}
                y={c.bodyTop}
                width={4}
                height={c.bodyH}
                fill={c.up ? "var(--ok)" : "#f87171"}
              />
            </g>
          ))}
          <path d={geom.line} fill="none" stroke="var(--accent)" strokeWidth={1.75} />
          {geom.placed.map((m) => (
            <g key={m.id}>
              <circle
                cx={m.x}
                cy={m.y}
                r={m.kind === "fill" ? 5 : 4}
                fill={markerColor(m.kind, m.side)}
                stroke="var(--panel)"
                strokeWidth={1.5}
              >
                <title>
                  {m.kind}: {m.label}
                  {m.side ? ` · ${m.side}` : ""}
                </title>
              </circle>
              {m.kind === "fill" ? (
                <text
                  x={m.x}
                  y={m.y - 8}
                  textAnchor="middle"
                  fill={markerColor(m.kind, m.side)}
                  fontSize={9}
                  fontWeight={600}
                >
                  {m.side?.toUpperCase().startsWith("S") ? "S" : "B"}
                </text>
              ) : null}
            </g>
          ))}
        </svg>
      )}
      <div className="desk-chart-legend muted">
        <span>
          <i className="desk-dot desk-dot--signal" /> Signal
        </span>
        <span>
          <i className="desk-dot desk-dot--order" /> Order
        </span>
        <span>
          <i className="desk-dot desk-dot--fill" /> Fill
        </span>
      </div>
    </section>
  );
}

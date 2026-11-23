
export function PriceSampleChart({ prices, label }: { prices: number[]; label: string }) {
  const low = Math.min(...prices); const high = Math.max(...prices);
  const points = prices.map((price, i) => `${48 + i / Math.max(1, prices.length - 1) * 440},${190 - (price - low) / Math.max(0.001, high - low) * 150}`).join(" ");
  return <figure className="intro-chart"><svg viewBox="0 0 520 240" role="img" aria-label={label}>
    <title>{`${label}. ${prices.length} generated hourly prices, from ${prices[0]?.toFixed(2)} to ${prices.at(-1)?.toFixed(2)} normalized units. Not historical observations.`}</title>
    {[40, 115, 190].map(y => <line key={y} x1="48" x2="488" y1={y} y2={y} stroke="var(--border)" strokeDasharray="4 6" />)}
    <text x="4" y="44">{high.toFixed(1)}</text><text x="4" y="194">{low.toFixed(1)}</text>
    <polyline points={points} fill="none" stroke="var(--lamp)" strokeWidth="2.5" strokeLinejoin="round" />
    <text x="48" y="225">Start</text><text x="403" y="225">Final sample</text>
  </svg><figcaption>Generated hourly prices · normalized units · seed 42</figcaption></figure>;
}

export function SampleDecision({ signal, entry }: { signal: { action: string; z1h: number; z24h: number; reason: string }; entry: number }) {
  const explanation = signal.action === "buy"
    ? "The dip was large enough for this setting, and the daily trend check allowed it. The agent proposed a buy. Nothing was purchased."
    : signal.z1h <= -entry && signal.z24h <= -entry
      ? "A dip qualified, but the daily prices were falling too. The trend check kept the agent waiting. Nothing was purchased."
      : "The price was not low enough to trigger this agent’s dip rule. It waited instead of proposing a buy.";
  return <><p className="intro-result-label">Final-sample decision</p><h2>{signal.action === "buy" ? "The agent found a dip to consider." : "The agent chose to wait."}</h2><p>{explanation}</p></>;
}

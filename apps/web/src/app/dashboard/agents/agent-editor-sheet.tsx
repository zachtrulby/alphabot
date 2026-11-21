"use client";

import { useEffect, useState } from "react";
import type { StrategyProfile } from "@alphabot/core-domain";

type PresetMap = Record<string, StrategyProfile>;

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: (agentId: string) => void;
  /** Prefill for edit (publishes a new version). */
  editAgentId?: string | null;
  initialName?: string;
  initialConfig?: StrategyProfile | null;
};

const TIMEFRAMES = ["5m", "15m", "30m", "1h", "24h"] as const;

export function AgentEditorSheet({
  open,
  onClose,
  onSaved,
  editAgentId,
  initialName,
  initialConfig,
}: Props) {
  const [presets, setPresets] = useState<{ strategy: PresetMap; equity: PresetMap } | null>(null);
  const [name, setName] = useState(initialName ?? "");
  const [config, setConfig] = useState<StrategyProfile | null>(initialConfig ?? null);
  const [activate, setActivate] = useState(!editAgentId);
  const [advanced, setAdvanced] = useState(false);
  const [symbolInput, setSymbolInput] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    void fetch("/api/v1/strategy-profiles/presets")
      .then((r) => r.json())
      .then((j) => setPresets({ strategy: j.presets ?? {}, equity: j.equityPresets ?? {} }));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setName(initialName ?? "");
    setConfig(initialConfig ?? null);
    setActivate(!editAgentId);
    setMsg(null);
  }, [open, editAgentId, initialName, initialConfig]);

  if (!open) return null;

  function applyPreset(p: StrategyProfile, label: string) {
    setConfig({ ...p });
    if (!name.trim()) setName(label);
  }

  function toggleTf(tf: (typeof TIMEFRAMES)[number]) {
    if (!config) return;
    const has = config.timeframes.includes(tf);
    const timeframes = has
      ? config.timeframes.filter((t) => t !== tf)
      : [...config.timeframes, tf];
    if (timeframes.length === 0) return;
    setConfig({ ...config, timeframes });
  }

  function addSymbol() {
    if (!config) return;
    const s = symbolInput.trim().toUpperCase();
    if (!s || config.symbols.includes(s)) return;
    setConfig({ ...config, symbols: [...config.symbols, s] });
    setSymbolInput("");
  }

  async function save() {
    if (!config || !name.trim()) {
      setMsg("Name and a starting config are required");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      if (editAgentId) {
        const res = await fetch(`/api/v1/agents/${editAgentId}/versions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            config: { ...config, name: name.trim() },
            changeSummary: "Edited from Agents sheet",
            activate,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMsg(j.error ?? "Save failed");
          return;
        }
        if (name.trim() !== initialName) {
          await fetch(`/api/v1/agents/${editAgentId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ displayName: name.trim() }),
          });
        }
        onSaved(editAgentId);
      } else {
        const res = await fetch("/api/v1/agents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            displayName: name.trim(),
            origin: "preset",
            config: { ...config, name: name.trim() },
            activate,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMsg(j.error ?? "Create failed");
          return;
        }
        onSaved(j.id);
      }
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ag-sheet-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="ag-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={editAgentId ? "Edit agent" : "New agent"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
          <h2 style={{ margin: 0 }}>{editAgentId ? "Edit agent" : "New agent"}</h2>
          <button className="btn btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        {!editAgentId ? (
          <section style={{ marginBottom: "1rem" }}>
            <div className="muted" style={{ fontSize: "0.78rem", marginBottom: "0.4rem" }}>
              Start from
            </div>
            <div className="row">
              {presets
                ? [
                    ...Object.entries(presets.equity).map(([k, p]) => (
                      <button
                        key={`eq-${k}`}
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => applyPreset(p, p.name)}
                      >
                        {p.name}
                      </button>
                    )),
                    ...Object.entries(presets.strategy).map(([k, p]) => (
                      <button
                        key={`st-${k}`}
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => applyPreset(p, `Crypto · ${p.name}`)}
                      >
                        Crypto · {p.name}
                      </button>
                    )),
                  ]
                : null}
            </div>
          </section>
        ) : null}

        <label className="label" style={{ marginBottom: "0.75rem" }}>
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        {config ? (
          <>
            <div style={{ marginBottom: "0.75rem" }}>
              <div className="muted" style={{ fontSize: "0.78rem", marginBottom: "0.35rem" }}>
                Universe
              </div>
              <div className="row">
                {config.symbols.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="ag-chip"
                    onClick={() =>
                      setConfig({ ...config, symbols: config.symbols.filter((x) => x !== s) })
                    }
                  >
                    {s} ×
                  </button>
                ))}
              </div>
              <div className="row" style={{ marginTop: "0.4rem" }}>
                <input
                  className="input"
                  placeholder="Add symbol"
                  value={symbolInput}
                  onChange={(e) => setSymbolInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addSymbol();
                    }
                  }}
                />
                <button className="btn btn-ghost" type="button" onClick={addSymbol}>
                  Add
                </button>
              </div>
            </div>

            <div style={{ marginBottom: "0.75rem" }}>
              <div className="muted" style={{ fontSize: "0.78rem", marginBottom: "0.35rem" }}>
                Cadence
              </div>
              <div className="row">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    className={`ag-chip${config.timeframes.includes(tf) ? " is-on" : ""}`}
                    onClick={() => toggleTf(tf)}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <div className="ag-dials">
              <label className="label">
                Max notional USD
                <input
                  className="input"
                  type="number"
                  value={config.maxNotionalUsd}
                  onChange={(e) => setConfig({ ...config, maxNotionalUsd: Number(e.target.value) })}
                />
              </label>
              <label className="label">
                Max daily orders
                <input
                  className="input"
                  type="number"
                  value={config.maxDailyOrders}
                  onChange={(e) => setConfig({ ...config, maxDailyOrders: Number(e.target.value) })}
                />
              </label>
              <label className="label">
                Max drawdown %
                <input
                  className="input"
                  type="number"
                  value={config.maxDrawdownPct}
                  onChange={(e) => setConfig({ ...config, maxDrawdownPct: Number(e.target.value) })}
                />
              </label>
              <label className="label">
                Entry multiplier
                <input
                  className="input"
                  type="number"
                  step="0.1"
                  value={config.stdDevEntryMultiplier}
                  onChange={(e) =>
                    setConfig({ ...config, stdDevEntryMultiplier: Number(e.target.value) })
                  }
                />
              </label>
              <label className="label">
                Sentiment weight
                <input
                  className="input"
                  type="number"
                  step="0.05"
                  min={0}
                  max={1}
                  value={config.sentimentWeight}
                  onChange={(e) => setConfig({ ...config, sentimentWeight: Number(e.target.value) })}
                />
              </label>
            </div>

            <button
              className="btn btn-ghost"
              type="button"
              style={{ margin: "0.75rem 0" }}
              onClick={() => setAdvanced((v) => !v)}
            >
              {advanced ? "Hide advanced" : "Advanced"}
            </button>
            {advanced ? (
              <div className="ag-dials">
                <label className="label">
                  MC paths
                  <input
                    className="input"
                    type="number"
                    value={config.monteCarloPaths}
                    onChange={(e) =>
                      setConfig({ ...config, monteCarloPaths: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="label">
                  Slippage bps
                  <input
                    className="input"
                    type="number"
                    value={config.slippageBps}
                    onChange={(e) => setConfig({ ...config, slippageBps: Number(e.target.value) })}
                  />
                </label>
                <label className="label">
                  Fee bps
                  <input
                    className="input"
                    type="number"
                    value={config.feeBps}
                    onChange={(e) => setConfig({ ...config, feeBps: Number(e.target.value) })}
                  />
                </label>
              </div>
            ) : null}

            <label className="row" style={{ margin: "0.75rem 0" }}>
              <input
                type="checkbox"
                checked={activate}
                onChange={(e) => setActivate(e.target.checked)}
              />
              Make active after save
            </label>
          </>
        ) : (
          <p className="muted">Pick a preset to begin.</p>
        )}

        {msg ? <p className="bad">{msg}</p> : null}

        <div className="row" style={{ marginTop: "1rem" }}>
          <button className="btn" type="button" disabled={busy || !config} onClick={() => void save()}>
            {editAgentId ? "Save version" : "Save agent"}
          </button>
          <button className="btn btn-ghost" type="button" onClick={onClose}>
            Discard
          </button>
        </div>
        {editAgentId ? (
          <p className="muted" style={{ fontSize: "0.8rem", marginTop: "0.75rem" }}>
            Edits publish a new immutable version. Open positions are unchanged.
          </p>
        ) : null}
      </aside>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import type { StrategyProfile, Timeframe } from "@alphabot/core-domain";
import { blankStrategyConfig } from "@/lib/gamified-agents";
import { api, errText } from "@/lib/api-client";

const TIMEFRAMES: Timeframe[] = ["5m", "15m", "30m", "1h", "24h"];

type PresetMap = Record<string, StrategyProfile>;

type Props = {
  open: boolean;
  onClose: () => void;
  /** Prefill for edit; null = create. */
  initial?: {
    id: string;
    displayName: string;
    config: StrategyProfile;
    activeVersionId?: string | null;
    isActive?: boolean;
  } | null;
  onSaved: (opts?: { watch?: boolean; id?: string }) => void;
};

export function AgentEditorSheet({ open, onClose, initial, onSaved }: Props) {
  const [presets, setPresets] = useState<{ crypto: PresetMap; equity: PresetMap }>({
    crypto: {},
    equity: {},
  });
  const [name, setName] = useState("");
  const [config, setConfig] = useState<StrategyProfile>(blankStrategyConfig());
  const [symbolInput, setSymbolInput] = useState("");
  const [activateAfter, setActivateAfter] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const isEdit = Boolean(initial?.id);

  useEffect(() => {
    if (!open) return;
    void api<{ presets: PresetMap; equityPresets: PresetMap }>("/api/v1/strategy-profiles/presets").then(
      (r) => {
        if (r.ok) setPresets({ crypto: r.body.presets ?? {}, equity: r.body.equityPresets ?? {} });
      },
    );
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (initial) {
      setName(initial.displayName);
      setConfig(initial.config);
      setActivateAfter(false);
    } else {
      setName("");
      setConfig(blankStrategyConfig());
      setActivateAfter(true);
    }
    setDirty(false);
    setMsg(null);
    setAdvanced(false);
  }, [open, initial]);

  const startFromChips = useMemo(() => {
    const chips: { key: string; label: string; config: StrategyProfile }[] = [];
    for (const [k, p] of Object.entries(presets.equity)) {
      chips.push({ key: `eq-${k}`, label: p.name, config: p });
    }
    for (const [k, p] of Object.entries(presets.crypto)) {
      chips.push({ key: `cr-${k}`, label: `Crypto · ${p.name}`, config: p });
    }
    return chips;
  }, [presets]);

  function applyPreset(p: StrategyProfile) {
    setConfig({ ...p });
    setName(p.name);
    setDirty(true);
  }

  function toggleTf(tf: Timeframe) {
    setConfig((c) => {
      const has = c.timeframes.includes(tf);
      const timeframes = has ? c.timeframes.filter((t) => t !== tf) : [...c.timeframes, tf];
      return { ...c, timeframes: timeframes.length ? timeframes : c.timeframes };
    });
    setDirty(true);
  }

  function addSymbol() {
    const s = symbolInput.trim().toUpperCase();
    if (!s) return;
    setConfig((c) => (c.symbols.includes(s) ? c : { ...c, symbols: [...c.symbols, s] }));
    setSymbolInput("");
    setDirty(true);
  }

  function removeSymbol(s: string) {
    setConfig((c) => ({ ...c, symbols: c.symbols.filter((x) => x !== s) }));
    setDirty(true);
  }

  async function save(opts?: { watch?: boolean }) {
    if (!name.trim()) {
      setMsg("Name is required");
      return;
    }
    if (isEdit && initial?.isActive) {
      const ok = window.confirm(
        "Edits apply on the next tick. Open positions are unchanged. Continue?",
      );
      if (!ok) return;
    }
    setBusy(true);
    setMsg(null);
    const bodyConfig = { ...config, name: name.trim() };

    try {
      let agentId = initial?.id;
      const editing = isEdit ? initial : null;

      if (editing && agentId) {
        // Display name (no version bump).
        if (name.trim() !== editing.displayName) {
          const patch = await api(`/api/v1/agents/${agentId}`, {
            method: "PATCH",
            json: { displayName: name.trim() },
          });
          if (!patch.ok) {
            setMsg(errText(patch.body.error));
            setBusy(false);
            return;
          }
        }
        // Config change → publish new immutable version (architecture).
        const configChanged = JSON.stringify(bodyConfig) !== JSON.stringify(editing.config);
        if (configChanged) {
          const pub = await api<{ version: { id: string } }>(`/api/v1/agents/${agentId}/versions`, {
            method: "POST",
            json: {
              config: bodyConfig,
              changeSummary: "Edited from Agents UI",
              activate: activateAfter,
            },
          });
          if (!pub.ok) {
            setMsg(errText(pub.body.error));
            setBusy(false);
            return;
          }
        } else if (activateAfter && editing.activeVersionId) {
          const a = await api(
            `/api/v1/agents/${agentId}/versions/${editing.activeVersionId}/activate`,
            { method: "POST", json: {} },
          );
          if (!a.ok) {
            setMsg(errText(a.body.error));
            setBusy(false);
            return;
          }
        }
      } else {
        const r = await api<{ id: string }>("/api/v1/agents", {
          method: "POST",
          json: {
            displayName: name.trim(),
            origin: "custom",
            config: bodyConfig,
            activate: activateAfter,
          },
        });
        if (!r.ok) {
          setMsg(errText(r.body.error));
          setBusy(false);
          return;
        }
        agentId = r.body.id;
      }

      setDirty(false);
      onSaved({ watch: opts?.watch, id: agentId });
      onClose();
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="ag-sheet-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="ag-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? "Edit agent" : "New agent"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
          <h2 style={{ margin: 0, fontSize: "1.15rem" }}>{isEdit ? "Edit agent" : "New agent"}</h2>
          <button className="btn btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        {!isEdit ? (
          <div style={{ marginBottom: "1rem" }}>
            <div
              className="muted"
              style={{ fontSize: "0.72rem", letterSpacing: "0.06em", textTransform: "uppercase" }}
            >
              Start from
            </div>
            <div className="row" style={{ marginTop: "0.4rem", gap: "0.4rem" }}>
              {startFromChips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: "0.3rem 0.55rem", fontSize: "0.8rem" }}
                  onClick={() => applyPreset(c.config)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <label className="label" style={{ marginBottom: "0.75rem" }}>
          Name
          <input
            className="input"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
            required
          />
        </label>

        <div style={{ marginBottom: "0.75rem" }}>
          <div className="muted" style={{ fontSize: "0.85rem", marginBottom: "0.35rem" }}>
            Universe
          </div>
          <div className="row" style={{ gap: "0.35rem", marginBottom: "0.4rem" }}>
            {config.symbols.map((s) => (
              <button
                key={s}
                type="button"
                className="ag-symbol-chip"
                onClick={() => removeSymbol(s)}
                title="Remove"
              >
                {s} ×
              </button>
            ))}
          </div>
          <div className="row">
            <input
              className="input"
              placeholder="Add symbol"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addSymbol())}
            />
            <button className="btn btn-ghost" type="button" onClick={addSymbol}>
              Add
            </button>
          </div>
        </div>

        <div style={{ marginBottom: "0.75rem" }}>
          <div className="muted" style={{ fontSize: "0.85rem", marginBottom: "0.35rem" }}>
            Cadence
          </div>
          <div className="row" style={{ gap: "0.35rem" }}>
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                className={`btn btn-ghost${config.timeframes.includes(tf) ? " ag-tf-on" : ""}`}
                style={{ padding: "0.3rem 0.55rem", fontSize: "0.8rem" }}
                onClick={() => toggleTf(tf)}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>

        <div className="ag-dials">
          <label className="label">
            Max notional (USD)
            <input
              className="input"
              type="number"
              min={1}
              value={config.maxNotionalUsd}
              onChange={(e) => {
                setConfig((c) => ({ ...c, maxNotionalUsd: Number(e.target.value) || c.maxNotionalUsd }));
                setDirty(true);
              }}
            />
          </label>
          <label className="label">
            Max daily orders
            <input
              className="input"
              type="number"
              min={1}
              value={config.maxDailyOrders}
              onChange={(e) => {
                setConfig((c) => ({
                  ...c,
                  maxDailyOrders: Number(e.target.value) || c.maxDailyOrders,
                }));
                setDirty(true);
              }}
            />
          </label>
          <label className="label">
            Max drawdown %
            <input
              className="input"
              type="number"
              min={0}
              max={100}
              value={config.maxDrawdownPct}
              onChange={(e) => {
                setConfig((c) => ({ ...c, maxDrawdownPct: Number(e.target.value) || 0 }));
                setDirty(true);
              }}
            />
          </label>
          <label className="label">
            Entry multiplier
            <input
              className="input"
              type="number"
              step={0.1}
              min={0.1}
              value={config.stdDevEntryMultiplier}
              onChange={(e) => {
                setConfig((c) => ({
                  ...c,
                  stdDevEntryMultiplier: Number(e.target.value) || c.stdDevEntryMultiplier,
                }));
                setDirty(true);
              }}
            />
          </label>
          <label className="label">
            Sentiment weight
            <input
              className="input"
              type="number"
              step={0.05}
              min={0}
              max={1}
              value={config.sentimentWeight}
              onChange={(e) => {
                setConfig((c) => ({ ...c, sentimentWeight: Number(e.target.value) || 0 }));
                setDirty(true);
              }}
            />
          </label>
        </div>

        <details
          style={{ margin: "0.75rem 0" }}
          open={advanced}
          onToggle={(e) => setAdvanced((e.target as HTMLDetailsElement).open)}
        >
          <summary className="muted" style={{ cursor: "pointer", fontSize: "0.85rem" }}>
            Advanced
          </summary>
          <div className="ag-dials" style={{ marginTop: "0.5rem" }}>
            <label className="label">
              MC paths
              <input
                className="input"
                type="number"
                min={100}
                value={config.monteCarloPaths}
                onChange={(e) => {
                  setConfig((c) => ({
                    ...c,
                    monteCarloPaths: Number(e.target.value) || c.monteCarloPaths,
                  }));
                  setDirty(true);
                }}
              />
            </label>
            <label className="label">
              Slippage bps
              <input
                className="input"
                type="number"
                min={0}
                value={config.slippageBps}
                onChange={(e) => {
                  setConfig((c) => ({ ...c, slippageBps: Number(e.target.value) || 0 }));
                  setDirty(true);
                }}
              />
            </label>
            <label className="label">
              Fee bps
              <input
                className="input"
                type="number"
                min={0}
                value={config.feeBps}
                onChange={(e) => {
                  setConfig((c) => ({ ...c, feeBps: Number(e.target.value) || 0 }));
                  setDirty(true);
                }}
              />
            </label>
            <label className="label">
              RNG seed
              <input
                className="input"
                type="number"
                value={config.rngSeed ?? ""}
                placeholder="optional"
                onChange={(e) => {
                  const v = e.target.value;
                  setConfig((c) => ({
                    ...c,
                    rngSeed: v === "" ? undefined : Number(v),
                  }));
                  setDirty(true);
                }}
              />
            </label>
          </div>
        </details>

        <label className="row" style={{ gap: "0.5rem", marginBottom: "1rem", fontSize: "0.9rem" }}>
          <input
            type="checkbox"
            checked={activateAfter}
            onChange={(e) => setActivateAfter(e.target.checked)}
          />
          Make active after save
        </label>

        {msg ? (
          <p className="bad" style={{ marginTop: 0 }}>
            {msg}
          </p>
        ) : null}

        <div className="row" style={{ gap: "0.5rem" }}>
          <button
            className="btn"
            type="button"
            disabled={busy || (isEdit && !dirty && !activateAfter)}
            onClick={() => void save()}
          >
            Save agent
          </button>
          <button
            className="btn btn-ghost"
            type="button"
            disabled={busy}
            onClick={() => void save({ watch: true })}
          >
            Save &amp; watch
          </button>
          {isEdit && dirty ? (
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                if (initial) {
                  setName(initial.displayName);
                  setConfig(initial.config);
                  setDirty(false);
                }
              }}
            >
              Discard
            </button>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

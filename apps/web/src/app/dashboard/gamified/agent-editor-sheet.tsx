"use client";

import { useEffect, useMemo, useState } from "react";
import { strategyProfileSchema, type StrategyProfile, type Timeframe } from "@alphabot/core-domain";
import {
  blankStrategyConfig,
  suggestAgentName,
  universeBudgetHint,
} from "@/lib/gamified-agents";
import { api, errText } from "@/lib/api-client";

const TIMEFRAMES: Timeframe[] = ["5m", "15m", "30m", "1h", "24h"];

type PresetMap = Record<string, StrategyProfile>;

export type AgentEditorCreateSeed = {
  config: StrategyProfile;
  displayName: string;
  origin: "preset" | "clone" | "custom";
  presetKey?: string;
};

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
  /** Optional create-path seed (empty-state preset / blank). */
  createSeed?: AgentEditorCreateSeed | null;
  /** Active agent for “Clone active” start-from chip. */
  activeAgent?: {
    id: string;
    displayName: string;
    config: StrategyProfile;
  } | null;
  /** Workspace trading budget for universe warning. */
  tradingBudgetUsd?: number | null;
  onSaved: (opts?: { watch?: boolean; id?: string }) => void;
};

export function AgentEditorSheet({
  open,
  onClose,
  initial,
  createSeed = null,
  activeAgent = null,
  tradingBudgetUsd = null,
  onSaved,
}: Props) {
  const [presets, setPresets] = useState<{ crypto: PresetMap; equity: PresetMap }>({
    crypto: {},
    equity: {},
  });
  const [name, setName] = useState("");
  const [config, setConfig] = useState<StrategyProfile>(blankStrategyConfig());
  const [symbolInput, setSymbolInput] = useState("");
  const [activateAfter, setActivateAfter] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [jsonErr, setJsonErr] = useState<string | null>(null);
  const [origin, setOrigin] = useState<"preset" | "clone" | "custom">("custom");
  const [selectedPresetKey, setSelectedPresetKey] = useState<string | null>(null);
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
      setOrigin("custom");
      setSelectedPresetKey(null);
      setJsonText(JSON.stringify(initial.config, null, 2));
    } else if (createSeed) {
      setName(createSeed.displayName);
      setConfig(createSeed.config);
      setActivateAfter(true);
      setOrigin(createSeed.origin);
      setSelectedPresetKey(createSeed.presetKey ?? null);
      setJsonText(JSON.stringify(createSeed.config, null, 2));
    } else {
      setName("");
      setConfig(blankStrategyConfig());
      setActivateAfter(true);
      setOrigin("custom");
      setSelectedPresetKey(null);
      setJsonText(JSON.stringify(blankStrategyConfig(), null, 2));
    }
    setSymbolInput("");
    setDirty(false);
    setMsg(null);
    setJsonErr(null);
    setAdvanced(false);
    setShowJson(false);
  }, [open, initial, createSeed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const startFromChips = useMemo(() => {
    const chips: { key: string; label: string; config: StrategyProfile; origin: "preset" }[] = [];
    for (const [k, p] of Object.entries(presets.equity)) {
      chips.push({ key: `eq-${k}`, label: p.name, config: p, origin: "preset" });
    }
    for (const [k, p] of Object.entries(presets.crypto)) {
      chips.push({
        key: `cr-${k}`,
        label: `Crypto · ${p.name}`,
        config: p,
        origin: "preset",
      });
    }
    return chips;
  }, [presets]);

  const budgetHint = useMemo(
    () =>
      universeBudgetHint({
        symbolCount: config.symbols.length,
        maxNotionalUsd: config.maxNotionalUsd,
        tradingBudgetUsd,
      }),
    [config.symbols.length, config.maxNotionalUsd, tradingBudgetUsd],
  );

  function applyPreset(p: StrategyProfile, key: string, label: string, nextOrigin: "preset" | "clone") {
    const next = { ...p };
    const suggested = suggestAgentName(label, next.symbols);
    setConfig(next);
    setName(suggested);
    setOrigin(nextOrigin);
    setSelectedPresetKey(key);
    setJsonText(JSON.stringify(next, null, 2));
    setJsonErr(null);
    setDirty(true);
  }

  function cloneActive() {
    if (!activeAgent) return;
    const next = { ...activeAgent.config };
    const label = `${activeAgent.displayName} (copy)`;
    setConfig(next);
    setName(label);
    setOrigin("clone");
    setSelectedPresetKey("clone-active");
    setJsonText(JSON.stringify(next, null, 2));
    setJsonErr(null);
    setDirty(true);
  }

  function toggleTf(tf: Timeframe) {
    setConfig((c) => {
      const has = c.timeframes.includes(tf);
      const timeframes = has ? c.timeframes.filter((t) => t !== tf) : [...c.timeframes, tf];
      const next = { ...c, timeframes: timeframes.length ? timeframes : c.timeframes };
      setJsonText(JSON.stringify(next, null, 2));
      return next;
    });
    setDirty(true);
  }

  function addSymbol() {
    const s = symbolInput.trim().toUpperCase();
    if (!s) return;
    setConfig((c) => {
      const next = c.symbols.includes(s) ? c : { ...c, symbols: [...c.symbols, s] };
      setJsonText(JSON.stringify(next, null, 2));
      return next;
    });
    setSymbolInput("");
    setDirty(true);
  }

  function removeSymbol(s: string) {
    setConfig((c) => {
      const next = { ...c, symbols: c.symbols.filter((x) => x !== s) };
      setJsonText(JSON.stringify(next, null, 2));
      return next;
    });
    setDirty(true);
  }

  function patchConfig(patch: Partial<StrategyProfile>) {
    setConfig((c) => {
      const next = { ...c, ...patch };
      setJsonText(JSON.stringify(next, null, 2));
      return next;
    });
    setDirty(true);
  }

  function applyJson() {
    try {
      const raw = JSON.parse(jsonText) as unknown;
      const parsed = strategyProfileSchema.safeParse(raw);
      if (!parsed.success) {
        setJsonErr(parsed.error.issues[0]?.message ?? "Invalid strategy config");
        return;
      }
      setConfig(parsed.data);
      if (!name.trim()) setName(parsed.data.name);
      setJsonErr(null);
      setDirty(true);
      setMsg(null);
    } catch {
      setJsonErr("JSON must be valid");
    }
  }

  async function save(opts?: { watch?: boolean }) {
    if (!name.trim()) {
      setMsg("Name is required");
      return;
    }
    if (config.symbols.length === 0) {
      setMsg("Add at least one symbol");
      return;
    }
    if (config.timeframes.length === 0) {
      setMsg("Pick at least one timeframe");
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
        const configChanged = JSON.stringify(bodyConfig) !== JSON.stringify(editing.config);
        if (configChanged) {
          const pub = await api<{ version: { id: string } }>(`/api/v1/agents/${agentId}/versions`, {
            method: "POST",
            json: {
              config: bodyConfig,
              changeSummary: "Edited from Floor",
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
            origin,
            config: bodyConfig,
            activate: activateAfter,
            changeSummary:
              origin === "preset"
                ? "Created from preset"
                : origin === "clone"
                  ? "Created from clone"
                  : "Created from Floor",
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
        aria-label={isEdit ? "Modify quant" : "Hire quant"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
          <h2 style={{ margin: 0, fontSize: "1.15rem" }}>{isEdit ? "Modify quant" : "Hire quant"}</h2>
          <button className="btn btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        {!isEdit ? (
          <div className="ag-start-from">
            <div className="ag-section-label">Start from</div>
            <div className="ag-preset-row">
              {startFromChips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className={`btn btn-ghost ag-preset-chip${
                    selectedPresetKey === c.key ? " ag-tf-on" : ""
                  }`}
                  onClick={() => applyPreset(c.config, c.key, c.label, "preset")}
                >
                  {c.label}
                </button>
              ))}
              <button
                type="button"
                className={`btn btn-ghost ag-preset-chip${
                  selectedPresetKey === "clone-active" ? " ag-tf-on" : ""
                }`}
                disabled={!activeAgent}
                title={activeAgent ? `Clone ${activeAgent.displayName}` : "No active agent yet"}
                onClick={() => cloneActive()}
              >
                Clone active
              </button>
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
            placeholder="e.g. Equities · Balanced · SPLG"
            required
          />
        </label>

        <div style={{ marginBottom: "0.75rem" }}>
          <div className="ag-section-label">Universe</div>
          <div className="row" style={{ gap: "0.35rem", marginBottom: "0.4rem", flexWrap: "wrap" }}>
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
          {budgetHint ? <p className="ag-budget-hint">{budgetHint}</p> : null}
        </div>

        <div style={{ marginBottom: "0.75rem" }}>
          <div className="ag-section-label">Cadence</div>
          <div className="row" style={{ gap: "0.35rem", flexWrap: "wrap" }}>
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

        <div className="ag-section-label">Risk dials</div>
        <div className="ag-dials">
          <label className="label">
            Max notional (USD)
            <input
              className="input"
              type="number"
              min={1}
              value={config.maxNotionalUsd}
              onChange={(e) =>
                patchConfig({ maxNotionalUsd: Number(e.target.value) || config.maxNotionalUsd })
              }
            />
          </label>
          <label className="label">
            Max daily orders
            <input
              className="input"
              type="number"
              min={1}
              value={config.maxDailyOrders}
              onChange={(e) =>
                patchConfig({ maxDailyOrders: Number(e.target.value) || config.maxDailyOrders })
              }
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
              onChange={(e) => patchConfig({ maxDrawdownPct: Number(e.target.value) || 0 })}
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
              onChange={(e) =>
                patchConfig({
                  stdDevEntryMultiplier: Number(e.target.value) || config.stdDevEntryMultiplier,
                })
              }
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
              onChange={(e) => patchConfig({ sentimentWeight: Number(e.target.value) || 0 })}
            />
          </label>
        </div>

        <details
          className="ag-advanced"
          open={advanced}
          onToggle={(e) => setAdvanced((e.target as HTMLDetailsElement).open)}
        >
          <summary>Advanced</summary>
          <div className="ag-dials" style={{ marginTop: "0.5rem" }}>
            <label className="label">
              MC paths
              <input
                className="input"
                type="number"
                min={100}
                value={config.monteCarloPaths}
                onChange={(e) =>
                  patchConfig({ monteCarloPaths: Number(e.target.value) || config.monteCarloPaths })
                }
              />
            </label>
            <label className="label">
              Slippage bps
              <input
                className="input"
                type="number"
                min={0}
                value={config.slippageBps}
                onChange={(e) => patchConfig({ slippageBps: Number(e.target.value) || 0 })}
              />
            </label>
            <label className="label">
              Fee bps
              <input
                className="input"
                type="number"
                min={0}
                value={config.feeBps}
                onChange={(e) => patchConfig({ feeBps: Number(e.target.value) || 0 })}
              />
            </label>
            <label className="label">
              Window 1h
              <input
                className="input"
                type="number"
                min={5}
                max={100}
                value={config.window1h}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  patchConfig({ window1h: Number.isFinite(n) ? n : config.window1h });
                }}
              />
            </label>
            <label className="label">
              Window 24h
              <input
                className="input"
                type="number"
                min={5}
                max={100}
                value={config.window24h}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  patchConfig({ window24h: Number.isFinite(n) ? n : config.window24h });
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
                  patchConfig({ rngSeed: v === "" ? undefined : Number(v) });
                }}
              />
            </label>
          </div>

          <details
            className="ag-json-block"
            open={showJson}
            onToggle={(e) => setShowJson((e.target as HTMLDetailsElement).open)}
          >
            <summary>Edit config JSON</summary>
            <p className="muted" style={{ fontSize: "0.78rem", margin: "0.35rem 0 0.5rem" }}>
              Power-user escape hatch. Default path stays dial-based — validate before applying.
            </p>
            <textarea
              className="input ag-json-area"
              value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value);
                setJsonErr(null);
              }}
              spellCheck={false}
              rows={12}
              aria-label="Strategy config JSON"
            />
            {jsonErr ? <p className="bad ag-json-err">{jsonErr}</p> : null}
            <button className="btn btn-ghost" type="button" onClick={applyJson}>
              Apply JSON
            </button>
          </details>
        </details>

        <label className="row ag-activate-row">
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

        <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
          <button
            className="btn"
            type="button"
            disabled={busy || (isEdit && !dirty && !activateAfter)}
            onClick={() => void save()}
          >
            {isEdit ? "Modify quant" : "Hire quant"}
          </button>
          <button
            className="btn btn-ghost"
            type="button"
            disabled={busy}
            onClick={() => void save({ watch: true })}
          >
            {isEdit ? "Modify & open desk" : "Hire & open desk"}
          </button>
          {isEdit && dirty ? (
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                if (initial) {
                  setName(initial.displayName);
                  setConfig(initial.config);
                  setJsonText(JSON.stringify(initial.config, null, 2));
                  setDirty(false);
                  setJsonErr(null);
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

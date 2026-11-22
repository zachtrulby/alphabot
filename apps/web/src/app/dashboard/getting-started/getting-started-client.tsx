"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { WebullApiKeyForm } from "@/components/onboarding/webull-api-key-form";
import { api, errText } from "@/lib/api-client";
import {
  GETTING_STARTED_FLAG,
  GETTING_STARTED_STEPS,
  WEBULL_LINKS,
  type GettingStartedStepId,
} from "@/lib/onboarding";
import { TradingSafetyBar } from "../components/trading-safety-bar";

type WorkspaceSnap = {
  botMode: string;
  killSwitch?: boolean;
  gettingStartedCompleted?: boolean;
};

function stageClass(index: number, current: number): string {
  if (index < current) return "mm-pipeline-step is-done";
  if (index === current) return "mm-pipeline-step is-current mm-stage-active";
  return "mm-pipeline-step";
}

export function GettingStartedClient() {
  const router = useRouter();
  const [stepIndex, setStepIndex] = useState(0);
  const [ws, setWs] = useState<WorkspaceSnap | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [feedBusy, setFeedBusy] = useState(false);
  const [botBusy, setBotBusy] = useState(false);

  const step = GETTING_STARTED_STEPS[stepIndex]!;
  const say = useCallback((text: string, bad = false) => setMsg({ text, bad }), []);

  const refresh = useCallback(async () => {
    const r = await api<WorkspaceSnap>("/api/v1/workspace");
    if (r.ok) setWs(r.body);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const pipelineTypes = useMemo(() => {
    const done = new Set<string>();
    for (let i = 0; i < stepIndex; i++) done.add(GETTING_STARTED_STEPS[i]!.id);
    return done;
  }, [stepIndex]);

  async function complete(redirectTo = "/dashboard/campus") {
    await api("/api/v1/feature-flags", {
      method: "PUT",
      json: { key: GETTING_STARTED_FLAG, enabled: true },
    });
    router.push(redirectTo);
    router.refresh();
  }

  async function connectMockFeed() {
    setFeedBusy(true);
    const r = await api("/api/v1/market-data/connections", {
      method: "POST",
      json: { vendor: "mock" },
    });
    setFeedBusy(false);
    say(r.ok ? "Mock feed connected — ready for paper ticks." : errText(r.body.error), !r.ok);
  }

  /** Paper only — never flips liveTradingEnabled or live bot modes. */
  async function startPaperBot() {
    setBotBusy(true);
    if (ws?.killSwitch) {
      setBotBusy(false);
      say("Turn off the kill switch first (status bar above).", true);
      return;
    }
    const mode = await api("/api/v1/workspace", { method: "PATCH", json: { botMode: "paper" } });
    if (!mode.ok) {
      setBotBusy(false);
      say(errText(mode.body.error), true);
      return;
    }
    const bot = await api("/api/v1/bot", { method: "POST", json: { action: "start" } });
    setBotBusy(false);
    if (!bot.ok) {
      say(errText(bot.body.error), true);
      return;
    }
    say("Paper bot started. Next: Campus → Floor → Hire Basic → open the desk.");
    await refresh();
  }

  function go(delta: number) {
    setMsg(null);
    setStepIndex((i) => Math.max(0, Math.min(GETTING_STARTED_STEPS.length - 1, i + delta)));
  }

  function jump(id: GettingStartedStepId) {
    const idx = GETTING_STARTED_STEPS.findIndex((s) => s.id === id);
    if (idx >= 0) {
      setMsg(null);
      setStepIndex(idx);
    }
  }

  return (
    <main className="gs-shell">
      <div className="gs-hero">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <p className="gs-kicker">
              <span className="mm-live-dot" aria-hidden /> Getting Started
            </p>
            <h1 style={{ margin: "0.35rem 0 0.25rem" }}>Paper first — then the Floor</h1>
            <p className="muted" style={{ margin: 0, maxWidth: 560 }}>
              One golden path: stay on <strong>Paper</strong>, keep kill <strong>off</strong>, start the bot, open{" "}
              <strong>Campus → Floor</strong>, hire <strong>Basic strategy</strong>, then watch the desk. Live trading
              stays locked until you confirm intent later in Connect.
            </p>
          </div>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => void complete("/dashboard/campus")}
            title="Marks Getting Started complete"
          >
            I know what I’m doing
          </button>
        </div>

        <TradingSafetyBar className="gs-safety" />

        <div className="mm-pipeline" style={{ marginTop: "1.25rem" }} role="navigation" aria-label="Onboarding stages">
          {GETTING_STARTED_STEPS.map((s, i) => (
            <span key={s.id} style={{ display: "contents" }}>
              {i > 0 ? <span className="mm-pipeline-arrow">→</span> : null}
              <button
                type="button"
                className={stageClass(i, stepIndex)}
                onClick={() => jump(s.id)}
                style={{ cursor: "pointer" }}
              >
                {pipelineTypes.has(s.id) || i < stepIndex ? "✓ " : ""}
                {s.label}
              </button>
            </span>
          ))}
        </div>
      </div>

      {msg ? <p className={msg.bad ? "bad" : "ok"}>{msg.text}</p> : null}

      <div className="mm-layout gs-layout">
        <aside className="card gs-rail">
          <h2 style={{ marginTop: 0, fontSize: "0.95rem" }}>Pipeline</h2>
          <div className="mm-chain">
            {GETTING_STARTED_STEPS.map((s, i) => (
              <div key={s.id}>
                {i > 0 ? <div className="mm-chain-connector" /> : null}
                <button
                  type="button"
                  className={`mm-run-btn ${i === stepIndex ? "is-selected" : ""}`}
                  onClick={() => jump(s.id)}
                >
                  <div style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--muted)" }}>
                    Stage {i + 1}
                  </div>
                  <div style={{ fontWeight: 600 }}>{s.title}</div>
                </button>
              </div>
            ))}
          </div>
          <p className="muted" style={{ fontSize: "0.8rem", marginBottom: 0 }}>
            Mode: <strong>{ws?.botMode ?? "…"}</strong>
            {ws?.killSwitch ? " · kill ON" : " · kill off"}
            {ws?.gettingStartedCompleted ? " · walkthrough previously completed" : ""}
          </p>
          <ol className="muted" style={{ fontSize: "0.8rem", paddingLeft: "1.1rem", marginBottom: 0 }}>
            <li>Paper mode</li>
            <li>Kill off</li>
            <li>Start bot / Hire on Floor</li>
            <li>Campus map for rooms</li>
          </ol>
        </aside>

        <section className="card gs-panel mm-card-enter" key={step.id}>
          <h2 style={{ marginTop: 0 }}>{step.title}</h2>

          {step.id === "workspace" ? (
            <>
              <p>
                Registration created a workspace already in <strong>paper</strong> mode with a{" "}
                <span className="mm-amount">$100,000</span> simulated portfolio. Live beta stays{" "}
                <strong>off</strong> — this walkthrough never enables real-money trading.
              </p>
              <ul className="muted" style={{ paddingLeft: "1.1rem" }}>
                <li>
                  <strong>Kill switch</strong> — when ON, bots stop and new orders are blocked. Use the status bar to
                  turn it off before paper trading.
                </li>
                <li>
                  <strong>Alphabot paper</strong> — fills against quotes in a local portfolio (default after register).
                </li>
                <li>
                  <strong>Webull sandbox</strong> — optional broker paper API later; not required for your first tick.
                </li>
              </ul>
              <p className="muted" style={{ fontSize: "0.9rem" }}>
                You can stay on Alphabot paper forever. Live mode requires Connect readiness plus an explicit “Are you
                sure?” confirmation.
              </p>
            </>
          ) : null}

          {step.id === "paper_account" ? (
            <>
              <p>
                Optional: sign up for Webull’s <strong>sandbox (paper trading) API</strong> so Alphabot can place
                supervised test orders. Skip this stage if you want Alphabot paper only today.
              </p>
              <ol className="gs-steps">
                <li>
                  Create or sign in to a Webull account (cash account for live later; sandbox is separate).
                </li>
                <li>
                  Open the{" "}
                  <a href={WEBULL_LINKS.developerPortal} target="_blank" rel="noreferrer">
                    Webull developer portal
                  </a>
                  .
                </li>
                <li>
                  Go to <strong>Developer Tool → OpenAPI Management</strong> and apply for{" "}
                  <strong>sandbox / paper trading</strong> API access (
                  <a href={WEBULL_LINKS.apiApplication} target="_blank" rel="noreferrer">
                    application guide
                  </a>
                  ).
                </li>
                <li>
                  When approved, create an App and copy the <strong>App Key</strong> and{" "}
                  <strong>App Secret</strong>. Keep the secret — it is shown once.
                </li>
              </ol>
              <p className="muted" style={{ fontSize: "0.9rem" }}>
                Live keys stay locked until a sandbox test order passes and an operator enables live beta — then you
                still must confirm intent in Connect.
              </p>
            </>
          ) : null}

          {step.id === "api_keys" ? (
            <>
              <WebullApiKeyForm sandboxOnly say={say} onConnected={refresh} />
              <p className="muted" style={{ fontSize: "0.85rem", marginBottom: 0 }}>
                Waiting on keys? Use <strong>Mock broker</strong> above, or continue and return later from Connect
                Webull. This step never flips you to live mode.
              </p>
            </>
          ) : null}

          {step.id === "quotes" ? (
            <>
              <p>
                For an immediate paper path, connect the mock feed now; swap in a real vendor (Alpaca, Tiingo, Finnhub)
                when keys arrive.
              </p>
              <div className="row">
                <button className="btn" type="button" disabled={feedBusy} onClick={() => void connectMockFeed()}>
                  Connect mock feed
                </button>
                <Link className="btn btn-ghost" href="/dashboard/connect/webull">
                  Open Connect Webull for vendor keys →
                </Link>
              </div>
            </>
          ) : null}

          {step.id === "decision_chain" ? (
            <>
              <p>
                Finish on paper: turn <strong>kill off</strong> if needed, start the paper bot (or hire first), then
                enter <strong>Campus → Trading Floor</strong> and hire <strong>Basic strategy</strong>.
              </p>
              <div className="row">
                <button className="btn" type="button" disabled={botBusy} onClick={() => void startPaperBot()}>
                  Start paper bot
                </button>
                <Link className="btn btn-ghost" href="/dashboard/floor">
                  Floor · Hire Basic →
                </Link>
                <Link className="btn btn-ghost" href="/dashboard/campus">
                  Campus →
                </Link>
              </div>
              <ul className="muted" style={{ paddingLeft: "1.1rem" }}>
                <li>If start fails with kill switch — use <strong>Turn kill off to trade</strong> above.</li>
                <li>Empty floor → Hire Basic strategy → Start trading on the quant card.</li>
                <li>Live mode is never enabled from Getting Started.</li>
              </ul>
            </>
          ) : null}

          <div className="row" style={{ marginTop: "1.25rem", justifyContent: "space-between" }}>
            <button className="btn btn-ghost" type="button" disabled={stepIndex === 0} onClick={() => go(-1)}>
              Back
            </button>
            <div className="row">
              {stepIndex < GETTING_STARTED_STEPS.length - 1 ? (
                <>
                  <button className="btn btn-ghost" type="button" onClick={() => void complete()}>
                    I know what I’m doing
                  </button>
                  <button className="btn" type="button" onClick={() => go(1)}>
                    Continue
                  </button>
                </>
              ) : (
                <>
                  <button className="btn" type="button" onClick={() => void complete("/dashboard/floor")}>
                    Done · Hire on Floor
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => void complete("/dashboard/campus")}>
                    Done · Campus
                  </button>
                </>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

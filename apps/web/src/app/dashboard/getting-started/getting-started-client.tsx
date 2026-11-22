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

  async function startPaperBot() {
    setBotBusy(true);
    const mode = await api("/api/v1/workspace", { method: "PATCH", json: { botMode: "paper" } });
    if (!mode.ok) {
      setBotBusy(false);
      say(errText(mode.body.error), true);
      return;
    }
    const bot = await api("/api/v1/bot", { method: "POST", json: { action: "start" } });
    setBotBusy(false);
    say(bot.ok ? "Paper bot started. Open the mind map to follow fills." : errText(bot.body.error), !bot.ok);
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
            <h1 style={{ margin: "0.35rem 0 0.25rem" }}>Wire a paper path to real fills</h1>
            <p className="muted" style={{ margin: 0, maxWidth: 560 }}>
              Algorithmic workspace setup: paper portfolio today, Webull sandbox keys in the UI when
              you are ready, then follow every decision on the strategy mind map.
            </p>
          </div>
          <Link className="btn btn-ghost" href="/dashboard/campus">
            Skip to Campus
          </Link>
        </div>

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
            {ws?.gettingStartedCompleted ? " · walkthrough previously completed" : ""}
          </p>
        </aside>

        <section className="card gs-panel mm-card-enter" key={step.id}>
          <h2 style={{ marginTop: 0 }}>{step.title}</h2>

          {step.id === "workspace" ? (
            <>
              <p>
                Registration created a workspace already in <strong>paper</strong> mode with a{" "}
                <span className="mm-amount">$100,000</span> simulated portfolio and the Balanced crypto
                preset. No broker keys are required for that loop.
              </p>
              <ul className="muted" style={{ paddingLeft: "1.1rem" }}>
                <li>
                  <strong>Alphabot paper</strong> — fills against quotes in a local portfolio (default after register).
                </li>
                <li>
                  <strong>Webull sandbox</strong> — broker paper-trading API. You apply for keys, paste them here,
                  then validate with a place-and-cancel test order.
                </li>
              </ul>
              <p className="muted" style={{ fontSize: "0.9rem" }}>
                This walkthrough covers the full sandbox signup path and saving App Key / App Secret in the UI.
                You can stay on Alphabot paper forever if you prefer.
              </p>
            </>
          ) : null}

          {step.id === "paper_account" ? (
            <>
              <p>
                Sign up for Webull’s <strong>sandbox (paper trading) API</strong> so Alphabot can place supervised
                test orders against a cash paper account. Review usually takes about 1–2 business days.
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
                <li>
                  Optional 2FA: after connecting in Alphabot you approve the login once in the Webull app (
                  <a href={WEBULL_LINKS.authOverview} target="_blank" rel="noreferrer">
                    auth overview
                  </a>
                  ).
                </li>
              </ol>
              <p className="muted" style={{ fontSize: "0.9rem" }}>
                Sandbox host is <code>api.sandbox.webull.com</code>. Live keys stay locked until a sandbox test
                order passes and an operator enables live beta.
              </p>
            </>
          ) : null}

          {step.id === "api_keys" ? (
            <>
              <WebullApiKeyForm sandboxOnly say={say} onConnected={refresh} />
              <p className="muted" style={{ fontSize: "0.85rem", marginBottom: 0 }}>
                Waiting on keys? Use <strong>Mock broker</strong> above to exercise validate + test order without
                Webull, or continue and return later from Connect Webull.
              </p>
            </>
          ) : null}

          {step.id === "quotes" ? (
            <>
              <p>
                Limit prices come from a free real-time feed (Alpaca, Tiingo, Finnhub), not a paid Webull quote plan.
                For an immediate paper path, connect the mock feed now; swap in a real vendor when keys arrive.
              </p>
              <div className="row">
                <button className="btn" type="button" disabled={feedBusy} onClick={() => void connectMockFeed()}>
                  Connect mock feed
                </button>
                <Link className="btn btn-ghost" href="/dashboard/connect/webull">
                  Open Connect Webull for vendor keys →
                </Link>
              </div>
              <p className="muted" style={{ fontSize: "0.85rem" }}>
                The Connect Webull wizard also holds risk questionnaire, budget, and equity presets when you are
                ready for the full live checklist.
              </p>
            </>
          ) : null}

          {step.id === "decision_chain" ? (
            <>
              <p>
                Start the paper bot, then open <strong>Campus</strong> and enter the{" "}
                <strong>Trading Floor</strong>. Hire a <strong>Basic strategy</strong> quant if you need one, open
                its live desk for the tape, and use the decision chain when you want Market → Signal → Fill detail.
              </p>
              <div className="row">
                <button className="btn" type="button" disabled={botBusy} onClick={() => void startPaperBot()}>
                  Start paper bot
                </button>
                <Link className="btn btn-ghost" href="/dashboard/campus">
                  Campus →
                </Link>
                <Link className="btn btn-ghost" href="/dashboard/floor">
                  Trading Floor →
                </Link>
                <Link className="btn btn-ghost" href="/dashboard/connect/webull">
                  Connect Webull →
                </Link>
              </div>
              <ul className="muted" style={{ paddingLeft: "1.1rem" }}>
                <li>
                  Campus → Floor → <strong>Hire Basic strategy</strong> for the novice first quant.
                </li>
                <li>
                  Desk → trade tape; mind map → <strong>Run one tick now</strong> for an immediate decision chain.
                </li>
                <li>
                  When Webull sandbox keys are validated, stay on paper or move to shadow before any live mode.
                </li>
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
                    Finish later
                  </button>
                  <button className="btn" type="button" onClick={() => go(1)}>
                    Continue
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => void complete("/dashboard/mind-map")}
                  >
                    Done · decision chain
                  </button>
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

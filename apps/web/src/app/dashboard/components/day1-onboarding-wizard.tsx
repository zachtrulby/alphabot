"use client";

import { useMemo, useState } from "react";
import {
  CRO_RISK_POSTURES,
  FUNDAMENTALS_GROUP,
  deployFundamentalsGroup,
  signFirmCharter,
  type CroRiskPosture,
  type Day1OnboardingState,
} from "@/lib/day1-onboarding";
import { QuantAvatar } from "./quant-avatar";

type Step = 1 | 2;

export function Day1OnboardingWizard(props: {
  open: boolean;
  state: Day1OnboardingState;
  onChange: (next: Day1OnboardingState) => void;
  onDeployed: (next: Day1OnboardingState) => void;
}) {
  const initialStep: Step = props.state.charterSigned ? 2 : 1;
  const [step, setStep] = useState<Step>(initialStep);
  const [firmName, setFirmName] = useState(props.state.firmName || "Atlas Desk");
  const [posture, setPosture] = useState<CroRiskPosture>(props.state.croPosture);

  const canSign = firmName.trim().length >= 2;

  const members = useMemo(() => FUNDAMENTALS_GROUP, []);

  if (!props.open) return null;

  function signCharter() {
    const next = signFirmCharter(props.state, { firmName, croPosture: posture });
    props.onChange(next);
    setStep(2);
  }

  function deploy() {
    const next = deployFundamentalsGroup(props.state.charterSigned ? props.state : signFirmCharter(props.state, { firmName, croPosture: posture }));
    props.onChange(next);
    props.onDeployed(next);
  }

  return (
    <div className="day1-root" role="dialog" aria-modal="true" aria-labelledby="day1-title">
      <div className="day1-card">
        <p className="ag-kicker" style={{ margin: 0 }}>
          Day-1 · Managing Partner & CRO
        </p>
        <h1 id="day1-title" style={{ margin: "0.25rem 0 0.35rem", fontSize: "1.55rem" }}>
          {step === 1 ? "Sign Your Firm Charter" : "Meet Your Fundamentals Group"}
        </h1>
        <p className="muted" style={{ margin: "0 0 1rem", fontSize: "0.9rem", maxWidth: "36rem" }}>
          {step === 1
            ? "Name the firm, lock $100 starter cash, and pick a CRO risk posture in real dollars."
            : "Curated starter pod for $100 whole-share T+1 cash. Deploy to the paper Floor."}
        </p>

        <ol className="day1-steps" aria-label="Onboarding steps">
          <li className={step === 1 ? "is-active" : "is-done"}>1 · Charter</li>
          <li className={step === 2 ? "is-active" : ""}>2 · Fundamentals Group</li>
          <li>3 · Paper Floor</li>
        </ol>

        {step === 1 ? (
          <div className="day1-pane">
            <label className="day1-label" htmlFor="day1-firm">
              Firm name
            </label>
            <input
              id="day1-firm"
              className="day1-input"
              value={firmName}
              maxLength={64}
              onChange={(e) => setFirmName(e.target.value)}
              placeholder="Atlas Desk"
              autoFocus
            />

            <fieldset className="day1-fieldset">
              <legend>Starting budget</legend>
              <label className="day1-radio is-selected">
                <input type="radio" name="budget" checked readOnly />
                <span>
                  <strong>$100 Starter Cash</strong>
                  <span className="muted day1-sub">Whole shares · T+1 cash · No margin, no debt</span>
                </span>
              </label>
            </fieldset>

            <fieldset className="day1-fieldset">
              <legend>CRO Risk Posture</legend>
              {(Object.keys(CRO_RISK_POSTURES) as CroRiskPosture[]).map((key) => {
                const p = CRO_RISK_POSTURES[key];
                return (
                  <label key={key} className={`day1-radio${posture === key ? " is-selected" : ""}`}>
                    <input
                      type="radio"
                      name="posture"
                      checked={posture === key}
                      onChange={() => setPosture(key)}
                    />
                    <span>
                      <strong>{p.label}</strong>
                      <span className="muted day1-sub">{p.blurb}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>

            <button className="btn" type="button" disabled={!canSign} onClick={signCharter}>
              Sign Charter →
            </button>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="day1-pane">
            <ul className="day1-pod">
              {members.map((m) => (
                <li key={m.id} className="day1-pod-card">
                  <QuantAvatar id={m.id} name={m.displayName} size={48} status="candidate" />
                  <div>
                    <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{m.displayName}</h2>
                    <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
                      {m.mandate}
                    </p>
                    <p className="day1-pod-stats" style={{ margin: "0.35rem 0 0" }}>
                      <span>OOS Survival {(m.oosSurvivalRatio * 100).toFixed(0)}%</span>
                      <span>Max DD {m.maxDrawdownPct.toFixed(1)}%</span>
                      <span className="muted">
                        {m.archetype === "specialist" ? "Specialist" : "Sector Scout"} ·{" "}
                        {m.symbols.join(", ")}
                      </span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap", marginTop: "1rem" }}>
              <button className="btn" type="button" onClick={deploy}>
                Deploy Desk to Paper Floor
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => setStep(1)}>
                ← Edit charter
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

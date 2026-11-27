"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import { DocsLink } from "@/components/docs-link";
import { api } from "@/lib/api-client";
import { DashboardNav } from "../dashboard-nav";
import { BetaFeedbackPanel } from "../components/beta-feedback-panel";
import { TradingSafetyBar } from "../components/trading-safety-bar";
import { CampusMap, type CampusPeek } from "./components/campus-map";

export function CampusClient() {
  const [peek, setPeek] = useState<CampusPeek>({});
  const [botMode, setBotMode] = useState("paper");
  const [disabled, setDisabled] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [guide, setGuide] = useState(false);

  const refresh = useCallback(async () => {
    const [res, ws] = await Promise.all([
      api<CampusPeek & { botMode?: string; error?: unknown }>("/api/v1/campus"),
      api<{ gettingStartedCompleted?: boolean }>("/api/v1/workspace"),
    ]);
    if (ws.ok) setGuide(ws.body.gettingStartedCompleted !== true);
    if (res.status === 404) {
      setDisabled(true);
      setMsg("Gamified agents are off for this workspace.");
      return;
    }
    setDisabled(false);
    if (!res.ok) {
      setMsg(typeof res.body.error === "string" ? res.body.error : "Campus peeks unavailable");
      return;
    }
    setPeek(res.body);
    if (res.body.botMode) setBotMode(res.body.botMode);
    setMsg(null);
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 12_000);
    return () => clearInterval(t);
  }, [refresh]);

  const modeLive = botMode.startsWith("live");

  if (disabled) {
    return (
      <main className="campus-shell">
        <h1 className="campus-display">Ticker House</h1>
        <p className="muted">{msg}</p>
        <DashboardNav />
      </main>
    );
  }

  return (
    <main className="campus-shell">
      <header className="campus-header">
        <div>
          <p className="campus-kicker">Alphabot · firm HQ</p>
          <h1 className="campus-display">Ticker House</h1>
          <p className="campus-lede muted">
            Click a brass plaque to enter a wing. Live trading stays on the Floor; the Office briefs
            the Board; you clear HR as President.
            {" · "}
            <span className={modeLive ? "warn" : undefined}>{modeLive ? "Live" : "Paper"} lane</span>
            {" · "}
            <DocsLink>Docs</DocsLink>
          </p>
          <p className="campus-beta-note" role="note">
            <span className="campus-beta-pill">Beta prototype</span>
            Ticker House is early — rooms work; polish is still landing.{" "}
            <button
              type="button"
              className="campus-text-btn"
              onClick={() => setFeedbackOpen(true)}
            >
              Leave feedback
            </button>
            {" · "}
            <Link href="/dashboard/feedback">President inbox</Link>
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem", alignItems: "flex-start", flexWrap: "wrap" }}>
          <DashboardNav includeHome={false} />
          <button className="btn btn-ghost" type="button" onClick={() => signOut({ callbackUrl: "/" })}>
            Sign out
          </button>
        </div>
      </header>

      <TradingSafetyBar className="campus-safety" />

      {guide ? (
        <p className="campus-guide" role="note">
          New here? Follow <Link href="/dashboard/getting-started">Getting Started</Link> — Paper → optional Alpaca →
          kill off → Floor → Hire Basic. Or use the status bar above. Guides:{" "}
          <DocsLink>Docs</DocsLink> (accounts, Floor, trade kinds).
        </p>
      ) : null}

      {msg ? <p className="muted">{msg}</p> : null}

      <CampusMap peek={peek} />

      {feedbackOpen ? (
        <BetaFeedbackPanel open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      ) : null}

      <p className="campus-footer muted">
        <Link href="/dashboard/campus">Campus</Link>
        <span aria-hidden>·</span>
        <Link href="/dashboard/arena">Arena</Link>
        <span aria-hidden>·</span>
        <Link href="/dashboard/connect/webull">Connect</Link>
        <span aria-hidden>·</span>
        <DocsLink>Docs</DocsLink>
        <span aria-hidden>·</span>
        <button className="campus-text-btn" type="button" onClick={() => setFeedbackOpen(true)}>
          Beta feedback
        </button>
        <span aria-hidden>·</span>
        <Link href="/dashboard/feedback">Feedback inbox</Link>
        <span aria-hidden>·</span>
        <button className="campus-text-btn" type="button" onClick={() => void refresh()}>
          Refresh plaques
        </button>
      </p>
    </main>
  );
}

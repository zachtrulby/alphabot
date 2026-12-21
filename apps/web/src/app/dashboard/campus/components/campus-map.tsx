"use client";

import { ZonePlaque } from "./zone-plaque";

export type CampusPeek = {
  runningCount?: number;
  maxConcurrent?: number;
  pendingHrCount?: number;
  quantCount?: number;
  legacyCount?: number;
  sentReportCount?: number;
};

/**
 * Alphabot Ticker House floor plan — unique motion (ticker / plaque / lamp / CRT / gavel).
 * Not Roblox block-bounce or character walk pastiche.
 */
export function CampusMap(props: { peek: CampusPeek }) {
  const max = props.peek.maxConcurrent ?? 20;
  const running = props.peek.runningCount ?? 0;
  const hr = props.peek.pendingHrCount ?? 0;
  const legacies = props.peek.legacyCount ?? 0;
  const reports = props.peek.sentReportCount ?? 0;
  const quants = props.peek.quantCount ?? 0;

  return (
    <section className="campus-map" aria-label="Alphabot Ticker House campus map">
      <div className="campus-ticker" aria-hidden>
        <div className="campus-ticker-track">
          <span>ALPH · TICKER HOUSE</span>
          <span>PAPER · SHADOW · LIVE</span>
          <span>≤{max} CONCURRENT QUANTS</span>
          <span>PRESIDENT CLEARS HR</span>
          <span>BOARD OWNS TRADING</span>
          <span>ALPH · TICKER HOUSE</span>
          <span>PAPER · SHADOW · LIVE</span>
          <span>≤{max} CONCURRENT QUANTS</span>
          <span>PRESIDENT CLEARS HR</span>
          <span>BOARD OWNS TRADING</span>
        </div>
      </div>

      <div className="campus-zones">
        <ZonePlaque
          href="/dashboard/committee"
          title="Boardroom"
          subtitle="Steering Committee · President clears HR"
          peek={hr > 0 ? `${hr} HR pending` : "HR clear"}
          zoneClass="campus-zone--board"
        >
          <span className="campus-gavel" />
        </ZonePlaque>

        <ZonePlaque
          href="/dashboard/floor/office"
          title="Manager’s Office"
          subtitle="Candidates · reports to the board"
          peek={
            reports > 0 ? `${reports} report${reports === 1 ? "" : "s"} sent` : "Compose · hire"
          }
          zoneClass="campus-zone--office"
        >
          <span className="campus-crt" />
        </ZonePlaque>

        <ZonePlaque
          href="/dashboard/floor"
          title="Trading Floor"
          subtitle="Live quants · Hire · Modify · Fire"
          peek={`${running}/${max} running · ${quants} on floor`}
          zoneClass="campus-zone--floor"
        >
          <span className="campus-desks" aria-hidden>
            <i />
            <i />
            <i />
            <i />
          </span>
        </ZonePlaque>

        <ZonePlaque
          href="/dashboard/hq"
          title="HQ Live / Sim Lab"
          subtitle="Event bus · decision traces · replay"
          peek="Watch handoffs · paper demo"
          zoneClass="campus-zone--hq"
        >
          <span className="campus-pulse-dot" aria-hidden />
        </ZonePlaque>

        <ZonePlaque
          href="/dashboard/legacies"
          title="Wall of Legacies"
          subtitle="Retired quants · recoverable"
          peek={legacies === 0 ? "No retirees yet" : `${legacies} retired`}
          zoneClass="campus-zone--legacies"
        >
          <span className="campus-urns" aria-hidden>
            <i />
            <i />
          </span>
        </ZonePlaque>

        <ZonePlaque
          href="/dashboard/marketplace"
          title="Quants Marketplace"
          subtitle="Listings · Tonics · Forbidden Scrolls"
          peek={
            quants > 0
              ? `${quants} on floor · paper preview`
              : "Paper listings · buffs · scrolls"
          }
          zoneClass="campus-zone--marketplace"
        >
          <span className="campus-mkt-glyph" aria-hidden />
        </ZonePlaque>
      </div>
    </section>
  );
}

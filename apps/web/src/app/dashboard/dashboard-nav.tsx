"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { subscribeLiveReadinessOpen } from "@/lib/live-readiness-ui";
import {
  liveReadinessPillLabel,
  type LiveReadinessLite,
} from "@/lib/path-to-first-live-trade";
import { LiveReadinessDrawer } from "./components/live-readiness-drawer";

/** V3 Managing Partner rooms — Floor · Office · Boardroom · Marketplace. */
export const DASHBOARD_PRIMARY_NAV = [
  { href: "/dashboard/floor", label: "Floor", match: "/dashboard/floor" },
  {
    href: "/dashboard/floor/office",
    label: "Manager's Office",
    match: "/dashboard/floor/office",
  },
  { href: "/dashboard/committee", label: "Boardroom", match: "/dashboard/committee" },
  {
    href: "/dashboard/marketplace",
    label: "Marketplace",
    match: "/dashboard/marketplace",
  },
] as const;

type WorkspaceSnap = {
  botMode: string;
  killSwitch?: boolean;
  liveReadiness?: LiveReadinessLite;
};

type CommitteeSnap = {
  pendingHrCount?: number;
  openTradingCount?: number;
};

export function DashboardNav(_props: {
  includeHome?: boolean;
  /** @deprecated V3 nav is already four rooms; kept for call-site compat. */
  hideFloorBoardroom?: boolean;
}) {
  void _props;
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [ws, setWs] = useState<WorkspaceSnap | null>(null);
  const [decisionsReady, setDecisionsReady] = useState(0);

  const refreshChrome = useCallback(async () => {
    const [w, c] = await Promise.all([
      api<WorkspaceSnap>("/api/v1/workspace"),
      api<CommitteeSnap>("/api/v1/committee?hrStatus=pending&tradingStatus=open"),
    ]);
    if (w.ok) setWs(w.body);
    if (c.ok) {
      setDecisionsReady((c.body.pendingHrCount ?? 0) + (c.body.openTradingCount ?? 0));
    }
  }, []);

  useEffect(() => {
    void refreshChrome();
    const t = setInterval(() => void refreshChrome(), 20_000);
    return () => clearInterval(t);
  }, [refreshChrome]);

  useEffect(() => {
    return subscribeLiveReadinessOpen((opts) => {
      setDrawerOpen(true);
      if (opts?.replayDay1) {
        /* drawer handles replay */
      }
    });
  }, []);

  const pill = liveReadinessPillLabel({
    botMode: ws?.botMode,
    killSwitch: ws?.killSwitch,
    liveReadiness: ws?.liveReadiness,
  });

  return (
    <>
      <div className="dash-nav-cluster">
        <nav className="dash-nav" aria-label="Primary">
          {DASHBOARD_PRIMARY_NAV.map((item) => {
            // Office is nested under /dashboard/floor — avoid Floor stealing active.
            let active =
              pathname === item.match || pathname.startsWith(`${item.match}/`);
            if (item.href === "/dashboard/floor") {
              active =
                pathname === "/dashboard/floor" ||
                (pathname.startsWith("/dashboard/floor/") &&
                  !pathname.startsWith("/dashboard/floor/office"));
            }
            if (item.href === "/dashboard/floor/office") {
              active = pathname.startsWith("/dashboard/floor/office");
            }
            const showBadge = item.href === "/dashboard/committee" && decisionsReady > 0;
            return (
              <Link
                key={item.href}
                className={`btn btn-ghost dash-nav-link${active ? " is-active" : ""}`}
                href={item.href}
                aria-current={active ? "page" : undefined}
              >
                {item.label}
                {showBadge ? (
                  <span className="dash-nav-badge" title={`${decisionsReady} decisions ready`}>
                    {decisionsReady} Decisions Ready
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
        <button
          type="button"
          className="dash-readiness-pill"
          onClick={() => setDrawerOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
        >
          {pill}
        </button>
      </div>
      <LiveReadinessDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onReplayDay1={() => {
          setDrawerOpen(false);
          router.push("/dashboard/floor?day1=replay");
          router.refresh();
        }}
      />
    </>
  );
}

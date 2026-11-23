"use client";

import { Suspense } from "react";
import { WorkflowNavigation } from "../ux-lab/workflow-navigation";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/** V2 primary surfaces — Campus home; Floor ⇄ Boardroom; Office under Floor. */
export const DASHBOARD_PRIMARY_NAV = [
  { href: "/dashboard/campus", label: "Campus", match: "/dashboard/campus" },
  { href: "/dashboard/floor", label: "Floor", match: "/dashboard/floor" },
  { href: "/dashboard/committee", label: "Boardroom", match: "/dashboard/committee" },
  { href: "/dashboard/legacies", label: "Legacies", match: "/dashboard/legacies" },
  { href: "/dashboard/arena", label: "Arena", match: "/dashboard/arena" },
  { href: "/dashboard/connect/webull", label: "Connect", match: "/dashboard/connect" },
] as const;

function DashboardNavInner(props: {
  includeHome?: boolean;
  /** When ViewToggle is shown, hide Floor/Boardroom peers to avoid duplicates. */
  hideFloorBoardroom?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const search = useSearchParams();
  if (search.get("workflow") === "1") return <WorkflowNavigation />;
  const includeHome = props.includeHome !== false;
  const hideFloorBoardroom = Boolean(props.hideFloorBoardroom);

  return (
    <nav className="dash-nav" aria-label="Primary">
      {includeHome ? (
        <Link
          className={`btn btn-ghost dash-nav-link${
            pathname === "/dashboard" || pathname.startsWith("/dashboard/campus") ? " is-active" : ""
          }`}
          aria-current={pathname === "/dashboard" || pathname.startsWith("/dashboard/campus") ? "page" : undefined}
          href="/dashboard/campus"
        >
          Campus
        </Link>
      ) : null}
      {DASHBOARD_PRIMARY_NAV.filter((item) => {
        if (includeHome && item.href === "/dashboard/campus") return false;
        if (
          hideFloorBoardroom &&
          (item.href === "/dashboard/floor" || item.href === "/dashboard/committee")
        ) {
          return false;
        }
        return true;
      }).map((item) => {
        const active = pathname === item.match || pathname.startsWith(`${item.match}/`);
        return (
          <Link
            key={item.href}
            className={`btn btn-ghost dash-nav-link${active ? " is-active" : ""}`}
            href={item.href}
            aria-current={active ? "page" : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function DashboardNav(props: { includeHome?: boolean; hideFloorBoardroom?: boolean }) { return <Suspense><DashboardNavInner {...props} /></Suspense>; }

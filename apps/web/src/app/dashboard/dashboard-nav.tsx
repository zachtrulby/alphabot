"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** V2 primary product surfaces — Floor ⇄ Boardroom; Office lives under Floor. */
export const DASHBOARD_PRIMARY_NAV = [
  { href: "/dashboard/floor", label: "Floor", match: "/dashboard/floor" },
  { href: "/dashboard/committee", label: "Boardroom", match: "/dashboard/committee" },
  { href: "/dashboard/legacies", label: "Legacies", match: "/dashboard/legacies" },
  { href: "/dashboard/arena", label: "Arena", match: "/dashboard/arena" },
  { href: "/dashboard/connect/webull", label: "Connect", match: "/dashboard/connect" },
] as const;

export function DashboardNav(props: {
  includeHome?: boolean;
  /** When ViewToggle is shown, hide Floor/Boardroom peers to avoid duplicates. */
  hideFloorBoardroom?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const includeHome = props.includeHome !== false;
  const hideFloorBoardroom = Boolean(props.hideFloorBoardroom);

  return (
    <nav className="dash-nav" aria-label="Primary">
      {includeHome && !hideFloorBoardroom ? (
        <Link
          className={`btn btn-ghost dash-nav-link${
            pathname === "/dashboard" || pathname.startsWith("/dashboard/floor") ? " is-active" : ""
          }`}
          href="/dashboard/floor"
        >
          Floor
        </Link>
      ) : null}
      {DASHBOARD_PRIMARY_NAV.filter((item) => {
        if (includeHome && item.href === "/dashboard/floor") return false;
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

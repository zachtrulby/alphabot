"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** V2 primary product surfaces (Connect = onboarding, not a parallel V1 app). */
export const DASHBOARD_PRIMARY_NAV = [
  { href: "/dashboard/agents", label: "Agents", match: "/dashboard/agents" },
  { href: "/dashboard/arena", label: "Arena", match: "/dashboard/arena" },
  { href: "/dashboard/mind-map", label: "Mind map", match: "/dashboard/mind-map" },
  { href: "/dashboard/connect/webull", label: "Connect", match: "/dashboard/connect" },
] as const;

export function DashboardNav(props: { includeHome?: boolean }) {
  const pathname = usePathname() ?? "";
  const includeHome = props.includeHome !== false;

  return (
    <nav className="dash-nav" aria-label="Primary">
      {includeHome ? (
        <Link
          className={`btn btn-ghost dash-nav-link${pathname === "/dashboard" ? " is-active" : ""}`}
          href="/dashboard"
        >
          Home
        </Link>
      ) : null}
      {DASHBOARD_PRIMARY_NAV.map((item) => {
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

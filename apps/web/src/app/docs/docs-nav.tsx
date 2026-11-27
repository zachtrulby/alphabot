"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export const DOCS_NAV = [
  { href: "/docs", label: "Overview", matchExact: true },
  { href: "/docs/accounts", label: "Broker accounts" },
  { href: "/docs/floor", label: "Trading Floor" },
  { href: "/docs/trades", label: "Trade kinds" },
] as const;

export function DocsNav() {
  const pathname = usePathname() ?? "";

  return (
    <nav className="docs-nav" aria-label="Docs">
      {DOCS_NAV.map((item) => {
        const exact = "matchExact" in item && item.matchExact;
        const active = exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            className={`docs-nav-link${active ? " is-active" : ""}`}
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

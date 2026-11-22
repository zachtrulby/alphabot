"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Primary metaphor switch: Trading Floor ↔ Boardroom (Committee). */
export function ViewToggle() {
  const pathname = usePathname() ?? "";
  const onFloor =
    pathname === "/dashboard" ||
    pathname === "/dashboard/floor" ||
    pathname.startsWith("/dashboard/floor/");
  const onBoardroom =
    pathname === "/dashboard/committee" || pathname.startsWith("/dashboard/committee/");

  return (
    <div className="view-toggle" role="group" aria-label="Floor or Boardroom view">
      <Link
        href="/dashboard/floor"
        className={`view-toggle-btn${onFloor ? " is-active" : ""}`}
        aria-current={onFloor ? "page" : undefined}
      >
        Floor
      </Link>
      <Link
        href="/dashboard/committee"
        className={`view-toggle-btn${onBoardroom ? " is-active" : ""}`}
        aria-current={onBoardroom ? "page" : undefined}
      >
        Boardroom
      </Link>
    </div>
  );
}

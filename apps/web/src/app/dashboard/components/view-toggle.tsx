"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/** Primary metaphor switch: Trading Floor ↔ Boardroom (Committee). */
function ViewToggleInner() {
  const pathname = usePathname() ?? "";
  const search = useSearchParams();
  if (search.get("workflow") === "1") return null;
  const onFloor =
    pathname === "/dashboard/floor" || pathname.startsWith("/dashboard/floor/");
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

export function ViewToggle() { return <Suspense><ViewToggleInner /></Suspense>; }

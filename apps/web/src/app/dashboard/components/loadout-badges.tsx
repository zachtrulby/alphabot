"use client";

import type { LoadoutBadge } from "@/lib/marketplace-sandbox";

type Props = {
  badges: LoadoutBadge[];
  /** Compact floor-card chips vs denser desk/dossier. */
  dense?: boolean;
  className?: string;
};

/** Equipped tonic / trait / scroll pills for Floor, Desk, and Marketplace dossier. */
export function LoadoutBadges({ badges, dense, className }: Props) {
  if (!badges.length) return null;
  return (
    <span
      className={`mkt-loadout-badges${dense ? " mkt-loadout-badges--dense" : ""}${
        className ? ` ${className}` : ""
      }`}
      aria-label="Sandbox loadout"
    >
      {badges.map((b) => (
        <span
          key={b.id}
          className={`mkt-loadout-pill mkt-loadout-pill--${b.kind} mkt-rarity--${b.rarity}`}
          title={b.title}
        >
          {b.shortLabel}
          {b.daysRemaining != null ? (
            <span className="mkt-loadout-days">{b.daysRemaining}d</span>
          ) : null}
        </span>
      ))}
    </span>
  );
}

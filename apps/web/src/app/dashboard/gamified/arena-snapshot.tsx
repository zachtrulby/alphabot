"use client";

import Link from "next/link";
import {
  formatHitRate,
  formatUsd,
  metricModeLabel,
  type ArenaRow,
  type MetricMode,
} from "@/lib/gamified-agents";

type Props = {
  mode: MetricMode;
  row: ArenaRow | null;
  cold?: boolean;
  onQueueTick?: () => void;
};

/** Compact rank strip under Live fills (UX §6.2 / §6.4). */
export function ArenaSnapshot({ mode, row, cold, onQueueTick }: Props) {
  return (
    <div className="ar-snapshot" aria-live="polite">
      <div className="ar-snapshot-main">
        <span className="ar-snapshot-kicker">Arena · {metricModeLabel(mode)}</span>
        {cold || !row || row.rank == null ? (
          <span className="muted" style={{ fontSize: "0.85rem" }}>
            Run ticks to earn a rank
            {onQueueTick ? (
              <>
                {" · "}
                <button type="button" className="ar-snapshot-link" onClick={onQueueTick}>
                  Queue tick
                </button>
              </>
            ) : null}
          </span>
        ) : (
          <span className="ar-snapshot-stats">
            #{row.rank}
            <span className="muted"> · </span>
            {formatHitRate(row.hitRate)}
            <span className="muted"> · </span>
            {formatUsd(row.profitUsd)}
          </span>
        )}
      </div>
      <Link className="ar-snapshot-link" href="/dashboard/arena">
        Open arena
      </Link>
    </div>
  );
}

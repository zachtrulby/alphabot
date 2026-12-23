"use client";

import { useState, type ReactNode } from "react";
import {
  NeedsAttentionNotice,
  TradingHqHeader,
  TradingHqStatusPanel,
  useHqStatus,
} from "./trading-hq-header";

/** Shared Trading HQ chrome for the rooms: header, Status panel and needs-attention notice. */
export function TradingHqFrame(props: { children: ReactNode; className?: string }) {
  const { status, failed, refresh } = useHqStatus();
  const [statusOpen, setStatusOpen] = useState(false);
  const [updatesPaused, setUpdatesPaused] = useState(false);
  return (
    <div className="thq-page">
      <TradingHqHeader
        status={status}
        statusFailed={failed}
        statusOpen={statusOpen}
        onStatusOpenChange={setStatusOpen}
        onChanged={() => void refresh()}
      />
      <div className={`thq-wrap ${props.className ?? ""}`}>
        {statusOpen ? (
          <TradingHqStatusPanel
            status={status}
            failed={failed}
            updatesPaused={updatesPaused}
            onToggleUpdates={() => setUpdatesPaused((v) => !v)}
            onChanged={() => void refresh()}
          />
        ) : null}
        <NeedsAttentionNotice status={status} />
        {props.children}
      </div>
    </div>
  );
}


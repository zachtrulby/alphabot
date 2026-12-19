"use client";

import { HQ_REPLAY_SPEEDS, replayDurationMs, type HqEvent, type HqReplaySpeed } from "@alphabot/core-domain";

export function HqSimControls(props: {
  events: HqEvent[];
  playing: boolean;
  speed: HqReplaySpeed;
  atMs: number;
  onPlay: () => void;
  onPause: () => void;
  onStep: (delta: number) => void;
  onSpeed: (speed: HqReplaySpeed) => void;
  onScrub: (atMs: number) => void;
  onLoadBuiltin: () => void;
  onGenerate: () => void;
}) {
  const duration = replayDurationMs(props.events);
  return (
    <section className="hq-panel hq-sim-controls" aria-label="Simulation Lab playback">
      <header className="hq-panel-head">
        <h2>Simulation Lab</h2>
        <p className="muted">Play · pause · step · speed · scrub — same HQ view, paper/sim only</p>
      </header>
      <div className="hq-sim-actions row">
        <button type="button" className="btn" onClick={props.playing ? props.onPause : props.onPlay}>
          {props.playing ? "Pause" : "Play"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => props.onStep(-1)}>
          Step −
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => props.onStep(1)}>
          Step +
        </button>
        <div className="hq-speed" role="group" aria-label="Playback speed">
          {HQ_REPLAY_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className={`btn btn-ghost hq-speed-btn${props.speed === s ? " is-active" : ""}`}
              onClick={() => props.onSpeed(s)}
            >
              {s}x
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-ghost" onClick={props.onLoadBuiltin}>
          Load demo
        </button>
        <button type="button" className="btn btn-ghost" onClick={props.onGenerate}>
          New seed
        </button>
      </div>
      <label className="hq-scrub">
        Timeline
        <input
          type="range"
          min={0}
          max={Math.max(duration, 1)}
          value={Math.min(props.atMs, duration)}
          onChange={(ev) => props.onScrub(Number(ev.target.value))}
        />
        <span className="muted">
          {(props.atMs / 1000).toFixed(1)}s / {(duration / 1000).toFixed(1)}s · {props.events.length} events
        </span>
      </label>
    </section>
  );
}

// Jump-rope intervals with jump counting (from hip bounce; the rope itself isn't tracked).
import { useRef, useState } from 'react';
import { JumpRopeCounter } from '../engine/repCounters';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage } from './CameraStage';
import { Recovery, useInterval, type BlockResult, type SessionCtx } from './common';
import { fmtTime } from '../ui/components';

export function RopeRunner({ ctx, cfg, onDone }: { ctx: SessionCtx; cfg: { intervals: number; workSec: number; restSec: number }; onDone: (r: BlockResult) => void }) {
  const clock = useRef(new RoundClock({ rounds: cfg.intervals, roundSec: cfg.workSec, restSec: cfg.restSec, warnSec: 0, readySec: 10 }));
  const counter = useRef(new JumpRopeCounter());
  const [jumps, setJumps] = useState(0);
  const [phase, setPhase] = useState(clock.current.phase);
  const [, force] = useState(0);
  const [gassed, setGassed] = useState<string | null>(null);
  const paused = useRef(false);
  const finished = useRef(false);
  const said = useRef(false);
  if (!said.current) { said.current = true; setTimeout(() => ctx.coach.say(`Rope warm-up. ${cfg.intervals} rounds of ${cfg.workSec} seconds. Phone about 3 metres away, feet in frame.`, 'essential'), 50); }

  const finish = (g: boolean) => { if (finished.current) return; finished.current = true; onDone({ gassed: g }); };
  const handle = (evs: ClockEvent[]) => {
    for (const e of evs) {
      if (e.type === 'countdown') ctx.coach.sfx.tick();
      if (e.type === 'roundStart') { ctx.coach.sfx.go(); ctx.coach.say(e.round === 1 ? 'Skip!' : 'Go again!', 'essential'); }
      if (e.type === 'roundEnd') { ctx.coach.sfx.longBeep(); ctx.coach.say(`Rest. ${counter.current.clean} jumps so far.`, 'essential'); }
      if (e.type === 'done') finish(false);
    }
    setPhase(clock.current.phase);
  };
  useInterval((dt) => { if (paused.current || gassed) return; handle(clock.current.tick(dt)); force((n) => (n + 1) % 1000); }, 100);

  const onOutput = (out: TrackerOutput) => {
    if (paused.current || gassed || clock.current.phase !== 'round' || !out.frame) return;
    for (const e of counter.current.update(out.frame).events) { ctx.metrics.addRep('jumpRope', e.verdict); setJumps(counter.current.clean); }
  };
  const c = clock.current;
  return (
    <CameraStage boxing={false} needFullBody onOutput={onOutput} onPauseChange={(v) => { paused.current = v; }}
      onGassed={() => { if (gassed) return; const at = `interval ${Math.max(1, c.round)}/${cfg.intervals}`; ctx.metrics.addGassed('rope', at); ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8)); setGassed(`Gassed at ${at}`); }}
      dim={phase !== 'round'}>
      <div className="hud">
        <div className="hud-top"><div className="pill"><div className="lbl">{phase === 'rest' ? 'Rest' : phase === 'ready' ? 'Get ready' : `Rope ${c.round}/${cfg.intervals}`}</div><div className="big num">{fmtTime(c.remainingSec)}</div></div></div>
        <div className="hud-mid">
          <div className="huge xl">{jumps}</div>
          <div className="callout" style={{ fontSize: 'min(5vh, 6vw)' }}>jumps</div>
          <div className="muted small" style={{ marginTop: 10 }}>Counted from your hip bounce — missed skips aren’t detected.</div>
        </div>
        <div className="hud-bot"><button className="btn ghost" onClick={() => finish(false)}>Skip warm-up ›</button></div>
      </div>
      {gassed && <Recovery seconds={45} note={gassed} coach={ctx.coach} onDone={() => { setGassed(null); finish(true); }} />}
    </CameraStage>
  );
}

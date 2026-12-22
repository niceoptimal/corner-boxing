// Jump-rope intervals with jump counting (from hip bounce; the rope itself isn't tracked).
import { useEffect, useRef, useState } from 'react';
import { JumpRopeCounter } from '../engine/repCounters';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { allowAutoPause, GetReady, Live, Recovery, TopBar, usePauseWhenHidden, useReady, useTick, type BlockResult, type SessionCtx } from './common';
import { vary } from './coachLines';

export function RopeRunner({ ctx, cfg, onDone }: { ctx: SessionCtx; cfg: { intervals: number; workSec: number; restSec: number }; onDone: (r: BlockResult) => void }) {
  const clock = useRef<RoundClock>(null as unknown as RoundClock);
  clock.current ??= new RoundClock({ rounds: cfg.intervals, roundSec: cfg.workSec, restSec: cfg.restSec, warnSec: 10, readySec: 5 });
  const counter = useRef<JumpRopeCounter>(null as unknown as JumpRopeCounter);
  counter.current ??= new JumpRopeCounter();
  const before = useRef(0);
  const [phase, setPhase] = useState(clock.current.phase);
  const [gassed, setGassed] = useState<string | null>(null);
  const gassedRef = useRef(false), anyGassed = useRef(false);
  const paused = useRef(false);
  const finished = useRef(false);
  const apiRef = useRef<StageApi | null>(null);
  const coach = ctx.coach;
  const ready = useReady(coach, { fullBody: true, minMs: 5000, found: 'Got you. Rope ready.' });
  usePauseWhenHidden(apiRef, coach, () => clock.current.phase === 'round' && !gassedRef.current && !finished.current);
  useEffect(() => { coach.say(`Jump rope. ${cfg.intervals} rounds of ${cfg.workSec} seconds. Step back until your feet are in the picture.`, 'essential'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (g: boolean) => { if (finished.current) return; finished.current = true; onDone({ gassed: g }); };
  const handle = (evs: ClockEvent[]) => {
    for (const e of evs) {
      const n = counter.current.clean - before.current;
      if (e.type === 'countdown') coach.count(e.n);
      if (e.type === 'roundStart') { before.current = counter.current.clean; coach.sfx.go(); coach.say(e.round === 1 ? 'Skip!' : e.round === clock.current.cfg.rounds ? 'Last one. Go!' : 'Go again!', 'essential', 'urgent'); }
      if (e.type === 'half') coach.say(vary('rope', ['Halfway. Stay light.', 'Halfway. Small jumps, loose wrists.']), 'normal');
      if (e.type === 'warning') coach.say('Ten seconds!', 'normal');
      if (e.type === 'roundEnd') { coach.sfx.longBeep(); coach.say(`${e.round < clock.current.cfg.rounds ? 'Rest' : 'Time'}. ${n ? `${n} jump${n === 1 ? '' : 's'}.` : 'I couldn’t count any jumps. Keep your hips and feet in the picture.'}`, 'essential', 'urgent'); }
      if (e.type === 'done') finish(anyGassed.current);
    }
    if (evs.length) setPhase(clock.current.phase);
  };
  useTick((dt) => { if (paused.current || gassedRef.current || finished.current || !ready.ok()) return; handle(clock.current.tick(dt)); });

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    const inRound = clock.current.phase === 'round';
    allowAutoPause(api, inRound && !gassedRef.current && ready.ok());
    if (paused.current || gassedRef.current || finished.current) return;
    if (!ready.ok() || clock.current.phase === 'ready') { if (ready.feed(out) === 'lost') clock.current.restartReady(); return; }
    if (!inRound || !out.frame) return;
    for (const e of counter.current.update(out.frame).events) ctx.metrics.addRep('jumpRope', e.verdict);
  };
  const onGassed = () => {
    if (gassedRef.current || finished.current) return;
    const at = `interval ${Math.max(1, clock.current.round)}/${cfg.intervals}`;
    if (clock.current.phase !== 'ready') ctx.metrics.addGassed('rope', at);
    anyGassed.current = true;
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    gassedRef.current = true;
    setGassed(`Stopped at ${at}`);
  };
  const c = clock.current;
  const holding = !ready.ok();
  return (
    <CameraStage boxing={false} needFullBody onOutput={onOutput} onGassed={onGassed} apiRef={apiRef}
      onPauseChange={(v) => { paused.current = v; if (!v) ready.hold(); }} dim={phase !== 'round'}>
      <div className="hud">
        <TopBar label={phase === 'rest' ? 'Rest' : `Rope ${Math.max(1, c.round)}/${c.cfg.rounds}`} time={() => (c.phase === 'ready' ? cfg.workSec : c.remainingSec)} warn={() => c.phase === 'round' && c.remainingSec <= 10} />
        <div className="hud-mid">
          {(phase === 'ready' || holding) && !gassed ? <GetReady ready={ready} fullBody sec={phase === 'ready' ? () => c.remainingSec : undefined} note={ready.waiting ? 'Check the ceiling' : undefined} /> : (<>
            <Live className="s-num" get={() => (c.phase === 'rest' ? Math.ceil(c.remainingSec) : counter.current.clean - before.current)} />
            <div className="s-sub" style={{ marginTop: 16 }}>{phase === 'rest' ? 'seconds rest' : 'jumps'}</div>
            <div className="small" style={{ marginTop: 8, opacity: 0.75 }}>Counted from your bounce, so missed skips aren’t spotted.</div>
          </>)}
        </div>
        <div className="hud-bot"><button className="btn ghost" onClick={() => finish(anyGassed.current)}>Skip ›</button></div>
      </div>
      {gassed && <Recovery seconds={45} note={gassed} coach={coach} onDone={() => { setGassed(null); gassedRef.current = false; ready.hold(); coach.say('Carrying on where you stopped. Easy pace.', 'essential'); }} />}
    </CameraStage>
  );
}

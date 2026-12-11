// Shadowboxing rounds: round timer, occasional callouts, live punch count, guard warnings,
// end-of-round report.
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { params } from '../engine/adaptive';
import { pickCombo, rng, speakCombo } from '../engine/combos';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import { totalPunches } from '../engine/metrics';
import type { TrackerOutput } from '../engine/tracker';
import type { WeakPoint } from '../engine/skillModel';
import { CameraStage, type StageApi } from './CameraStage';
import { PunchReport, Recovery, metricsDelta, useInterval, type BlockResult, type SessionCtx } from './common';
import { fmtTime } from '../ui/components';

const TIPS = [
  'Double the jab, then move.', 'Work the body, then come upstairs.', 'Feints! Make them react.', 'Move your head after you punch.',
  'Step off at an angle.', 'Throw in threes.', 'Jab to the body, then the head.', 'Sit down on your punches.', 'Breathe out on every shot.',
  'Pivot out after the hook.', 'Change levels.', 'Hands home, chin down.',
];

export function ShadowRunner({ ctx, cfg, weakPoints = [], onDone }: { ctx: SessionCtx; cfg: { rounds: number; roundSec: number; restSec: number }; weakPoints?: WeakPoint[]; onDone: (r: BlockResult) => void }) {
  const { settings } = useStore();
  const p = params(ctx.level, ctx.intensity);
  const clock = useRef(new RoundClock({ ...cfg, warnSec: 10, readySec: 6 }));
  const rand = useMemo(() => rng(Date.now() & 0xffff), []);
  const nextTipAt = useRef(performance.now() + 15000);
  const lastT = useRef(0);
  const paused = useRef(false);
  const snap = useRef(structuredClone(ctx.metrics.m));
  const finished = useRef(false);
  const [phase, setPhase] = useState(clock.current.phase);
  const [, force] = useState(0);
  const [warn, setWarn] = useState<string | null>(null);
  const warnTimer = useRef(0);
  const [report, setReport] = useState<ReturnType<typeof metricsDelta> | null>(null);
  const [gassed, setGassed] = useState<string | null>(null);
  const [lastPunch, setLastPunch] = useState<string>('');

  const finish = (r: BlockResult) => { if (finished.current) return; finished.current = true; onDone(r); };

  const handle = (evs: ClockEvent[]) => {
    for (const e of evs) {
      if (e.type === 'countdown') ctx.coach.sfx.tick();
      if (e.type === 'roundStart') { ctx.coach.sfx.bell(1); ctx.coach.say(`Round ${e.round}. Work!`, 'essential'); snap.current = structuredClone(ctx.metrics.m); setReport(null); nextTipAt.current = performance.now() + 12000; }
      if (e.type === 'warning') { ctx.coach.sfx.clapper(); ctx.coach.say('Ten seconds!', 'normal'); }
      if (e.type === 'roundEnd') {
        ctx.coach.sfx.bell(3); ctx.metrics.addRound();
        const d = metricsDelta(snap.current, ctx.metrics.m);
        setReport(d);
        ctx.coach.say(`Time. ${totalPunches(d)} punches. ${d.guardDrops ? `Guard dropped ${d.guardDrops} times.` : 'Guard stayed up.'}`, 'essential');
      }
      if (e.type === 'done') finish({ gassed: false });
    }
    setPhase(clock.current.phase);
  };

  useInterval((dt) => { if (paused.current || gassed) return; handle(clock.current.tick(dt)); force((n) => (n + 1) % 1000); }, 100);

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    const now = out.t;
    const dt = lastT.current ? Math.min(200, now - lastT.current) : 0;
    lastT.current = now;
    if (paused.current || gassed || clock.current.phase !== 'round') return;
    ctx.metrics.addActive(dt);
    if (out.ff?.feetVisible && out.form) ctx.metrics.addStance(out.form.stanceWidth === 'ok' && out.form.leadFootForward !== false);
    for (const ev of out.punches) {
      ctx.metrics.addPunch(ev);
      setLastPunch(ev.base === 'unclear' ? '?' : ev.base);
      if (ev.verdict.status === 'flawed') { api.flag(ev.verdict.reason ?? 'flawed'); if (settings.verbosity !== 'minimal' && Math.random() < 0.35) ctx.coach.say(capital(ev.verdict.reason ?? ''), 'normal'); }
    }
    if (out.guardDropped) {
      ctx.metrics.addGuardDrop(); api.flag('guard dropped');
      ctx.coach.sfx.warn(); ctx.coach.say(out.form?.cue ?? 'Hands up!', 'essential');
      setWarn(out.form?.cue ?? 'Hands up!'); clearTimeout(warnTimer.current); warnTimer.current = window.setTimeout(() => setWarn(null), 1500);
    }
    if (now > nextTipAt.current) {
      const gap = settings.verbosity === 'chatty' ? 12000 : settings.verbosity === 'minimal' ? 35000 : 20000;
      nextTipAt.current = now + gap + rand() * 10000;
      const r = rand();
      if (r < 0.4) ctx.coach.say(speakCombo(pickCombo(p.comboLevel, rand), settings.callStyle, settings.stance), 'essential');
      else if (r < 0.65 && weakPoints.length) ctx.coach.say(remind(weakPoints[Math.floor(rand() * Math.min(3, weakPoints.length))]), 'normal');
      else ctx.coach.say(TIPS[Math.floor(rand() * TIPS.length)], 'normal');
    }
  };

  const onGassed = () => {
    if (gassed || finished.current) return;
    const at = `round ${Math.max(1, clock.current.round)}/${cfg.rounds}`;
    ctx.metrics.addGassed('shadow', at);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    setGassed(`Gassed at ${at}`);
  };
  const afterRecovery = () => {
    setGassed(null);
    const c = clock.current;
    if (c.phase === 'round') handle(c.endRoundNow());
    if (c.round >= cfg.rounds - 1 || c.phase === 'done') { finish({ gassed: true }); return; }
    c.setRounds(cfg.rounds - 1);
  };

  const c = clock.current;
  const roundM = phase === 'round' ? metricsDelta(snap.current, ctx.metrics.m) : null;
  return (
    <CameraStage boxing thresholds={{ guardReturnMs: p.guardReturnMs }} onOutput={onOutput} onGassed={onGassed} onPauseChange={(v) => { paused.current = v; }}
      record={ctx.record ? { title: 'Shadowboxing' } : null} dim={phase !== 'round'}>
      <div className="hud">
        <div className="hud-top">
          <div className="pill"><div className="lbl">{phase === 'rest' ? 'Rest' : `Round ${Math.max(1, c.round)}/${c.cfg.rounds}`}</div><div className="big num">{fmtTime(c.remainingSec)}</div></div>
          {roundM && <div className="pill" style={{ textAlign: 'right' }}><div className="lbl">Guard drops</div><div className="big num" style={{ color: roundM.guardDrops ? 'var(--bad)' : 'var(--good)' }}>{roundM.guardDrops}</div></div>}
        </div>
        <div className="hud-mid">
          {phase === 'ready' && <div className="huge xl" style={{ color: 'var(--accent)' }}>{Math.ceil(c.remainingSec)}</div>}
          {phase === 'round' && roundM && (<>
            <div className="huge xl">{totalPunches(roundM)}</div>
            <div className="callout" style={{ fontSize: 'min(5vh, 6vw)', opacity: 0.85 }}>punches {lastPunch && <span style={{ color: 'var(--accent)' }}>· {lastPunch}</span>}</div>
          </>)}
          {phase === 'rest' && report && (
            <div style={{ pointerEvents: 'auto', background: 'rgba(0,0,0,.85)', borderRadius: 20, padding: 18 }}>
              <div className="huge l" style={{ color: 'var(--good)' }}>{fmtTime(c.remainingSec)}</div>
              <PunchReport m={report} title={`Round ${c.round} report`} />
            </div>
          )}
        </div>
      </div>
      {warn && phase === 'round' && <div className="banner warn">{warn}</div>}
      {gassed && <Recovery seconds={Math.round(60 / Math.max(0.6, ctx.intensity))} note={gassed} coach={ctx.coach} onDone={afterRecovery} />}
    </CameraStage>
  );
}

function remind(w: WeakPoint): string {
  if (w.code === 'otherHandDropped') return 'Keep the other hand glued to your chin.';
  if (w.code === 'slowReturn' || w.code === 'noReturn') return 'Snap it back. Faster home.';
  if (w.code === 'noRotation') return 'Turn your shoulders into it.';
  if (w.code === 'chinUp') return 'Chin down.';
  if (w.skill === 'headMovement') return 'Move your head!';
  if (w.skill === 'footwork') return 'Stay in your stance.';
  return 'Clean technique.';
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

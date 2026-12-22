// Shadowboxing rounds: round timer, occasional callouts, live punch count, guard warnings,
// end-of-round report. The coach talks like one: repeated mistakes get a correction, fixed ones
// get a "better", and there's room to breathe in between.
import { sided } from '../engine/punchDetector';
import { FormWatch, fromGuard, fromPunch } from './review/report';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { params } from '../engine/adaptive';
import { callText, ComboPicker, comboLabels, rng } from '../engine/combos';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import { totalPunches } from '../engine/metrics';
import type { TrackerOutput } from '../engine/tracker';
import type { WeakPoint } from '../engine/skillModel';
import { CameraStage, type StageApi } from './CameraStage';
import { reviewLog } from './review/moments';
import type { CornerTalk } from './cornerMan';
import { allowAutoPause, CornerCard, cornerOf, useTimers, Feedback, GetReady, Live, metricsDelta, PunchReport, Recovery, TopBar, useFeedback, usePauseWhenHidden, useReady, useTick, type BlockResult, type SessionCtx } from './common';
import { CorrectionCoach, flawShort, roundLine, vary, guardText } from './coachLines';
import { fmtTime } from '../ui/components';

const TIPS = [
  'Double the jab, then move.', 'Work the body, then come upstairs.', 'Feint first. Make him react.', 'Move your head after you punch.',
  'Step off at an angle.', 'Throw in threes.', 'Jab to the body, then the head.', 'Sit down on your punches.', 'Breathe out on every shot.',
  'Pivot out after the hook.', 'Change levels.', 'Hands home, chin down.', 'Stay on your toes.', 'Last punch, then out.', 'Picture him in front of you.',
];
const TITLE = 'Shadowboxing';
const LABEL: Record<string, string> = { jab: 'jab', cross: 'cross', leadHook: 'hook', rearHook: 'rear hook', leadUppercut: 'uppercut', rearUppercut: 'rear uppercut' };

export function ShadowRunner({ ctx, cfg, weakPoints = [], onDone }: { ctx: SessionCtx; cfg: { rounds: number; roundSec: number; restSec: number }; weakPoints?: WeakPoint[]; onDone: (r: BlockResult) => void }) {
  const { settings } = useStore();
  const p = params(ctx.level, ctx.intensity);
  const thresholds = useMemo(() => ({ guardReturnMs: p.guardReturnMs }), [p.guardReturnMs]);
  const clock = useRef<RoundClock>(null as unknown as RoundClock);
  clock.current ??= new RoundClock({ ...cfg, warnSec: 10, readySec: 5 });
  const rand = useMemo(() => rng(Date.now() & 0xffff), []);
  const picker = useMemo(() => new ComboPicker(rand, settings.stance), [rand, settings.stance]);
  const corrections = useMemo(() => new CorrectionCoach(settings.verbosity, settings.stance), [settings.verbosity, settings.stance]);
  const nextTipAt = useRef(Infinity);
  const lastPunchAt = useRef(0);
  const lastT = useRef(0);
  const paused = useRef(false);
  const apiRef = useRef<StageApi | null>(null);
  const snap = useRef(structuredClone(ctx.metrics.m));
  const finished = useRef(false);
  const [phase, setPhase] = useState(clock.current.phase);
  const [fb, showFb] = useFeedback();
  const [report, setReport] = useState<ReturnType<typeof metricsDelta> | null>(null);
  const [gassed, setGassed] = useState<string | null>(null);
  const gassedRef = useRef(false);
  const lastPunch = useRef('');
  const watch = useRef<FormWatch>(null as unknown as FormWatch);
  const ready = useReady(ctx.coach);
  const corner = cornerOf(ctx.metrics.m, settings.stance);
  const [talk, setTalk] = useState<CornerTalk | null>(null);
  const later = useTimers();
  const coach = ctx.coach;
  usePauseWhenHidden(apiRef, coach, () => clock.current.phase === 'round' && !gassedRef.current && !finished.current);

  useEffect(() => { coach.say(`Shadowboxing. ${cfg.rounds} round${cfg.rounds === 1 ? '' : 's'}. Step back and take your stance.`, 'essential'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (r: BlockResult) => { if (finished.current) return; finished.current = true; onDone(r); };
  const tipGap = () => (settings.verbosity === 'chatty' ? 11000 : settings.verbosity === 'minimal' ? 35000 : 18000) + rand() * 8000;

  const handle = (evs: ClockEvent[]) => {
    for (const e of evs) {
      const total = clock.current.cfg.rounds;
      if (e.type === 'countdown') coach.count(e.n);
      if (e.type === 'roundStart') {
        coach.sfx.bell(1);
        coach.say(e.round === total && total > 1 ? vary('last', ['Last round. Leave it all here.', 'Last round. Let’s go.']) : `Round ${e.round}. ${vary('start', ['Work.', 'Let’s go.', 'Start behind the jab.'])}`, 'essential', 'urgent');
        snap.current = structuredClone(ctx.metrics.m); setReport(null); setTalk(null);
        lastPunch.current = '';
        nextTipAt.current = performance.now() + 11000;
      }
      if (e.type === 'half') coach.say('Halfway.', 'normal');
      if (e.type === 'warning') { coach.sfx.clapper(); coach.say(vary('ten', ['Ten seconds! Finish strong!', 'Ten seconds! Let your hands go!']), 'normal'); }
      if (e.type === 'restWarning') coach.say(corner.reminder() ?? 'Ten seconds. Back in your stance.', 'essential');
      if (e.type === 'roundEnd') {
        coach.sfx.bell(3);
        for (const ev of apiRef.current?.tracker.punch.flush() ?? []) ctx.metrics.addPunch(ev);
        ctx.metrics.addRound();
        const d = metricsDelta(snap.current, ctx.metrics.m);
        setReport(d);
        // the very last round of a workout: the closing line gives the numbers
        if (e.round >= total) coach.say(ctx.last ? 'Time!' : roundLine(d, settings.stance, { last: true }), 'essential', 'urgent');
        else {
          coach.say('Time.', 'essential', 'urgent');
          const t = corner.rest(TITLE, e.round, reviewLog(ctx.metrics.m).roundCounts(TITLE, e.round), d, cfg.restSec);
          setTalk(t);
          // after the bell, with a breath in between
          later(() => { if (clock.current.phase === 'rest' && !gassedRef.current) coach.say(t.say, 'essential'); }, 2200);
        }
      }
      if (e.type === 'done') finish({ gassed: false });
    }
    if (evs.length) setPhase(clock.current.phase);
  };

  useTick((dt) => { if (paused.current || gassedRef.current || finished.current || !ready.ok()) return; handle(clock.current.tick(dt)); });

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    const inRound = clock.current.phase === 'round';
    allowAutoPause(api, inRound && !gassedRef.current && ready.ok());
    const now = out.t;
    const dt = lastT.current ? Math.min(200, now - lastT.current) : 0;
    lastT.current = now;
    if (paused.current || gassedRef.current || finished.current) return;
    if (!ready.ok() || clock.current.phase === 'ready') {
      if (ready.feed(out) === 'lost') clock.current.restartReady();
      return;
    }
    if (!inRound) return;
    ctx.metrics.addActive(dt);
    if (out.ff?.feetVisible && out.form) ctx.metrics.addStance(out.form.stanceWidth === 'ok' && out.form.leadFootForward !== false, dt);
    watch.current ??= new FormWatch(api.tracker.opts.calib);
    api.mistake(watch.current.feed(out, clock.current.round));
    const closing = clock.current.remainingSec < 11; // the last ten seconds are for throwing
    for (const ev of out.punches) {
      ctx.metrics.addPunch(ev);
      lastPunchAt.current = now;
      lastPunch.current = ev.base === 'unclear' ? '' : `${ev.target === 'body' ? 'body ' : ''}${sided(LABEL[ev.base], settings.stance)}`;
      const say = closing ? null : corrections.onPunch(ev, now);
      api.mistake(fromPunch(ev, out, api.tracker, clock.current.round));
      if (say) {
        coach.say(say, 'normal');
        const good = ev.verdict.status === 'clean';
        showFb(good ? 'Better!' : flawShort(ev.verdict.code, ev.hand, settings.stance) ?? say, good ? 'good' : 'bad', 2200);
        nextTipAt.current = Math.max(nextTipAt.current, now + 6000);
      }
    }
    if (out.guardDropped) {
      ctx.metrics.addGuardDrop(); api.mistake(fromGuard(out, api.tracker, clock.current.round));
      coach.sfx.warn(); showFb(guardText(out.form?.cue, settings.stance), 'bad', 1600);
      const say = corrections.onGuardDrop(out.form?.cue, now);
      if (say) coach.say(say, 'essential');
    }
    // Calls and tips: in a gap between flurries, never on top of another line.
    if (now > nextTipAt.current && !closing && !coach.talking && (now - lastPunchAt.current > 700 || now > nextTipAt.current + 5000)) {
      nextTipAt.current = now + tipGap();
      const r = rand();
      if (r < 0.5 || settings.verbosity === 'minimal') {
        const c = picker.next(p.comboLevel, {}, ctx.level >= 4);
        coach.say(callText(c, settings.callStyle, settings.stance), 'essential');
        showFb(comboLabels(c, settings.stance).join('-'), 'accent', 2600);
      } else if (r < 0.7 && weakPoints.length) coach.say(remind(weakPoints[Math.floor(rand() * Math.min(3, weakPoints.length))]), 'normal');
      else coach.say(vary('tip', TIPS, rand), 'normal');
    }
  };

  const onPause = (v: boolean) => { paused.current = v; if (!v) { ready.hold(); nextTipAt.current = performance.now() + 10000; } };

  const onGassed = () => {
    if (gassedRef.current || finished.current) return;
    const at = `round ${Math.max(1, clock.current.round)}/${cfg.rounds}`;
    ctx.metrics.addGassed('shadow', at);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    gassedRef.current = true;
    setGassed(`Stopped at ${at}`);
  };
  const afterRecovery = () => {
    setGassed(null); gassedRef.current = false;
    const c = clock.current;
    if (c.easeOff(6) === 'resume') {
      ready.hold();
      nextTipAt.current = performance.now() + 10000;
      coach.say('Carrying on where you stopped. Easy pace.', 'essential', 'urgent');
      return;
    }
    setReport(null); setPhase(c.phase);
    coach.say('One round less. Easier pace now.', 'essential', 'urgent');
  };

  const c = clock.current;
  const holding = !ready.ok();
  const drops = () => Math.max(0, ctx.metrics.m.guardDrops - snap.current.guardDrops);
  const count = () => Math.max(0, totalPunches(ctx.metrics.m) - totalPunches(snap.current));
  return (
    <CameraStage boxing thresholds={thresholds} onOutput={onOutput} onGassed={onGassed} onPauseChange={onPause} apiRef={apiRef}
      review={{ metrics: ctx.metrics.m, title: TITLE }} record={ctx.record ? { title: 'Shadowboxing' } : null} dim={phase !== 'round'}>
      <div className="hud">
        {phase !== 'rest' && <TopBar label={`Round ${Math.max(1, c.round)}/${c.cfg.rounds}`} time={() => (c.phase === 'ready' ? cfg.roundSec : c.remainingSec)} warn={() => c.phase === 'round' && c.remainingSec <= 10}
          statLabel="Guard drops" stat={drops} statClass={() => (drops() ? 'bad' : 'good')} />}
        <div className="hud-mid">
          {(phase === 'ready' || holding) && !gassed && <GetReady ready={ready} sec={phase === 'ready' ? () => c.remainingSec : undefined} />}
          {phase === 'rest' && !holding && (
            <div className="s-panel">
              <Live className="s-count" get={() => fmtTime(c.remainingSec)} />
              {report && talk && <CornerCard talk={talk} />}
              {report ? <PunchReport m={report} brief={!!talk} title={`Round ${c.round} of ${c.cfg.rounds} done`} /> : <div className="s-sub">Round {c.round + 1} next</div>}
            </div>
          )}
        </div>
      </div>
      {phase === 'round' && !holding && (
        <div className="s-low s-low-full">
          <Feedback fb={fb} />
          <Live className="s-num" get={count} />
          <Live className="s-sub" get={() => lastPunch.current || 'punches'} />
        </div>
      )}
      {gassed && <Recovery seconds={Math.round(60 / Math.max(0.6, ctx.intensity))} note={gassed} coach={coach} onDone={afterRecovery} />}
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
  if (w.skill === 'guard') return 'Hands home between punches.';
  if (w.skill === 'body') return 'Go downstairs.';
  return 'Keep it clean.';
}

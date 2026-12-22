// Conditioning: tracked reps with the redo rule (only clean reps count), plank hold timer,
// placement instructions per exercise, and the gassed flow.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { EXERCISES, makeCounter, type ExerciseId, type RepCounter } from '../engine/repCounters';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { allowAutoPause, capital, Feedback, Live, Recovery, useFeedback, usePauseWhenHidden, useReady, useTick, useTimers, type BlockResult, type SessionCtx } from './common';
import { vary } from './coachLines';
import { FormWatch, fromRep } from './review/report';
import { distance } from '../data/settings';
import { fmtTime, Ring } from '../ui/components';

export interface ExerciseItem { id: ExerciseId; target: number }
/** Time to place the phone (first exercise) / to get your breath back (later ones). */
const SETUP_SEC = 10, BREATHER_SEC = 15;
/** Slow enough to count every rep out loud. */
const COUNT_ALL: ExerciseId[] = ['pushup', 'squat', 'burpee'];

export function ExerciseRunner({ ctx, items, onDone, title = 'Conditioning' }: { ctx: SessionCtx; items: ExerciseItem[]; onDone: (r: BlockResult) => void; title?: string }) {
  const { settings } = useStore();
  const [idx, setIdx] = useState(0);
  const [phase, setPhaseState] = useState<'setup' | 'work' | 'between'>('setup');
  const phaseRef = useRef(phase);
  const setPhase = (p: typeof phase) => { phaseRef.current = p; setPhaseState(p); };
  const setupLeft = useRef(SETUP_SEC);
  const [count, setCount] = useState(0);
  const [fb, showFb] = useFeedback();
  const [cue, setCue] = useState<string | null>(null);
  const [gassed, setGassed] = useState<string | null>(null);
  const gassedRef = useRef(false);
  const counter = useRef<RepCounter>(null as unknown as RepCounter);
  counter.current ??= makeCounter(items[0].id);
  const held = useRef(0);
  const repAt = useRef(-Infinity);
  const watch = useRef(new FormWatch(null, 1200));
  const scale = useRef(ctx.intensity < 1 ? 0.8 : 1);
  const paused = useRef(false);
  const anyGassed = useRef(false);
  const done = useRef(false);
  const apiRef = useRef<StageApi | null>(null);
  const cueRef = useRef({ text: null as string | null, since: 0, saidAt: -Infinity, n: 0 });
  const flawSaidAt = useRef(-Infinity);
  const later = useTimers();
  const coach = ctx.coach;
  const item = items[idx];
  const info = EXERCISES[item.id];
  const hold = info.kind === 'hold';
  const target = Math.max(hold ? 10 : 3, Math.round(item.target * scale.current));
  const ready = useReady(coach, { fullBody: true, minMs: 4000, found: null });
  usePauseWhenHidden(apiRef, coach, () => phaseRef.current === 'work' && !gassedRef.current && !done.current);

  useEffect(() => {
    // Same phone position as the exercise before? Then don't explain it again.
    const moved = idx === 0 || EXERCISES[items[idx - 1].id].view !== info.view;
    coach.say(`${info.name}. ${target}${hold ? ' seconds' : ''}. ${moved ? info.placement : 'Phone stays where it is. Catch your breath.'}`, 'essential');
  }, [idx]); // eslint-disable-line react-hooks/exhaustive-deps

  const startWork = () => {
    if (phaseRef.current !== 'setup') return;
    ready.force();
    setPhase('work');
    coach.sfx.go();
    coach.say(hold ? 'Into position. Go!' : 'Go!', 'essential', 'urgent');
  };

  useTick((dt) => {
    if (phaseRef.current !== 'setup' || paused.current || gassedRef.current || done.current) return;
    const was = setupLeft.current;
    // The last three seconds only run once you're in the picture and the coach has finished explaining.
    if (was <= 3.05 && !ready.ok()) return;
    const now = Math.max(0, was - dt / 1000);
    setupLeft.current = now;
    const n = Math.ceil(now);
    if (n !== Math.ceil(was) && n <= 3 && n >= 1) coach.count(n);
    if (now <= 0) startWork();
  });

  const next = () => {
    if (done.current) return;
    if (idx + 1 >= items.length) {
      done.current = true;
      coach.sfx.bell(1);
      if (!ctx.last) coach.say(`${title} done.`, 'essential');
      onDone({ gassed: anyGassed.current });
      return;
    }
    counter.current = makeCounter(items[idx + 1].id);
    held.current = 0; cueRef.current = { text: null, since: 0, saidAt: -Infinity, n: 0 };
    setIdx(idx + 1); setCount(0); setCue(null);
    setupLeft.current = BREATHER_SEC;
    ready.hold();
    setPhase('setup');
  };
  const nextRef = useRef(next); nextRef.current = next;
  /** Finished this exercise: a beat to enjoy it, then on (unless Skip got there first). */
  const complete = (line: string) => {
    coach.sfx.good();
    coach.say(line, 'essential', 'urgent');
    setPhase('between');
    later(() => { if (phaseRef.current === 'between' && !gassedRef.current) nextRef.current(); }, 1800);
  };

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    allowAutoPause(api, phaseRef.current === 'work' && !gassedRef.current);
    if (paused.current || gassedRef.current || done.current) return;
    if (phaseRef.current === 'setup') { if (!ready.ok()) ready.feed(out); return; }
    if (phaseRef.current !== 'work' || !out.frame) return;
    const u = counter.current.update(out.frame);
    if (u.cue !== cue) setCue(u.cue);
    for (const e of u.events) {
      ctx.metrics.addRep(item.id, e.verdict);
      if (e.verdict.status === 'clean') {
        const n = counter.current.clean, left = target - n;
        setCount(n);
        if (left <= 0) { complete(vary('done', ['Done!', 'That’s the set!', 'Done. Nice work.'])); return; }
        coach.sfx.beat(true);
        if (left <= 3) coach.say(left === 1 ? 'Last one.' : `${left} more.`, 'essential');
        else if (n === Math.round(target / 2) && target >= 10) coach.say(`${n}. Halfway.`, 'essential');
        else if (n % 5 === 0) coach.say(String(n), 'essential');
        else if (COUNT_ALL.includes(item.id)) coach.say(String(n), 'normal', 'low');
      } else if (e.verdict.status === 'flawed') {
        coach.sfx.bad();
        const why = capital(e.verdict.reason ?? 'not clean');
        api.mistake(fromRep(e.verdict, item.id, out.t, repAt.current));
        showFb(why, 'bad', 2200);
        if (out.t - flawSaidAt.current > 3500) {
          coach.say(flawSaidAt.current < 0 ? `${why}. That one doesn’t count.` : `${why}.`, 'essential');
          flawSaidAt.current = out.t;
        }
      } else showFb('Didn’t see that one', 'accent');
    }
    if (u.events.length) repAt.current = out.t;
    if (item.id === 'plank') api.mistake(watch.current.plank(u.cue, out.t));
    if (hold && u.held !== undefined) {
      const was = Math.floor(held.current), whole = Math.floor(u.held);
      ctx.metrics.addPlank(u.held - held.current); // as it goes, so stopping early keeps what you did
      held.current = u.held;
      if (whole !== was) {
        const left = target - whole;
        if (left <= 0) { complete('Time! Down you go.'); return; }
        if (left === Math.round(target / 2) && target >= 30) coach.say('Halfway. Squeeze everything.', 'normal');
        else if (left === 10) coach.say('Ten seconds.', 'essential');
        else if (left <= 3) coach.say(String(left), 'essential');
      }
    }
    // Form or framing problem that lasts: say it, then leave some space before saying it again.
    const c = cueRef.current;
    if (u.cue !== c.text) { if (u.cue) c.n = 0; c.text = u.cue; c.since = out.t; }
    else if (u.cue && out.t - c.since > 1300 && out.t - c.saidAt > 7000 * Math.min(4, c.n + 1)) { c.saidAt = out.t; c.n++; coach.say(`${u.cue}.`, 'essential'); }
  };

  const onGassed = () => {
    if (gassedRef.current || done.current || phaseRef.current === 'between') return;
    const some = hold ? held.current >= 1 : counter.current.clean + counter.current.flawed > 0;
    const at = hold ? `${Math.floor(held.current)}/${target}s` : `${counter.current.clean}/${target}`;
    if (some) ctx.metrics.addGassed(info.name, at); // out of breath before it began says nothing about this one
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    scale.current *= 0.8;
    anyGassed.current = true; gassedRef.current = true;
    setGassed(some ? `Stopped at ${at} ${info.name.toLowerCase()}` : `${info.name} next, when you’re ready`);
  };
  /** Breath back: the same exercise goes on where you left it, with the smaller target. */
  const carryOn = () => {
    setGassed(null); gassedRef.current = false;
    const goal = Math.max(hold ? 10 : 3, Math.round(item.target * scale.current)), left = Math.ceil(goal - (hold ? held.current : counter.current.clean));
    if (left <= 0) { complete('That’s enough of those. Well done.'); return; }
    setCue(null); cueRef.current = { text: null, since: 0, saidAt: -Infinity, n: 0 };
    setupLeft.current = SETUP_SEC;
    ready.hold();
    setPhase('setup');
    coach.say(`${left} ${hold ? 'seconds ' : ''}to go. Back into position.`, 'essential');
  };

  const size = Math.min(innerWidth * 0.84, innerHeight * 0.48);
  return (
    <CameraStage boxing={false} needFullBody onOutput={onOutput} onGassed={onGassed} onPauseChange={(v) => { paused.current = v; }} apiRef={apiRef}
      review={{ metrics: ctx.metrics.m, title: info.name }} record={ctx.record ? { title: info.name } : null} messages={phase !== 'between'}>
      <div className="hud">
        <div className="s-top">
          <div><div className="s-lbl">{title} {idx + 1}/{items.length}</div><div className="s-sub" style={{ marginTop: 6 }}>{info.name}</div></div>
        </div>
        <div className="hud-mid">
          {phase === 'setup' && (
            <div className="s-panel" style={{ pointerEvents: 'auto' }}>
              <Live className="s-count" get={() => Math.max(1, Math.ceil(setupLeft.current))} />
              <div className="s-report">
                <div className="s-sub" style={{ color: 'var(--accent)' }}>{Math.max(1, Math.ceil(target - (hold ? held.current : count)))}{hold ? ' seconds' : ''} {(hold ? held.current : count) > 0 ? 'to go' : info.name}</div>
                <p className="s-note" style={{ margin: '8px auto' }}>{info.placement.replace(/(\d(?:\.\d)?(?:–\d)?) m/g, (_, d: string) => (d.includes('–') ? `${d}\u00a0m` : distance(+d, settings.units).replace(' ', '\u00a0')))}</p>
                <p className="muted small">{info.honesty}</p>
                <button className="btn primary" onClick={startWork}>Start now</button>
              </div>
            </div>
          )}
          {phase !== 'setup' && (<>
            <div className="s-ringbox">
              <RingLive get={() => (hold ? held.current : count) / target} size={size} />
              <div className="in">
                {hold ? <Live className="s-count" get={() => fmtTime(Math.max(0, target - held.current))} /> : <span className="s-count"><span key={count} className="s-bump">{count}</span></span>}
                <div className="s-sub">{hold ? (cue ? 'paused' : 'holding') : `of ${target}`}</div>
              </div>
            </div>
            <div className="s-under">{phase === 'work' && (fb ? <Feedback fb={fb} /> : cue && <div className="s-fb bad">{cue}</div>)}</div>
          </>)}
        </div>
        <div className="hud-bot"><button className="btn ghost" onClick={next}>Skip ›</button></div>
      </div>
      {gassed && <Recovery seconds={45} note={gassed} coach={coach} onDone={carryOn} />}
    </CameraStage>
  );
}

/** Progress ring that redraws itself, a few times a second. */
export function RingLive({ get, size, color = 'var(--good)' }: { get: () => number; size: number; color?: string }) {
  const [v, setV] = useState(() => Math.round(get() * 200));
  useTick(() => setV(Math.round(get() * 200)), 200);
  return <Ring progress={v / 200} size={size} color={color} />;
}

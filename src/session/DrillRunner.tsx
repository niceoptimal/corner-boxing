// Correction drill: repeat until N clean reps (strict criteria) or "I'm gassed".
import { sided } from '../engine/punchDetector';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import type { DrillSpec } from '../engine/adaptive';
import { callText } from '../engine/combos';
import { ComboMatcher } from '../engine/padSession';
import type { PunchEvent } from '../engine/types';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { allowAutoPause, CallChips, capital, Feedback, GetReady, Recovery, useFeedback, usePauseWhenHidden, useReady, useTimers, type BlockResult, type SessionCtx } from './common';
import { FormWatch, fromGuard, fromMatch, fromPunch } from './review/report';
import { flawLine, flawShort, missingPart, praise, vary } from './coachLines';

export function DrillRunner({ ctx, drill, onDone }: { ctx: SessionCtx; drill: DrillSpec; onDone: (r: BlockResult & { passed: boolean }) => void }) {
  const { settings } = useStore();
  const [clean, setClean] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [fb, showFb] = useFeedback();
  const [gassed, setGassed] = useState<string | null>(null);
  const gassedRef = useRef(false);
  const matcher = useRef<ComboMatcher | null>(null);
  const nextAt = useRef(Infinity);
  const paused = useRef(false);
  const done = useRef(false);
  const cleanRef = useRef(0), tries = useRef(0), idle = useRef(0), unclear = useRef(0);
  /** the part that keeps missing, and how often in a row */
  const stuck = useRef({ at: -1, n: 0 });
  const [states, setStates] = useState<string[]>([]);
  const lastFlaw = useRef<PunchEvent | null>(null);
  const lastPunch = useRef<PunchEvent | null>(null);
  const watch = useRef<FormWatch>(null as unknown as FormWatch);
  const lastT = useRef(0);
  const apiRef = useRef<StageApi | null>(null);
  const later = useTimers();
  const coach = ctx.coach;
  const target = useRef(0);
  target.current ||= Math.max(3, Math.round(drill.targetClean * (ctx.intensity < 1 ? 0.75 : 1)));
  const [goal, setGoal] = useState(target.current);
  /** A drill that isn't clicking today shouldn't go on forever. */
  const maxTries = Math.max(18, goal * 3);
  const ready = useReady(coach, { found: null });
  const thresholds = useMemo(() => ({ guardReturnMs: drill.guardReturnMs }), [drill.guardReturnMs]);
  usePauseWhenHidden(apiRef, coach, () => !gassedRef.current && !done.current && ready.ok());

  useEffect(() => { coach.say(`${drill.title}. ${capital(drill.criteria)}.`, 'essential'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (passed: boolean) => {
    if (done.current) return;
    done.current = true;
    if (passed) { coach.sfx.bell(1); coach.say(vary('pass', ['Drill passed!', 'That’s it. Drill passed.']), 'essential', 'urgent'); }
    later(() => onDone({ gassed: false, passed }), passed ? 1600 : 0);
  };

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    allowAutoPause(api, ready.ok() && !gassedRef.current && !done.current);
    const now = out.t;
    const dt = lastT.current ? Math.min(200, now - lastT.current) : 0;
    lastT.current = now;
    if (paused.current || gassedRef.current || done.current) return;
    if (!ready.ok()) {
      if (ready.feed(out) === 'found') {
        coach.sfx.go();
        if (!tries.current) coach.say('Hands up. Go.', 'essential');
        nextAt.current = now + 900;
      }
      return;
    }
    ctx.metrics.addActive(dt);
    if (out.guardDropped) { ctx.metrics.addGuardDrop(); api.mistake(fromGuard(out, api.tracker)); }
    watch.current ??= new FormWatch(api.tracker.opts.calib);
    api.mistake(watch.current.feed(out));
    for (const seen of out.punches) { const ev = matcher.current?.read(seen) ?? seen; ctx.metrics.addPunch(ev); api.mistake(fromPunch(ev, out, api.tracker)); lastPunch.current = ev; if (ev.verdict.status === 'flawed') lastFlaw.current = ev; matcher.current?.feed(ev); }
    if (out.head) matcher.current?.feed(out.head);
    const m = matcher.current;
    if (!m) {
      if (now < nextAt.current) return;
      // Nothing thrown twice in a row: wait for the person instead of nagging.
      matcher.current = new ComboMatcher(drill.combo, now, { startWindowMs: idle.current > 1 ? 30000 : 3500, gapMs: 1400, noRush: true });
      lastFlaw.current = null;
      setStates([]);
      if (drill.combo.length > 1 || tries.current === 0) coach.say(callText(drill.combo, settings.callStyle, settings.stance), tries.current ? 'normal' : 'essential');
      else coach.sfx.tick();
      return;
    }
    m.tick(now);
    if (!m.done || !m.result) return;
    matcher.current = null;
    nextAt.current = now + 1100;
    const r = m.result;
    const nothing = r.hits.every((h) => h === 'miss') && r.reactionMs === null;
    if (nothing) {
      if (++idle.current === 2) { coach.say('Whenever you’re ready.', 'essential'); showFb('When you’re ready', 'accent', 4000); } else if (idle.current < 2) showFb('Go!', 'accent');
      return;
    }
    idle.current = 0;
    tries.current++;
    setAttempts(tries.current);
    setStates(r.hits.map((h) => (h === 'wrong' || h === 'flawed' ? 'miss' : h)));
    r.combo.forEach((t, i) => { if (t.kind === 'defense') ctx.metrics.addHeadCall(r.hits[i] === 'clean'); });
    if (r.verdict.status === 'clean') {
      cleanRef.current++; unclear.current = 0; stuck.current = { at: -1, n: 0 };
      setClean(cleanRef.current);
      coach.sfx.good();
      const left = goal - cleanRef.current;
      showFb(praise(), 'good', 1100);
      if (left <= 0) { finish(true); return; }
      coach.say(left === 1 ? 'One more.' : left <= 3 ? `${left} more.` : String(cleanRef.current), 'essential');
    } else if (r.verdict.status === 'unclear') {
      const as = r.verdict.reason && sided(r.verdict.reason, settings.stance);
      showFb(as ? capital(as) : 'Didn’t see it', 'accent', as ? 1800 : undefined);
      unclear.current++;
      if (as) { if (unclear.current % 2 === 1) coach.say(`That ${as} to me.`, 'essential'); }
      else if (unclear.current === 1 || unclear.current % 4 === 0) coach.say(unclear.current > 1 ? 'I can’t read those. Face the phone a bit more.' : 'Didn’t catch that one.', 'essential');
    } else {
      coach.sfx.bad();
      const f = lastFlaw.current;
      const gone = r.verdict.reason === 'finish the combo' ? missingPart(r.combo, r.hits, settings.stance) : null;
      const reason = gone ? `didn’t see the ${gone.name}` : r.verdict.reason ?? 'not clean';
      stuck.current = gone ? { at: gone.at, n: stuck.current.at === gone.at ? stuck.current.n + 1 : 1 } : { at: -1, n: 0 };
      const form = f?.base !== 'unclear' && f?.verdict.code && f.verdict.reason === reason ? f : null;
      api.mistake(fromMatch(r, lastPunch.current, now, m));
      showFb((form && flawShort(form.verdict.code, form.hand, settings.stance)) ?? reason, 'bad', 2000);
      coach.say(form ? flawLine(form.verdict.code!, form.base as 'jab', form.hand, settings.stance) : gone && stuck.current.n % 3 === 0 ? gone.tip : `${capital(reason)}.`, 'essential');
      nextAt.current = now + Math.max(1100, coach.freeInMs() + 200);
    }
    if (tries.current >= maxTries) { coach.say('That’s enough for today. We’ll come back to this one.', 'essential'); finish(false); }
  };

  const onGassed = () => {
    if (gassedRef.current || done.current) return;
    ctx.metrics.addGassed(drill.title, `${cleanRef.current}/${goal}`);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    gassedRef.current = true;
    setGassed(`Stopped at ${cleanRef.current}/${goal} clean`);
  };

  /** Rested: the same drill goes on, with less left to do. A lesson keeps its full number, or it wouldn't mean anything. */
  const afterRest = () => {
    setGassed(null); gassedRef.current = false;
    const left = goal - cleanRef.current, less = drill.id.startsWith('lesson:') ? left : Math.max(2, Math.ceil(left * 0.6));
    if (less < left) setGoal(cleanRef.current + less);
    matcher.current = null; idle.current = 0; ready.hold();
    coach.say(`${Math.min(left, less)} more clean one${Math.min(left, less) === 1 ? '' : 's'}. Take your time.`, 'essential', 'urgent');
  };

  const onPause = (v: boolean) => { paused.current = v; if (!v) { matcher.current = null; ready.hold(); } };

  return (
    <CameraStage boxing thresholds={thresholds} onOutput={onOutput} onGassed={onGassed} onPauseChange={onPause} apiRef={apiRef}
      review={{ metrics: ctx.metrics.m, title: drill.title }} record={ctx.record ? { title: drill.title } : null}>
      <div className="hud">
        <div className="s-top">
          <div><div className="s-sub">{drill.title}</div></div>
          <div className="r"><div className="s-lbl">Tries</div><span className="s-clock">{attempts}</span></div>
        </div>
        <div className="hud-mid">
          {ready.waiting && !gassed && <GetReady ready={ready} note={attempts ? undefined : drill.criteria} />}
        </div>
        <div className="hud-bot"><button className="btn ghost" onClick={() => finish(false)}>Skip drill</button></div>
      </div>
      {!ready.waiting && (
        <div className="s-low s-low-full">
          <Feedback fb={fb} />
          <div className="s-num"><span key={clean} className="bump" style={{ color: 'var(--good)' }}>{clean}</span><small>/{goal}</small></div>
          {drill.combo.length > 1 ? <CallChips combo={drill.combo} states={states} stance={settings.stance} /> : <div className="s-sub">clean</div>}
        </div>
      )}
      {gassed && <Recovery seconds={45} note={gassed} coach={coach} onDone={afterRest} />}
    </CameraStage>
  );
}

// Conditioning: tracked reps with the redo rule (only clean reps count), plank hold timer,
// placement instructions per exercise, and the gassed flow.
import { useRef, useState } from 'react';
import { useStore } from '../app/store';
import { EXERCISES, makeCounter, type ExerciseId, type RepCounter, PlankTimer } from '../engine/repCounters';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { Recovery, useInterval, type BlockResult, type SessionCtx } from './common';
import { distance } from '../data/settings';
import { fmtTime, Ring } from '../ui/components';

export interface ExerciseItem { id: ExerciseId; target: number }
const SETUP_SEC = 15;

export function ExerciseRunner({ ctx, items, onDone, title = 'Conditioning' }: { ctx: SessionCtx; items: ExerciseItem[]; onDone: (r: BlockResult) => void; title?: string }) {
  const { settings } = useStore();
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<'setup' | 'work' | 'between'>('setup');
  const [setupLeft, setSetupLeft] = useState(SETUP_SEC);
  const [count, setCount] = useState(0);
  const [held, setHeld] = useState(0);
  const [msg, setMsg] = useState<{ t: string; k: string } | null>(null);
  const [cue, setCue] = useState<string | null>(null);
  const [gassed, setGassed] = useState<string | null>(null);
  const counter = useRef<RepCounter>(makeCounter(items[0].id));
  const scale = useRef(1);
  const framedSince = useRef(0);
  const paused = useRef(false);
  const anyGassed = useRef(false);
  const done = useRef(false);
  const announced = useRef(-1);
  const item = items[idx];
  const info = EXERCISES[item.id];
  const target = Math.max(info.kind === 'hold' ? 10 : 3, Math.round(item.target * scale.current));

  if (announced.current !== idx) {
    announced.current = idx;
    setTimeout(() => ctx.coach.say(`${info.name}. ${target}${info.kind === 'hold' ? ' seconds' : ''}. ${info.placement}`, 'essential'), 50);
  }

  const startWork = () => {
    setPhase('work');
    ctx.coach.sfx.go();
    ctx.coach.say('Go!', 'essential', 'urgent');
  };

  useInterval((dt) => {
    if (phase !== 'setup' || paused.current || gassed) return;
    setSetupLeft((s) => {
      const n = s - dt / 1000;
      if (Math.ceil(n) !== Math.ceil(s) && Math.ceil(n) <= 3 && Math.ceil(n) >= 1) ctx.coach.sfx.tick();
      if (n <= 0) { startWork(); return 0; }
      return n;
    });
  }, 200);

  const next = () => {
    const ex = EXERCISES[item.id];
    const c = counter.current;
    if (ex.kind === 'hold') ctx.metrics.addPlank((c as PlankTimer).heldMs / 1000);
    if (idx + 1 >= items.length) {
      if (done.current) return;
      done.current = true;
      ctx.coach.sfx.bell(1);
      ctx.coach.say(`${title} done.`, 'essential');
      onDone({ gassed: anyGassed.current });
      return;
    }
    const ni = idx + 1;
    counter.current = makeCounter(items[ni].id);
    setIdx(ni); setCount(0); setHeld(0); setMsg(null); setCue(null);
    setSetupLeft(SETUP_SEC); setPhase('setup'); framedSince.current = 0;
  };

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    if (paused.current || gassed || done.current) return;
    if (phase === 'setup') {
      // Auto-start early once the framing is good for 3 s.
      if (out.quality.fullBodyOk) { if (!framedSince.current) framedSince.current = out.t; if (out.t - framedSince.current > 3000 && setupLeft > 4) setSetupLeft(3.9); }
      else framedSince.current = 0;
      return;
    }
    if (phase !== 'work' || !out.frame) return;
    const u = counter.current.update(out.frame);
    setCue(u.cue);
    for (const e of u.events) {
      ctx.metrics.addRep(item.id, e.verdict);
      if (e.verdict.status === 'clean') {
        const n = counter.current.clean;
        setCount(n);
        ctx.coach.sfx.tick();
        const left = target - n;
        if (left <= 0) { ctx.coach.say('Done!', 'essential'); setPhase('between'); setTimeout(next, 1800); return; }
        if (left <= 3) ctx.coach.say(`${left} more`, 'essential');
        else if (n % 5 === 0) ctx.coach.say(String(n), 'essential');
        setMsg(null);
      } else if (e.verdict.status === 'flawed') {
        ctx.coach.sfx.bad();
        api.flag(e.verdict.reason ?? 'flawed rep');
        setMsg({ t: `${e.verdict.reason} — doesn’t count`, k: 'bad' });
        ctx.coach.say(`Again. ${e.verdict.reason}.`, 'essential');
      } else setMsg({ t: 'Unclear — not counted', k: 'accent' });
    }
    if (info.kind === 'hold' && u.held !== undefined) {
      setHeld(u.held);
      const whole = Math.floor(u.held);
      if (whole !== Math.floor(held)) {
        const left = target - whole;
        if (left <= 0) { ctx.coach.say('Time! Down.', 'essential'); setPhase('between'); setTimeout(next, 1800); return; }
        if (left === 10 || left === 20 || left <= 3) ctx.coach.say(String(left), 'essential');
      }
      if (u.cue && Math.random() < 0.02) ctx.coach.say(u.cue, 'essential');
    }
  };

  const onGassed = () => {
    if (gassed || done.current) return;
    const done_ = info.kind === 'hold' ? `${Math.floor(held)}/${target}s` : `${counter.current.clean}/${target}`;
    ctx.metrics.addGassed(info.name, done_);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    scale.current *= 0.8;
    anyGassed.current = true;
    setGassed(`Gassed at ${done_} ${info.name.toLowerCase()}`);
  };

  const progress = info.kind === 'hold' ? held / target : count / target;
  return (
    <CameraStage boxing={false} needFullBody onOutput={onOutput} onGassed={onGassed} onPauseChange={(v) => { paused.current = v; }}
      record={ctx.record ? { title: info.name } : null} messages={phase !== 'between'}>
      <div className="hud">
        <div className="hud-top">
          <div className="pill"><div className="lbl">{title} · {idx + 1}/{items.length}</div><div className="big">{info.name}</div></div>
        </div>
        <div className="hud-mid">
          {phase === 'setup' && (
            <div style={{ pointerEvents: 'auto', background: 'rgba(0,0,0,.65)', borderRadius: 20, padding: 20, maxWidth: 640 }}>
              <div className="callout accent" style={{ fontSize: 'min(5vh, 6vw)' }}>Get in position</div>
              <p style={{ fontSize: 'min(3vh, 4.5vw)', fontWeight: 700 }}>{info.placement.replace(/(\d(?:\.\d)?(?:–\d)?) m/g, (_, d) => distance(d, settings.units))}</p>
              <p className="muted small">{info.honesty}</p>
              <div className="huge l">{Math.ceil(setupLeft)}</div>
              <button className="btn primary" onClick={startWork}>Start now</button>
            </div>
          )}
          {phase !== 'setup' && (<>
            <Ring progress={progress} size={Math.min(innerWidth, innerHeight) * 0.55} color="var(--good)"
              label={info.kind === 'hold' ? fmtTime(Math.max(0, target - held)) : `${count}/${target}`} sub={info.kind === 'hold' ? 'hold' : 'clean reps'} />
            {msg && <div className={`callout ${msg.k}`} style={{ marginTop: '2vh', fontSize: 'min(6vh, 7vw)' }}>{msg.t}</div>}
            {cue && !msg && <div className="callout bad" style={{ marginTop: '2vh', fontSize: 'min(6vh, 7vw)' }}>{cue}</div>}
          </>)}
        </div>
        <div className="hud-bot"><button className="btn ghost" onClick={next}>Skip ›</button></div>
      </div>
      {gassed && <Recovery seconds={45} note={gassed} coach={ctx.coach} onDone={() => { setGassed(null); next(); }} />}
    </CameraStage>
  );
}

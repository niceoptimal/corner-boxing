// Guard / stance hold practice: time with guard up (and stance OK when feet are visible).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { allowAutoPause, GetReady, Live, usePauseWhenHidden, useReady, useTick, useTimers, type SessionCtx } from './common';
import { CorrectionCoach } from './coachLines';
import { FormWatch, fromGuard } from './review/report';
import { RingLive } from './ExerciseRunner';
import { fmtTime } from '../ui/components';

export function GuardHoldRunner({ ctx, seconds, label, onDone }: { ctx: SessionCtx; seconds: number; label: string; onDone: (fraction: number) => void }) {
  const { settings } = useStore();
  const left = useRef(seconds);
  const [cue, setCue] = useState<string | null>(null);
  const good = useRef(0), total = useRef(0), lastT = useRef(0);
  const done = useRef(false);
  const paused = useRef(false);
  const watch = useRef<FormWatch>(null as unknown as FormWatch);
  const apiRef = useRef<StageApi | null>(null);
  const cueRef = useRef({ text: null as string | null, since: 0, saidAt: -Infinity });
  const corrections = useMemo(() => new CorrectionCoach(settings.verbosity, settings.stance), [settings.verbosity, settings.stance]);
  const later = useTimers();
  const coach = ctx.coach;
  const ready = useReady(coach, { found: null });
  const frac = () => (total.current ? good.current / total.current : 1);
  usePauseWhenHidden(apiRef, coach, () => !done.current && ready.ok());
  useEffect(() => { coach.say(`${label}. ${seconds} seconds, starting when you’re in place.`, 'essential'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useTick((dt) => {
    if (paused.current || done.current || !ready.ok()) return;
    const was = Math.ceil(left.current);
    left.current = Math.max(0, left.current - dt / 1000);
    const s = Math.ceil(left.current);
    if (s !== was) {
      if (s === Math.round(seconds / 2) && s > 8) coach.say('Halfway. Keep them up.', 'normal');
      else if (s === 10 && seconds > 25) coach.say('Ten seconds.', 'normal');
      else if (s <= 3 && s >= 1) coach.count(s);
    }
    if (left.current <= 0) {
      done.current = true;
      coach.sfx.bell(1);
      const f = total.current ? good.current / total.current : 0;
      coach.say(`Time. ${Math.round(f * 100)} percent in position.`, 'essential', 'urgent');
      later(() => onDone(f), 400);
    }
  });
  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    allowAutoPause(api, ready.ok() && !done.current);
    const dt = lastT.current ? Math.min(200, out.t - lastT.current) : 0;
    lastT.current = out.t;
    if (done.current || paused.current) return;
    if (!ready.ok()) { if (ready.feed(out) === 'found') { coach.sfx.go(); coach.say('Hands up. Hold it.', 'essential'); } return; }
    if (!out.form) return; // not visible this frame: neither good nor bad
    total.current += dt;
    watch.current ??= new FormWatch(api.tracker.opts.calib);
    api.mistake(watch.current.feed(out));
    const f = out.form;
    const ok = f.guardUp && f.chin !== 'up' && (f.stanceWidth === 'ok' || f.stanceWidth === 'unknown') && f.leadFootForward !== false;
    if (ok) good.current += dt;
    const text = ok ? null : f.cue;
    const c = cueRef.current;
    if (text !== c.text) { c.text = text; c.since = out.t; setCue(text); }
    if (out.guardDropped) {
      api.mistake(fromGuard(out, api.tracker));
      coach.sfx.warn();
      const say = corrections.onGuardDrop(f.cue, out.t);
      if (say) { c.saidAt = out.t; coach.say(say, 'essential'); }
    } else if (text && out.t - c.since > 1200 && out.t - c.saidAt > 6000) { c.saidAt = out.t; coach.say(`${text.replace(/[.!]$/, '')}.`, 'essential'); }
  };
  const size = Math.min(innerWidth * 0.84, innerHeight * 0.48);
  return (
    <CameraStage boxing review={{ metrics: ctx.metrics.m, title: label }} record={ctx.record ? { title: label } : null} onOutput={onOutput} gassedButton={false} apiRef={apiRef} onPauseChange={(v) => { paused.current = v; if (!v) ready.hold(); }}>
      <div className="hud">
        <div className="s-top"><div className="s-sub">{label}</div></div>
        <div className="hud-mid">
          {ready.waiting ? <GetReady ready={ready} /> : (<>
            <div className="s-ringbox">
              <RingLive get={() => 1 - left.current / seconds} size={size} color={cue ? 'var(--bad)' : 'var(--good)'} />
              <div className="in"><Live className="s-count" get={() => fmtTime(left.current)} /><Live className="s-sub" get={() => `${Math.round(frac() * 100)}% good`} /></div>
            </div>
            {cue && <div key={cue} className="s-fb bad" style={{ marginTop: 16 }}>{cue}</div>}
          </>)}
        </div>
      </div>
    </CameraStage>
  );
}

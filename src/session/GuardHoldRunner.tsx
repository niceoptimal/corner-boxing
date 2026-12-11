// Guard / stance hold practice: time with guard up (and stance OK when feet are visible).
import { useRef, useState } from 'react';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage } from './CameraStage';
import { useInterval, type SessionCtx } from './common';
import { Ring, fmtTime } from '../ui/components';

export function GuardHoldRunner({ ctx, seconds, label, onDone }: { ctx: SessionCtx; seconds: number; label: string; onDone: (fraction: number) => void }) {
  const [left, setLeft] = useState(seconds);
  const [cue, setCue] = useState<string | null>(null);
  const good = useRef(0), total = useRef(0), lastT = useRef(0);
  const [frac, setFrac] = useState(1);
  const done = useRef(false);
  const said = useRef(false);
  if (!said.current) { said.current = true; setTimeout(() => ctx.coach.say(`${label}. ${seconds} seconds.`, 'essential'), 50); }
  useInterval((dt) => {
    setLeft((l) => {
      const n = l - dt / 1000;
      if (n <= 0 && !done.current) { done.current = true; ctx.coach.sfx.bell(1); setTimeout(() => onDone(total.current ? good.current / total.current : 0), 0); }
      return Math.max(0, n);
    });
  }, 200);
  const onOutput = (out: TrackerOutput) => {
    const dt = lastT.current ? Math.min(200, out.t - lastT.current) : 0;
    lastT.current = out.t;
    if (done.current) return;
    total.current += dt;
    const f = out.form;
    const ok = !!f && f.guardUp && f.chin !== 'up' && (f.stanceWidth === 'ok' || f.stanceWidth === 'unknown') && f.leadFootForward !== false;
    if (ok) good.current += dt;
    if (out.guardDropped) { ctx.coach.sfx.warn(); ctx.coach.say(f?.cue ?? 'Hands up', 'essential'); }
    setCue(ok ? null : f?.cue ?? null);
    setFrac(total.current ? good.current / total.current : 1);
  };
  return (
    <CameraStage boxing onOutput={onOutput} gassedButton={false}>
      <div className="hud">
        <div className="hud-top"><div className="pill"><div className="lbl">Hold</div><div className="big">{label}</div></div></div>
        <div className="hud-mid">
          <Ring progress={1 - left / seconds} size={Math.min(innerWidth, innerHeight) * 0.5} color={frac >= 0.8 ? 'var(--good)' : 'var(--bad)'} label={fmtTime(left)} sub={`${Math.round(frac * 100)}% good`} />
          {cue && <div className="callout bad" style={{ marginTop: 16 }}>{cue}</div>}
        </div>
      </div>
    </CameraStage>
  );
}

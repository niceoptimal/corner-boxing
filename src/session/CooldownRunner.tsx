// Voice-guided cool-down and stretch. Untracked (honest: the camera can't judge stretches).
import { useEffect, useRef, useState } from 'react';
import type { SessionCtx } from './common';
import { useInterval } from './common';
import { Ring, fmtTime } from '../ui/components';
import { unlockAudio } from '../lib/sfx';

export function CooldownRunner({ ctx, stretches, onDone }: { ctx: SessionCtx; stretches: { name: string; seconds: number; cue: string }[]; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [left, setLeft] = useState(stretches[0]?.seconds ?? 0);
  const done = useRef(false);
  const s = stretches[i];
  useEffect(() => { unlockAudio(); }, []);
  useEffect(() => { if (s) { ctx.coach.sfx.beep(); ctx.coach.say(`${s.name}. ${s.cue}`, 'essential'); } }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  const advance = () => {
    if (i + 1 >= stretches.length) { if (!done.current) { done.current = true; ctx.coach.say('All done. Great session.', 'essential'); onDone(); } return; }
    setI(i + 1); setLeft(stretches[i + 1].seconds);
  };
  useInterval((dt) => {
    setLeft((l) => {
      const n = l - dt / 1000;
      if (Math.ceil(n) === Math.round(s.seconds / 2) && Math.ceil(l) !== Math.ceil(n) && /Switch/.test(s.cue)) ctx.coach.say('Switch sides.', 'essential');
      if (n <= 0) { setTimeout(advance, 0); return 0; }
      return n;
    });
  }, 200, !!s);
  if (!s) return null;
  return (
    <div className="stage" style={{ background: 'radial-gradient(circle at 50% 30%, #102a1a, var(--bg) 70%)' }}>
      <div className="hud">
        <div className="hud-top"><div className="pill"><div className="lbl">Cool-down · {i + 1}/{stretches.length}</div><div className="big">{s.name}</div></div></div>
        <div className="hud-mid">
          <Ring progress={left / s.seconds} size={Math.min(innerWidth, innerHeight) * 0.5} color="var(--good)" label={fmtTime(left)} />
          <div className="callout" style={{ fontSize: 'min(4.5vh, 6vw)', marginTop: 20, maxWidth: '90%' }}>{s.cue}</div>
        </div>
        <div className="hud-bot"><span className="muted small">Stretches aren’t tracked by the camera.</span><button className="btn" onClick={advance}>Next ›</button></div>
      </div>
    </div>
  );
}

// Voice-guided cool-down and stretch. Untracked (honest: the camera can't judge stretches).
import { useEffect, useRef, useState } from 'react';
import { Live, useTick, type SessionCtx } from './common';
import { RingLive } from './ExerciseRunner';
import { fmtTime } from '../ui/components';
import { unlockAudio } from '../lib/sfx';
import { stretchId } from '../three/stretches';
import { StretchView, type StretchNow } from './StretchView';

const BOX = ['Breathe in', 'Hold', 'Breathe out', 'Hold'];
const BOX_INTRO = 8; // seconds to hear the explanation first

export function CooldownRunner({ ctx, stretches, onDone }: { ctx: SessionCtx; stretches: { name: string; seconds: number; cue: string }[]; onDone: () => void }) {
  const [i, setI] = useState(0);
  const left = useRef(stretches[0]?.seconds ?? 0);
  const done = useRef(false);
  const s = stretches[i];
  const box = /box breathing/i.test(s?.name ?? '');
  /** which side of the box we're on, or -1 */
  const side = () => { const t = s.seconds - left.current - BOX_INTRO; return box && t >= 0 && left.current > 0.5 ? Math.floor(t / 4) % 4 : -1; };
  const lastSide = useRef(-1);
  const [sideUi, setSideUi] = useState(-1);
  const coach = ctx.coach;
  const [no3d, setNo3d] = useState(false);
  const sides = /switch|both sides/i.test(s?.cue ?? ''), id = stretchId(s?.name ?? '');
  /** where the fighter is in it; with box breathing his chest follows the count */
  const now = (): StretchNow => {
    const t = s.seconds - left.current, b = side(), k = ((t - BOX_INTRO) % 4) / 4;
    return { id: id!, t, seconds: s.seconds, sides, breath: b < 0 ? undefined : b === 0 ? k : b === 1 ? 1 : b === 2 ? 1 - k : 0 };
  };
  useEffect(() => { unlockAudio(); if (!s) { onDone(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!s) return;
    lastSide.current = -1; setSideUi(-1);
    coach.sfx.beep();
    coach.say(`${i === 0 ? 'Cool down. ' : ''}${s.name}. ${s.cue}`, 'essential');
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  const advance = () => {
    if (done.current) return;
    if (i + 1 >= stretches.length) { done.current = true; if (!ctx.last) coach.say('All done. Great session.', 'essential', 'urgent'); onDone(); return; }
    left.current = stretches[i + 1].seconds;
    setI(i + 1);
  };
  useTick((dt) => {
    if (!s || done.current) return;
    const was = Math.ceil(left.current);
    left.current -= dt / 1000;
    const n = Math.ceil(left.current);
    if (n !== was && n === Math.round(s.seconds / 2) && sides) { coach.sfx.beep(); coach.say('Switch sides.', 'essential', 'urgent'); }
    const b = side();
    if (b !== lastSide.current && !(b >= 0 && left.current < 3.2)) { lastSide.current = b; setSideUi(b); if (b >= 0) coach.say(`${BOX[b]}.`, 'essential', 'urgent'); }
    if (left.current <= 0) advance();
  });
  if (!s) return null;
  const show = !!id && !no3d;
  const size = Math.min(innerWidth * 0.8, innerHeight * 0.55);
  return (
    <div className="stage" style={{ background: 'radial-gradient(circle at 50% 30%, #102a1a, var(--bg) 70%)' }}>
      <div className="hud">
        <div className="s-top"><div><div className="s-lbl">Cool-down {i + 1}/{stretches.length}</div><div className="s-sub" style={{ marginTop: 6 }}>{s.name}</div></div>
          {show && <div className="r"><Live className="s-clock" get={() => fmtTime(left.current)} /></div>}</div>
        <div className="hud-mid">
          {show ? <><StretchView get={now} onFail={() => setNo3d(true)} /></> : <div className="s-ringbox"><RingLive key={i} get={() => left.current / s.seconds} size={size} /><div className="in"><Live className="s-count" get={() => fmtTime(left.current)} /></div></div>}
          {sideUi >= 0 ? <div key={sideUi} className="s-fb good" style={{ marginTop: 20 }}>{BOX[sideUi]}</div> : <div className="s-note" style={{ marginTop: 20 }}>{s.cue}</div>}
        </div>
        <div className="hud-bot"><span className="muted small" style={{ maxWidth: 130 }}>The camera doesn’t check stretches.</span><button className="btn" onClick={advance}>Next ›</button></div>
      </div>
    </div>
  );
}

// "Tap to start": unlocks audio + speech (iOS requires a user gesture) and the wake lock.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { sessionAudio, unlockAudio } from '../lib/sfx';
import { silentHint } from '../lib/native';
import { voice } from '../lib/speech';
import { holdAwake } from '../lib/wakeLock';

// Every tap unlocks audio/speech (iOS only allows that inside a gesture). If the user just tapped
// to get here (a Start button), there's no need for a second "tap to start". Walking back into
// place is handled by the session itself: nothing counts until the camera sees you (ReadyGate).
let lastTap = -Infinity;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerup', () => { lastTap = performance.now(); unlockAudio(); voice.unlock(); }, { capture: true, passive: true });
}

export function StartGate({ title, sub, children, onCancel, onStart }: { title: string; sub?: ReactNode; children: ReactNode; onCancel?: () => void; onStart?: () => void }) {
  const [started, setStarted] = useState(() => performance.now() - lastTap < 1500);
  const cb = useRef(onStart); cb.current = onStart;
  useEffect(() => {
    if (!started) return;
    sessionAudio();
    cb.current?.();
    return holdAwake();
  }, [started]);
  if (started) return <>{children}</>;
  return (
    <div className="stage">
      <button className="tap-start" onClick={() => { voice.unlock(); unlockAudio(); setStarted(true); }}>
        <div className="eyebrow accent" style={{ fontSize: 13 }}>Ready when you are</div>
        <div className="huge m" style={{ fontSize: 'min(7vh, 10vw)', textTransform: 'uppercase', marginTop: -8 }}>{title}</div>
        <div className="go"><span>Tap to<br />start</span></div>
        <div className="muted" style={{ maxWidth: 520 }}>{sub ?? 'Prop the phone up 2–3 m away, screen facing you. Sound on.'}{silentHint && <><br /><b>{silentHint}</b></>}</div>
      </button>
      {onCancel && <button className="back" aria-label="Back" style={{ position: 'absolute', zIndex: 21, top: 'calc(var(--sat) + 12px)', left: 16 }} onClick={onCancel}><ChevronLeft size={22} /></button>}
    </div>
  );
}

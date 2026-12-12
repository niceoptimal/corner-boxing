// "Tap to start": unlocks audio + speech (iOS requires a user gesture) and the wake lock.
import { useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { unlockAudio } from '../lib/sfx';
import { voice } from '../lib/speech';
import { keepAwake } from '../lib/wakeLock';

export function StartGate({ title, sub, children, onCancel }: { title: string; sub?: ReactNode; children: ReactNode; onCancel?: () => void }) {
  const [started, setStarted] = useState(false);
  if (started) return <>{children}</>;
  return (
    <div className="stage">
      <button className="tap-start" onClick={async () => { await unlockAudio(); voice.unlock(); keepAwake(true); setStarted(true); }}>
        <div className="eyebrow accent" style={{ fontSize: 13 }}>Ready when you are</div>
        <div className="huge m" style={{ fontSize: 'min(7vh, 10vw)', textTransform: 'uppercase', marginTop: -8 }}>{title}</div>
        <div className="go"><span>Tap to<br />start</span></div>
        <div className="muted" style={{ maxWidth: 520 }}>{sub ?? 'Prop the phone up 2–3 m away, screen facing you. Sound on.'}</div>
      </button>
      {onCancel && <button className="back" aria-label="Back" style={{ position: 'absolute', zIndex: 21, top: 'calc(var(--sat) + 12px)', left: 16 }} onClick={onCancel}><ChevronLeft size={22} /></button>}
    </div>
  );
}

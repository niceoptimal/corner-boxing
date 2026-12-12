import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useStore } from '../app/store';

/** Swipe in from the left edge to go back, like a native iOS screen. */
function useEdgeSwipe(onBack: () => void) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const handlers = {
    onTouchStart: (e: React.TouchEvent) => { const t = e.touches[0]; start.current = t.clientX < 24 ? { x: t.clientX, y: t.clientY } : null; },
    onTouchMove: (e: React.TouchEvent) => {
      if (!start.current) return;
      const t = e.touches[0], x = t.clientX - start.current.x, y = Math.abs(t.clientY - start.current.y);
      if (y > 40 && x < 30) { start.current = null; setDx(0); return; }
      setDx(Math.max(0, x));
    },
    onTouchEnd: () => { if (start.current && dx > Math.min(120, innerWidth * 0.3)) onBack(); start.current = null; setDx(0); },
  };
  return { dx, handlers };
}

export function Page({ title, children, right, onBack }: { title: string; children: ReactNode; right?: ReactNode; onBack?: () => void }) {
  const { back } = useStore();
  const swipe = useEdgeSwipe(onBack ?? back);
  return (
    <div className="page" {...swipe.handlers} style={swipe.dx ? { transform: `translateX(${swipe.dx * 0.6}px)`, opacity: 1 - Math.min(0.4, swipe.dx / 600) } : undefined}>
      <div className="page-inner">
        <div className="topbar">
          <button className="back" aria-label="Back" onClick={onBack ?? back}><ChevronLeft size={22} strokeWidth={2.25} /></button>
          <h1 className="grow">{title}</h1>
          {right}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button className={`toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

export function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => <button key={String(o.v)} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>)}
    </div>
  );
}

/** Countdown / progress ring used for gestures and timers. */
export function Ring({ progress, size = 220, color = 'var(--accent)', label, sub, stroke = 16 }: { progress: number; size?: number; color?: string; label?: ReactNode; sub?: ReactNode; stroke?: number }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,.15)" strokeWidth={stroke} fill="rgba(0,0,0,.55)" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(1, progress)))} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <div>
          {label && <div className="huge s" style={{ color }}>{label}</div>}
          {sub && <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: Math.max(12, size / 14) }}>{sub}</div>}
        </div>
      </div>
    </div>
  );
}

export function Stat({ v, k }: { v: ReactNode; k: string }) {
  return <div className="stat"><span className="v num">{v}</span><span className="k">{k}</span></div>;
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="empty"><div className="big">{icon}</div><b>{title}</b><div className="small" style={{ marginTop: 6 }}>{children}</div></div>;
}

export function useToast(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 2600); return () => clearTimeout(t); }, [msg]);
  return [msg ? <div className="toast">{msg}</div> : null, setMsg];
}

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
export const fmtTime = (sec: number) => { const s = Math.max(0, Math.ceil(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

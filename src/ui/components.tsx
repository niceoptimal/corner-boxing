import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useStore } from '../app/store';

export function Page({ title, children, right, onBack }: { title: string; children: ReactNode; right?: ReactNode; onBack?: () => void }) {
  const { back } = useStore();
  return (
    <div className="page">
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

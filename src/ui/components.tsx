import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useStore } from '../app/store';
import { reducedMotion, useScreen } from './screen';

/** A menu screen: sticky title bar, scrolling content. `onBack` replaces leaving the screen (also for the edge swipe). */
export function Page({ title, children, right, onBack, footer }: { title: string; children: ReactNode; right?: ReactNode; onBack?: () => void; footer?: ReactNode }) {
  const { back } = useStore();
  const { setBack } = useScreen();
  const fn = useRef(onBack);
  fn.current = onBack;
  const custom = !!onBack;
  useEffect(() => { if (!custom) return; setBack(() => fn.current?.()); return () => setBack(null); }, [custom, setBack]);
  return (
    <div className="page ui">
      <div className="page-inner">
        <header className="topbar">
          <button className="back" aria-label="Back" onClick={onBack ?? back}><ChevronLeft size={22} strokeWidth={2.25} /></button>
          <h1 className="grow">{title}</h1>
          {right}
        </header>
        <main>{children}</main>
        {footer && <div className="sticky-cta">{footer}</div>}
      </div>
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button type="button" className={`toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

/** One choice out of a few. The highlight slides to the chosen option. */
export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label?: string }) {
  const i = options.findIndex((o) => o.v === value);
  const move = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (Math.max(0, i) + d + options.length) % options.length;
    onChange(options[n].v);
    e.currentTarget.querySelectorAll('button')[n].focus();
  };
  return (
    <div className="seg" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} onKeyDown={move}>
      {i >= 0 && <span className="seg-thumb" style={{ width: `calc((100% - 8px) / ${options.length})`, transform: `translateX(${i * 100}%)` }} />}
      {options.map((o, k) => (
        <button type="button" key={String(o.v)} role="radio" aria-checked={o.v === value} tabIndex={k === Math.max(0, i) ? 0 : -1} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  );
}

/** A settings-style row: label and hint on the left, control on the right (or underneath, with `stack`). */
export function Row({ label, hint, children, stack }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; stack?: boolean }) {
  return <div className={`setting ${stack ? 'stacked' : ''}`}><div className="label"><b>{label}</b>{hint && <span>{hint}</span>}</div>{children}</div>;
}

/** Countdown / progress ring used for gestures and timers. */
export function Ring({ progress, size = 220, color = 'var(--accent)', label, sub, stroke = 16 }: { progress: number; size?: number; color?: string; label?: ReactNode; sub?: ReactNode; stroke?: number }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden="true">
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

/** Small ring with a count in it ("3/6"). */
export function MiniRing({ done, total, size = 46, label }: { done: number; total: number; size?: number; label?: string }) {
  const sw = 4, r = (size - sw - 2) / 2, c = 2 * Math.PI * r, k = total ? Math.min(1, done / total) : 0;
  return (
    <div className="progress-ring" style={{ width: size, height: size }} role="img" aria-label={label ?? `${done} of ${total} done`}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--line-2)" strokeWidth={sw} fill="none" />
        {k > 0 && <circle cx={size / 2} cy={size / 2} r={r} stroke={k >= 1 ? 'var(--good)' : 'var(--accent)'} strokeWidth={sw} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - k)} />}
      </svg>
      <span className="num">{done}/{total}</span>
    </div>
  );
}

/** A number that counts up to its value the first time it's seen, and on to every later change. */
export function CountUp({ value, fmt = (v) => String(Math.round(v)) }: { value: number; fmt?: (v: number) => string }) {
  const el = useRef<HTMLSpanElement>(null);
  const from = useRef(0);
  const f = useRef(fmt);
  f.current = fmt;
  useLayoutEffect(() => {
    const a = from.current, node = el.current!;
    from.current = value;
    if (a === value || reducedMotion() || document.hidden) { node.textContent = f.current(value); return; }
    let raf = 0;
    const t0 = performance.now(), ms = 650;
    node.textContent = f.current(a);
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - t0) / ms)), e = 1 - (1 - p) ** 3;
      node.textContent = f.current(p >= 1 ? value : a + (value - a) * e);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // If the page is hidden mid-count, frames stop: make sure the real number is there.
    const t = setTimeout(() => { node.textContent = f.current(value); }, ms + 100);
    return () => { cancelAnimationFrame(raf); clearTimeout(t); };
  }, [value]);
  return <span ref={el} className="num" />;
}

export function Stat({ v, k }: { v: ReactNode; k: string }) {
  return <div className="stat"><span className="v num">{v}</span><span className="k">{k}</span></div>;
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="empty"><div className="big">{icon}</div><b>{title}</b><div className="small">{children}</div></div>;
}

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
export const fmtTime = (sec: number) => { const s = Math.max(0, Math.ceil(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
/** "45 s", "12 min", "1 h 5 min": for amounts of training, not clocks. */
export const fmtDur = (sec: number) => {
  if (sec < 59.5) return `${Math.round(sec)} s`;
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
/** "Today", "Yesterday", "3 days ago", then the date. */
export const fmtAgo = (t: number, now = Date.now()) => {
  const n = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000);
  return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 7 ? `${n} days ago` : fmtDate(t);
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

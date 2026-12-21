// Small SVG charts (no chart library: small bundle, works offline). Drawn at the real pixel size, so
// text stays readable. Touch and drag (or arrow keys) to read any point; vertical swipes still scroll.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';

export interface Point { x: number; y: number; /** what this point is, e.g. "Tue 4 Mar · Pads" */ label: string }

/** Curve that passes through every point without overshooting (monotone cubic). */
export function smoothPath(p: [number, number][]): string {
  if (!p.length) return '';
  const n = p.length, f = (v: number) => Math.round(v * 10) / 10;
  let d = `M${f(p[0][0])},${f(p[0][1])}`;
  if (n === 1) return d;
  const s = Array.from({ length: n - 1 }, (_, i) => (p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  const m = p.map((_, i) => (i === 0 ? s[0] : i === n - 1 ? s[n - 2] : s[i - 1] * s[i] <= 0 ? 0 : (2 * s[i - 1] * s[i]) / (s[i - 1] + s[i])));
  for (let i = 0; i < n - 1; i++) {
    const h = (p[i + 1][0] - p[i][0]) / 3;
    d += `C${f(p[i][0] + h)},${f(p[i][1] + m[i] * h)} ${f(p[i + 1][0] - h)},${f(p[i + 1][1] - m[i + 1] * h)} ${f(p[i + 1][0])},${f(p[i + 1][1])}`;
  }
  return d;
}

/** Round numbers for the axis, e.g. 0 / 100 / 200 rather than 0 / 87 / 174. */
export function niceTicks(lo: number, hi: number, count = 3): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * 0.999; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** The width of whatever the ref is on. It may not be on screen (yet): a chart without points draws only a line of text. */
function useWidth() {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.round(el.clientWidth)));
    setW(Math.round(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, w] as const;
}

/** Touch, mouse and keyboard picking of one index. */
function usePick(n: number, at: (clientX: number, r: DOMRect) => number) {
  const [i, setI] = useState<number | null>(null);
  useEffect(() => setI(null), [n]);
  const clamp = (v: number) => Math.max(0, Math.min(n - 1, v));
  const move = (e: React.PointerEvent) => { if (n) setI(clamp(at(e.clientX, e.currentTarget.getBoundingClientRect()))); };
  return {
    i: i !== null && i < n ? i : null,
    props: {
      tabIndex: 0,
      onPointerDown: move, onPointerMove: move,
      onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') setI(null); },
      onKeyDown: (e: React.KeyboardEvent) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { e.preventDefault(); setI((v) => clamp((v ?? (d > 0 ? -1 : n)) + d)); }
        if (e.key === 'Escape') setI(null);
      },
      onBlur: () => setI(null),
    },
  };
}

function Head({ value, caption, extra }: { value: string; caption: string; extra?: ReactNode }) {
  return <div className="chart-head" aria-live="polite"><span className="chart-now num">{value}</span><span className="chart-cap">{caption}</span>{extra && <span className="chart-extra">{extra}</span>}</div>;
}

/** One measure over time. At rest the header shows the latest value; while touched, the touched one. */
export function LineChart({ points, height = 150, yMin, yMax, minSpan = 0, fmt, name, goal, extra, empty }:
  { points: Point[]; height?: number; yMin?: number; yMax?: number; /** least height of the axis, so tiny wobbles don’t look like cliffs */ minSpan?: number; fmt: (v: number) => string; name: string; goal?: { y: number; label: string }; extra?: ReactNode; empty: ReactNode }) {
  const [box, w] = useWidth();
  const uid = useId().replace(/[^a-z0-9]/gi, '');
  const pl = 38, pr = 12, pt = 12, pb = 22;
  const g = useMemo(() => {
    if (!points.length || !w) return null;
    const ys = points.map((p) => p.y), lo0 = Math.min(...ys, goal?.y ?? Infinity), hi0 = Math.max(...ys, goal?.y ?? -Infinity);
    const pad = Math.max((hi0 - lo0) * 0.15, hi0 * 0.04, (minSpan - (hi0 - lo0)) / 2, 1e-3);
    const ticks = niceTicks(yMin ?? Math.max(0, lo0 - pad), yMax ?? hi0 + pad).filter((t) => yMax === undefined || t <= yMax);
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const X = (i: number) => (points.length === 1 ? (pl + w - pr) / 2 : pl + (i / (points.length - 1)) * (w - pl - pr));
    const Y = (y: number) => pt + (1 - (y - lo) / (hi - lo || 1)) * (height - pt - pb);
    const xy = points.map((p, i) => [X(i), Y(p.y)] as [number, number]);
    return { ticks, Y, xy, d: smoothPath(xy) };
  }, [points, w, height, yMin, yMax, minSpan, goal?.y]);
  const pick = usePick(points.length, (cx, r) => (points.length < 2 ? 0 : Math.round(((cx - r.left - pl) / (r.width - pl - pr)) * (points.length - 1))));
  if (!points.length) return <div className="chart-empty">{empty}</div>;
  const sel = pick.i ?? points.length - 1, cur = points[sel];
  const base = height - pb;
  return (
    <div>
      <Head value={fmt(cur.y)} caption={cur.label} extra={pick.i === null ? extra : undefined} />
      <div ref={box} className="chart-plot" style={{ height }} role="slider" aria-label={`${name}, ${points.length === 1 ? '1 point' : `${points.length} points`}`} aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={sel + 1} aria-valuetext={`${cur.label}: ${fmt(cur.y)}`} {...pick.props}>
        {g && (
          <svg width={w} height={height} aria-hidden="true">
            <defs><linearGradient id={uid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity=".2" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
            {g.ticks.map((t) => <g key={t}><line x1={pl} x2={w - pr} y1={g.Y(t)} y2={g.Y(t)} className="grid-line" /><text x={pl - 8} y={g.Y(t) + 4} textAnchor="end" className="tick">{fmt(t)}</text></g>)}
            {goal && <g><line x1={pl} x2={w - pr} y1={g.Y(goal.y)} y2={g.Y(goal.y)} className="goal-line" /><text x={w - pr} y={g.Y(goal.y) - 5} textAnchor="end" className="tick goal">{goal.label}</text></g>}
            {g.xy.length > 1 && <path d={`${g.d}L${g.xy[g.xy.length - 1][0]},${base}L${g.xy[0][0]},${base}Z`} fill={`url(#${uid})`} />}
            {g.xy.length > 1 && <path d={g.d} className="line" />}
            {points.length <= 14 && g.xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={3} className="dot" />)}
            {pick.i !== null && <line x1={g.xy[sel][0]} x2={g.xy[sel][0]} y1={pt} y2={base} className="cursor" />}
            <circle cx={g.xy[sel][0]} cy={g.xy[sel][1]} r={5.5} className="dot now" />
            <text x={points.length === 1 ? g.xy[0][0] : pl} y={height - 4} textAnchor={points.length === 1 ? 'middle' : 'start'} className="tick">{points[0].label.split(' · ')[0]}</text>
            {points.length > 1 && <text x={w - pr} y={height - 4} textAnchor="end" className="tick">{points[points.length - 1].label.split(' · ')[0]}</text>}
          </svg>
        )}
        <div key={`${points.length}-${points[0].x}`} className="chart-wipe" />
      </div>
      {points.length === 1 && <div className="small muted chart-note">First point. One more and you’ll see the trend.</div>}
    </div>
  );
}

export interface Bar { label: string; value: number; /** short text under the bar; empty = none */ tick: string }

export function BarChart({ bars, height = 140, fmt, name, goal, extra, empty, current }:
  { bars: Bar[]; height?: number; fmt: (v: number) => string; name: string; goal?: { y: number; label: string }; extra?: ReactNode; empty: ReactNode; /** index shown at rest (default: last) */ current?: number }) {
  const n = bars.length;
  const pick = usePick(n, (cx, r) => Math.floor(((cx - r.left) / r.width) * n));
  if (!bars.some((b) => b.value > 0)) return <div className="chart-empty">{empty}</div>;
  const max = Math.max(...bars.map((b) => b.value), goal?.y ?? 0);
  const sel = pick.i ?? current ?? n - 1, cur = bars[sel];
  return (
    <div>
      <Head value={fmt(cur.value)} caption={cur.label} extra={pick.i === null ? extra : undefined} />
      <div className="bars" style={{ height }} role="slider" aria-label={`${name}, ${n} bars`} aria-valuemin={1} aria-valuemax={n} aria-valuenow={sel + 1} aria-valuetext={`${cur.label}: ${fmt(cur.value)}`} {...pick.props}>
        {goal && <div className="bar-goal" style={{ bottom: `calc(20px + (100% - 24px) * ${goal.y / max})` }}><span>{goal.label}</span></div>}
        {bars.map((b, i) => (
          <div key={i} className={`bar-col ${i === sel ? 'on' : ''}`}>
            <div className="bar-track"><div className="bar-fill" style={{ height: b.value ? `max(4px, ${(b.value / max) * 100}%)` : 2, animationDelay: `${Math.min(300, i * 22)}ms` }} data-empty={b.value ? undefined : ''} /></div>
            <span className="bar-l">{b.tick}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tiny trend line next to a label. Decoration: the numbers beside it carry the meaning. */
export function Spark({ ys: all, good }: { ys: number[]; good: boolean }) {
  if (all.length < 2) return null;
  // At this size more than a dozen points is just noise: average them into 12.
  const n = Math.min(12, all.length), ys = Array.from({ length: n }, (_, i) => { const part = all.slice(Math.floor((i * all.length) / n), Math.floor(((i + 1) * all.length) / n)); return part.reduce((a, b) => a + b, 0) / part.length; });
  const W = 84, H = 32, hi = Math.max(...ys), lo = Math.min(...ys);
  const p = ys.map((y, i) => [3 + (i / (ys.length - 1)) * (W - 9), 4 + (1 - (hi === lo ? 0.5 : (y - lo) / (hi - lo))) * (H - 8)] as [number, number]);
  const c = good ? 'var(--good)' : 'var(--bad)', e = p[p.length - 1];
  return <svg width={W} height={H} aria-hidden="true" style={{ flex: 'none' }}><path d={smoothPath(p)} fill="none" stroke={c} strokeWidth={2} strokeLinecap="round" /><circle cx={e[0]} cy={e[1]} r={3.5} fill={c} /></svg>;
}

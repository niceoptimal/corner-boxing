// Small SVG charts (no chart library: small bundle, works offline).
import { useId } from 'react';

export interface Series { name: string; color: string; points: { x: number; y: number }[] }

/** Smooth path through points (monotone-ish Catmull-Rom → cubic Bézier). */
function smoothPath(pts: [number, number][]): string {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const t = 0.18;
    const c1 = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];
    const c2 = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}

export function LineChart({ series, height = 170, yMax, yMin = 0, yFmt = (v: number) => String(Math.round(v)), empty = 'Not enough data yet', area = true, axis = true }:
  { series: Series[]; height?: number; yMax?: number; yMin?: number; yFmt?: (v: number) => string; empty?: string; area?: boolean; axis?: boolean }) {
  const uid = useId().replace(/:/g, '');
  series = series.filter((s) => s.points.length >= 2);
  const all = series.flatMap((s) => s.points);
  if (!series.length) return empty ? <div className="chart-empty">{empty}</div> : null;
  const W = 600, H = height, pl = axis ? 44 : 4, pr = 8, pt = 10, pb = axis ? 16 : 6;
  const xs = all.map((p) => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1;
  const hi = yMax ?? (Math.max(...all.map((p) => p.y)) * 1.15 || 1);
  const X = (x: number) => pl + ((x - x0) / (x1 - x0 || 1)) * (W - pl - pr);
  const Y = (y: number) => pt + (1 - (y - yMin) / (hi - yMin || 1)) * (H - pt - pb);
  const ticks = [yMin, (yMin + hi) / 2, hi];
  const single = series.length === 1;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          {series.map((s, i) => (
            <linearGradient key={i} id={`g${uid}${i}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={s.color} stopOpacity=".28" /><stop offset="1" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {axis && ticks.map((t, i) => (
          <g key={i}>
            <line x1={pl} x2={W - pr} y1={Y(t)} y2={Y(t)} stroke="rgba(255,255,255,.07)" strokeDasharray={i === 0 ? undefined : '3 5'} />
            <text x={pl - 8} y={Y(t) + 4} fill="#8b8b94" fontSize="13" textAnchor="end" fontFamily="Inter, sans-serif">{yFmt(t)}</text>
          </g>
        ))}
        {series.map((s, i) => {
          const pts = s.points.map((p) => [X(p.x), Y(p.y)] as [number, number]);
          const d = smoothPath(pts);
          const last = pts[pts.length - 1];
          return (
            <g key={s.name}>
              {area && single && pts.length > 1 && <path d={`${d} L${last[0]},${Y(yMin)} L${pts[0][0]},${Y(yMin)} Z`} fill={`url(#g${uid}${i})`} />}
              <path d={d} fill="none" stroke={s.color} strokeWidth={single ? 3.5 : 2.5} strokeLinejoin="round" strokeLinecap="round" />
              {last && <><circle cx={last[0]} cy={last[1]} r="7" fill={s.color} opacity=".25" /><circle cx={last[0]} cy={last[1]} r="4" fill={s.color} /></>}
            </g>
          );
        })}
      </svg>
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
    </div>
  );
}

export function BarChart({ bars, height = 150, fmt = (v: number) => String(Math.round(v)) }: { bars: { label: string; value: number; color?: string }[]; height?: number; fmt?: (v: number) => string }) {
  if (!bars.length || bars.every((b) => !b.value)) return <div className="chart-empty">Not enough data yet</div>;
  const max = Math.max(...bars.map((b) => b.value)) || 1;
  return (
    <div className="bars" style={{ height }}>
      {bars.map((b, i) => {
        const lastOne = i === bars.length - 1;
        return (
          <div key={i} className="bar-col">
            <span className="bar-v num" style={{ opacity: lastOne ? 1 : 0.7 }}>{b.value ? fmt(b.value) : ''}</span>
            <div className="bar-fill" style={{ height: `${(b.value / max) * 72}%`, minHeight: b.value ? 4 : 0, background: b.color ?? 'var(--accent)', opacity: lastOne ? 1 : 0.45 }} />
            <span className="bar-l">{b.label}</span>
          </div>
        );
      })}
    </div>
  );
}

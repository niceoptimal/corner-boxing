// Minimal SVG charts (no chart library: small bundle, works offline).
export interface Series { name: string; color: string; points: { x: number; y: number }[] }

export function LineChart({ series, height = 160, yMax, yMin = 0, yFmt = (v: number) => String(Math.round(v)), empty = 'Not enough data yet' }:
  { series: Series[]; height?: number; yMax?: number; yMin?: number; yFmt?: (v: number) => string; empty?: string }) {
  const all = series.flatMap((s) => s.points);
  if (all.length < 2) return <div className="muted small" style={{ padding: '24px 0', textAlign: 'center' }}>{empty}</div>;
  const W = 600, H = height, pl = 40, pr = 10, pt = 10, pb = 22;
  const xs = all.map((p) => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1;
  const hi = yMax ?? (Math.max(...all.map((p) => p.y)) * 1.1 || 1);
  const X = (x: number) => pl + ((x - x0) / (x1 - x0 || 1)) * (W - pl - pr);
  const Y = (y: number) => pt + (1 - (y - yMin) / (hi - yMin || 1)) * (H - pt - pb);
  const ticks = [yMin, (yMin + hi) / 2, hi];
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pl} x2={W - pr} y1={Y(t)} y2={Y(t)} stroke="#2a2a31" />
            <text x={pl - 6} y={Y(t) + 4} fill="#8d8d96" fontSize="12" textAnchor="end">{yFmt(t)}</text>
          </g>
        ))}
        {series.map((s) => (
          <g key={s.name}>
            <polyline fill="none" stroke={s.color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"
              points={s.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')} />
            {s.points.map((p, i) => <circle key={i} cx={X(p.x)} cy={Y(p.y)} r="3.5" fill={s.color} />)}
          </g>
        ))}
      </svg>
      {series.length > 1 && (
        <div className="row wrap small" style={{ gap: 12, marginTop: 6 }}>
          {series.map((s) => <span key={s.name} className="row" style={{ gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: s.color, display: 'inline-block' }} />{s.name}</span>)}
        </div>
      )}
    </div>
  );
}

export function BarChart({ bars, height = 150, fmt = (v: number) => String(Math.round(v)) }: { bars: { label: string; value: number; color?: string }[]; height?: number; fmt?: (v: number) => string }) {
  if (!bars.length || bars.every((b) => !b.value)) return <div className="muted small" style={{ padding: '24px 0', textAlign: 'center' }}>Not enough data yet</div>;
  const max = Math.max(...bars.map((b) => b.value)) || 1;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height }}>
      {bars.map((b, i) => (
        <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end' }}>
          <span className="small num" style={{ fontWeight: 700 }}>{b.value ? fmt(b.value) : ''}</span>
          <div style={{ width: '100%', height: `${(b.value / max) * 75}%`, minHeight: b.value ? 3 : 0, background: b.color ?? 'var(--accent)', borderRadius: 6 }} />
          <span className="small muted" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>{b.label}</span>
        </div>
      ))}
    </div>
  );
}

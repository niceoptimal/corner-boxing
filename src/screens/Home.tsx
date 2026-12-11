import { useStore } from '../app/store';
import { useCoachData } from './useCoachData';
import { streak } from '../data/progress';
import { Stat } from '../ui/components';

export function Home() {
  const { go, settings, calib } = useStore();
  const data = useCoachData();
  const st = streak(data.sessions.map((s) => s.date));
  const lastWeek = data.sessions.filter((s) => s.date > Date.now() - 7 * 86_400_000).length;
  const tiles: { r: Parameters<typeof go>[0]; t: string; d: string; icon: string; feature?: boolean }[] = [
    { r: { name: 'pads' }, t: 'Virtual pads', d: 'Coach calls combos, throws back. Slip, roll, fire.', icon: '◎', feature: true },
    { r: { name: 'shadow' }, t: 'Shadowboxing', d: 'Free rounds with live counts', icon: '◐' },
    { r: { name: 'timer' }, t: 'Round timer', d: 'Bell, rest, 10 s warning', icon: '◷' },
    { r: { name: 'lessons' }, t: 'Lessons', d: 'Curriculum & defence', icon: '▤' },
    { r: { name: 'conditioning' }, t: 'Conditioning', d: 'Tracked reps, redo rule', icon: '▲' },
    { r: { name: 'progress' }, t: 'Progress', d: 'Charts, weak points, PRs', icon: '↗' },
    { r: { name: 'recordings' }, t: 'Recordings', d: 'Playback with flags', icon: '●' },
  ];
  return (
    <div className="page">
      <div className="page-inner">
        <div className="row" style={{ marginBottom: 16 }}>
          <div className="grow">
            <div style={{ fontFamily: 'var(--display)', fontWeight: 900, fontStyle: 'italic', fontSize: 30, letterSpacing: '-0.03em' }}>CORNER<span style={{ color: 'var(--accent)' }}>.</span></div>
            <div className="muted small">{settings.stance === 'orthodox' ? 'Orthodox' : 'Southpaw'} · level {data.difficulty.level.toFixed(1)}</div>
          </div>
          <button className="icon-btn" aria-label="Settings" onClick={() => go({ name: 'settings' })}>⚙</button>
        </div>
        {!calib && (
          <button className="card" style={{ width: '100%', textAlign: 'left', borderColor: 'var(--warn)', marginBottom: 12, cursor: 'pointer' }} onClick={() => go({ name: 'calibrate' })}>
            <b style={{ color: 'var(--warn)' }}>Not calibrated</b><div className="small muted">Tracking uses generic thresholds until you calibrate (2 min).</div>
          </button>
        )}
        <button className="hero" onClick={() => go({ name: 'today' })}>
          <div className="kicker">Today’s workout · {settings.sessionMinutes} min</div>
          <div className="title">Get in<br />the ring</div>
          <div className="meta">{data.weak.length ? `Focus: ${data.weak[0].label}` : 'Rope · drills · pads · shadow · conditioning · stretch'}</div>
        </button>
        <div className="row" style={{ justifyContent: 'space-around', margin: '18px 0 6px' }}>
          <Stat v={st.current} k="day streak" />
          <Stat v={lastWeek} k="this week" />
          <Stat v={data.sessions.length} k="sessions" />
        </div>
        <div className="grid2" style={{ marginTop: 12 }}>
          {tiles.map((t) => (
            <button key={t.t} className={`tile ${t.feature ? 'feature' : ''}`} onClick={() => go(t.r)}>
              <span className="icon">{t.icon}</span>
              <div><div className="t">{t.t}</div><div className="d">{t.d}</div></div>
            </button>
          ))}
        </div>
        <p className="muted small" style={{ textAlign: 'center', marginTop: 24 }}>All tracking happens on this phone. Nothing is uploaded.</p>
      </div>
    </div>
  );
}

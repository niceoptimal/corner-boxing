import { ArrowRight, Activity, BookOpen, ChevronRight, Crosshair, Dumbbell, Lock, Settings as SettingsIcon, Swords, Timer, TriangleAlert, Video, type LucideIcon } from 'lucide-react';
import { useStore } from '../app/store';
import { useCoachData } from './useCoachData';
import { streak } from '../data/progress';
import { Stat } from '../ui/components';

export function Home() {
  const { go, settings, calib } = useStore();
  const data = useCoachData();
  const st = streak(data.sessions.map((s) => s.date));
  const lastWeek = data.sessions.filter((s) => s.date > Date.now() - 7 * 86_400_000).length;
  const tiles: { r: Parameters<typeof go>[0]; t: string; d: string; icon: LucideIcon; feature?: boolean }[] = [
    { r: { name: 'pads' }, t: 'Virtual pads', d: 'A pad holder calls combos and throws back. Slip, roll, fire.', icon: Crosshair, feature: true },
    { r: { name: 'shadow' }, t: 'Shadowboxing', d: 'Free rounds, live counts', icon: Swords },
    { r: { name: 'lessons' }, t: 'Lessons', d: 'Technique, defence, fixes', icon: BookOpen },
    { r: { name: 'timer' }, t: 'Round timer', d: 'Bell, rest, 10 s warning', icon: Timer },
    { r: { name: 'conditioning' }, t: 'Conditioning', d: 'Tracked reps', icon: Dumbbell },
    { r: { name: 'progress' }, t: 'Progress', d: 'Trends & weak points', icon: Activity },
    { r: { name: 'recordings' }, t: 'Recordings', d: 'Playback with flags', icon: Video },
  ];
  return (
    <div className="page">
      <div className="page-inner">
        <div className="home-head">
          <div className="grow">
            <div className="wordmark">CORNER<i>.</i></div>
            <div className="muted small" style={{ marginTop: 4 }}>{settings.stance === 'orthodox' ? 'Orthodox' : 'Southpaw'} · Level {data.difficulty.level.toFixed(1)}</div>
          </div>
          <button className="back" style={{ width: 44, height: 44 }} aria-label="Settings" onClick={() => go({ name: 'settings' })}><SettingsIcon size={20} /></button>
        </div>
        {!calib && (
          <button className="notice" onClick={() => go({ name: 'calibrate' })}>
            <span className="ic"><TriangleAlert size={18} /></span>
            <span className="grow"><b>Calibrate tracking</b><span className="small muted">Two minutes. Makes punch reading fit your body.</span></span>
            <ChevronRight size={18} className="muted" />
          </button>
        )}
        <button className="hero" onClick={() => go({ name: 'today' })}>
          <span className="rings" />
          <div className="kicker">Today’s workout · {settings.sessionMinutes} min</div>
          <div className="title">Get in<br />the ring</div>
          <div className="meta">{data.weak.length ? `Focus: ${data.weak[0].label}` : 'Rope, drills, pads, shadow, conditioning, stretch'}</div>
          <span className="go"><ArrowRight size={24} strokeWidth={2.5} /></span>
        </button>
        <div className="card stats">
          <Stat v={st.current} k="Day streak" />
          <Stat v={lastWeek} k="This week" />
          <Stat v={data.sessions.length} k="Sessions" />
        </div>
        <div className="grid2">
          {tiles.map(({ r, t, d, icon: Icon, feature }) => (
            <button key={t} className={`tile ${feature ? 'feature' : ''}`} onClick={() => go(r)}>
              <span className="icon-tile"><Icon size={feature ? 26 : 20} strokeWidth={2.1} /></span>
              <div className="grow"><div className="t">{t}</div><div className="d">{d}</div></div>
              <ChevronRight size={18} className="chev" />
            </button>
          ))}
        </div>
        <div className="foot-note"><Lock size={13} /> Tracking runs on this phone. Nothing is uploaded.</div>
      </div>
    </div>
  );
}

import { Activity, BookOpen, Crosshair, Dumbbell, Flame, Gauge, Hand, Medal, Swords, Target, Timer as TimerIcon, TrendingDown, TrendingUp, Trophy, Zap, type LucideIcon } from 'lucide-react';
import { useStore } from '../app/store';
import { avgGuardReturn, cleanPct, totalPunches } from '../engine/metrics';
import { PUNCH_NAME } from '../engine/punchDetector';
import { SKILL_KEYS, SKILL_LABEL } from '../engine/skillModel';
import type { PunchBase } from '../engine/types';
import { personalRecords, streak } from '../data/progress';
import { BarChart, LineChart } from '../ui/charts';
import { Empty, Page, Stat, fmtDate, fmtTime, pct } from '../ui/components';
import { useCoachData } from './useCoachData';

// Distinct, colour-blind-friendlier palette that reads on the dark surface.
const COLORS = ['#ffd400', '#2ee68a', '#6aa8ff', '#ff7ad9', '#ffa52e', '#b99cff'];
const TYPE_ICON: Record<string, LucideIcon> = { workout: Flame, pads: Crosshair, shadow: Swords, lesson: BookOpen, conditioning: Dumbbell, drill: Target };

function ChartCard({ icon: Icon, title, sub, children }: { icon: LucideIcon; title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="card chart-card" style={{ marginBottom: 12 }}>
      <h3><Icon size={16} className="muted" /> {title}</h3>
      <div className="sub">{sub}</div>
      {children}
    </div>
  );
}

export function Progress() {
  const { go } = useStore();
  const d = useCoachData();
  if (d.loaded && !d.sessions.length) return <Page title="Progress"><Empty icon={<Activity size={30} />} title="No sessions yet">Finish a workout and your history, charts and weak points show up here.<div style={{ marginTop: 18 }}><button className="btn primary" onClick={() => go({ name: 'today' })}>Start today’s workout</button></div></Empty></Page>;
  const s = d.sessions;
  const st = streak(s.map((x) => x.date));
  const pr = personalRecords(s);
  const punchSeries = (['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'] as PunchBase[]).map((k, i) => ({
    name: PUNCH_NAME[k], color: COLORS[i],
    points: s.map((x, j) => { const c = cleanPct(x.metrics.punches[k]); return c !== null && x.metrics.punches[k].clean + x.metrics.punches[k].flawed >= 5 ? { x: j, y: c * 100 } : null; }).filter(Boolean) as { x: number; y: number }[],
  })).filter((x) => x.points.length);
  const ret = s.map((x, j) => ({ x: j, y: avgGuardReturn(x.metrics) })).filter((p) => p.y !== null && s[p.x].metrics.guardReturnN >= 5) as { x: number; y: number }[];
  const recent = s.slice(-12);
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'numeric' });
  const volume = recent.map((x) => ({ label: day(x.date), value: totalPunches(x.metrics) }));
  const cond = recent.map((x) => ({ label: day(x.date), value: Object.values(x.metrics.reps).reduce((a, r) => a + (r?.clean ?? 0), 0) }));
  const weakEntries = Object.entries(d.weakHistory).sort((a, b) => Number(!!a[1].resolved) - Number(!!b[1].resolved));
  const prs: { icon: LucideIcon; v: React.ReactNode; k: string }[] = [
    { icon: Zap, v: pr.mostPunches, k: 'Punches in a session' },
    { icon: Target, v: pct(pr.bestClean), k: 'Best clean %' },
    { icon: TimerIcon, v: pr.fastestReturn ? `${(pr.fastestReturn / 1000).toFixed(2)}s` : '—', k: 'Fastest avg return' },
    { icon: Crosshair, v: pct(pr.bestCombo), k: 'Best combo accuracy' },
    { icon: Dumbbell, v: pr.mostPushups, k: 'Clean push-ups' },
    { icon: Hand, v: `${Math.round(pr.longestPlank)}s`, k: 'Longest plank' },
  ];
  return (
    <Page title="Progress">
      <div className="card kpis">
        <Stat v={st.current} k="Streak" /><Stat v={st.best} k="Best" /><Stat v={s.length} k="Sessions" /><Stat v={d.difficulty.level.toFixed(1)} k="Level" />
      </div>

      <div className="section-title"><h2>Weak points</h2></div>
      <div className="card">
        {weakEntries.length === 0 && <div className="muted small">None detected yet. It takes a few sessions of data.</div>}
        {weakEntries.map(([id, h]) => {
          const pts = h.points.map((p, i) => ({ x: i, y: p.rate * 100 }));
          const first = h.points[0]?.rate ?? 0, last = h.points[h.points.length - 1]?.rate ?? 0;
          const better = last <= first;
          return (
            <div key={id} className="weak-row">
              <div className="grow">
                <b style={{ textDecoration: h.resolved ? 'line-through' : undefined }}>{h.label}</b>
                <div className="small" style={{ marginTop: 3 }}>
                  {h.resolved ? <span className="chip good">Fixed</span>
                    : h.points.length > 1 ? <span className={`chip ${better ? 'good' : 'bad'}`}>{better ? <TrendingDown size={12} /> : <TrendingUp size={12} />} {Math.round(first * 100)}% → {Math.round(last * 100)}%</span>
                      : <span className="chip">New</span>}
                </div>
              </div>
              {h.points.length > 1 && <div style={{ width: 110 }}><LineChart series={[{ name: id, color: h.resolved ? '#2ee68a' : '#ff4646', points: pts }]} height={70} yMax={100} axis={false} empty="" /></div>}
            </div>
          );
        })}
      </div>

      <div className="section-title"><h2>Trends</h2></div>
      <ChartCard icon={Target} title="Clean % per punch" sub="Sessions with at least 5 of that punch"><LineChart series={punchSeries} yMax={100} yFmt={(v) => `${Math.round(v)}%`} /></ChartCard>
      <ChartCard icon={Gauge} title="Guard-return time" sub="Lower is better"><LineChart series={[{ name: 'Return', color: '#6aa8ff', points: ret }]} yFmt={(v) => `${(v / 1000).toFixed(2)}s`} /></ChartCard>
      <ChartCard icon={Zap} title="Punch volume" sub="Last 12 sessions"><BarChart bars={volume} /></ChartCard>
      <ChartCard icon={Dumbbell} title="Conditioning reps" sub="Clean reps, last 12 sessions"><BarChart bars={cond.map((c) => ({ ...c, color: 'var(--good)' }))} /></ChartCard>

      <div className="section-title"><h2>Skills</h2></div>
      <div className="card">
        {SKILL_KEYS.map((k) => {
          const r = d.skills[k].rating, has = d.skills[k].n > 0;
          return (
            <div key={k} className="skill-row">
              <span className="small">{SKILL_LABEL[k]}</span>
              <div className="bar"><i style={{ width: `${has ? r : 0}%`, background: r < 45 ? 'var(--bad)' : r < 68 ? 'var(--warn)' : 'var(--good)' }} /></div>
              <span className="num small" style={{ textAlign: 'right', fontWeight: 700 }}>{has ? Math.round(r) : '—'}</span>
            </div>
          );
        })}
      </div>

      <div className="section-title"><h2>Personal records</h2><Trophy size={18} className="muted" /></div>
      <div className="grid2">
        {prs.map(({ icon: Icon, v, k }) => (
          <div key={k} className="card tight pr-tile"><span className="icon-tile"><Icon size={16} /></span><Stat v={v} k={k} /></div>
        ))}
      </div>

      <div className="section-title"><h2>History</h2><Medal size={18} className="muted" /></div>
      <div className="card">
        {[...s].reverse().slice(0, 40).map((x) => {
          const Icon = TYPE_ICON[x.type] ?? Activity;
          const tp = totalPunches(x.metrics);
          return (
            <div key={x.id} className="history-row">
              <span className="icon-tile"><Icon size={17} /></span>
              <div className="grow"><b style={{ fontWeight: 600 }}>{x.title}</b><div className="small muted">{fmtDate(x.date)} · {fmtTime(x.durationSec)}{x.notes.length ? ` · ${x.notes[0]}` : ''}</div></div>
              {tp > 0 && <span className="chip">{tp} · {pct(cleanPct(Object.values(x.metrics.punches).reduce((a, b) => ({ total: a.total + b.total, clean: a.clean + b.clean, flawed: a.flawed + b.flawed, unclear: a.unclear + b.unclear }))))}</span>}
            </div>
          );
        })}
      </div>
    </Page>
  );
}

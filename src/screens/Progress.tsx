import { Activity } from 'lucide-react';
import { useStore } from '../app/store';
import { avgGuardReturn, cleanPct, totalPunches } from '../engine/metrics';
import { PUNCH_NAME } from '../engine/punchDetector';
import { SKILL_KEYS, SKILL_LABEL } from '../engine/skillModel';
import type { PunchBase } from '../engine/types';
import { personalRecords, streak } from '../data/progress';
import { BarChart, LineChart } from '../ui/charts';
import { Empty, Page, Stat, fmtDate, fmtTime, pct } from '../ui/components';
import { useCoachData } from './useCoachData';

const COLORS = ['#ffd400', '#22e07a', '#4db8ff', '#ff6bd6', '#ff9f1a', '#b38cff'];

export function Progress() {
  const { go } = useStore();
  const d = useCoachData();
  if (d.loaded && !d.sessions.length) return <Page title="Progress"><Empty icon={<Activity size={30} />} title="No sessions yet">Finish a workout and your history, charts and weak points show up here.<div style={{ marginTop: 16 }}><button className="btn primary" onClick={() => go({ name: 'today' })}>Start today’s workout</button></div></Empty></Page>;
  const s = d.sessions;
  const st = streak(s.map((x) => x.date));
  const pr = personalRecords(s);
  const punchSeries = (['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'] as PunchBase[]).map((k, i) => ({
    name: PUNCH_NAME[k], color: COLORS[i],
    points: s.map((x, j) => { const c = cleanPct(x.metrics.punches[k]); return c !== null && x.metrics.punches[k].clean + x.metrics.punches[k].flawed >= 5 ? { x: j, y: c * 100 } : null; }).filter(Boolean) as { x: number; y: number }[],
  })).filter((x) => x.points.length);
  const ret = s.map((x, j) => ({ x: j, y: avgGuardReturn(x.metrics) })).filter((p) => p.y !== null && s[p.x].metrics.guardReturnN >= 5) as { x: number; y: number }[];
  const recent = s.slice(-12);
  const volume = recent.map((x) => ({ label: new Date(x.date).toLocaleDateString(undefined, { day: 'numeric', month: 'numeric' }), value: totalPunches(x.metrics) }));
  const cond = recent.map((x) => ({ label: new Date(x.date).toLocaleDateString(undefined, { day: 'numeric', month: 'numeric' }), value: Object.values(x.metrics.reps).reduce((a, r) => a + (r?.clean ?? 0), 0) }));
  const weakEntries = Object.entries(d.weakHistory).sort((a, b) => Number(!!a[1].resolved) - Number(!!b[1].resolved));
  return (
    <Page title="Progress">
      <div className="card row" style={{ justifyContent: 'space-around' }}>
        <Stat v={st.current} k="streak" /><Stat v={st.best} k="best streak" /><Stat v={s.length} k="sessions" /><Stat v={d.difficulty.level.toFixed(1)} k="level" />
      </div>

      <h2>Weak points</h2>
      <div className="card">
        {weakEntries.length === 0 && <div className="muted small">None detected yet — needs a few sessions of data.</div>}
        {weakEntries.map(([id, h]) => {
          const pts = h.points.map((p, i) => ({ x: i, y: p.rate * 100 }));
          const first = h.points[0]?.rate ?? 0, last = h.points[h.points.length - 1]?.rate ?? 0;
          return (
            <div key={id} className="list-item" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <b style={{ textDecoration: h.resolved ? 'line-through' : undefined }}>{h.label}</b>
                <div className="small muted">{h.resolved ? 'Fixed — no longer a weak point' : h.points.length > 1 ? `${Math.round(first * 100)}% → ${Math.round(last * 100)}%` : 'New'}</div>
              </div>
              <div style={{ width: 120 }}><LineChart series={[{ name: id, color: h.resolved ? '#22e07a' : '#ff3b3b', points: pts }]} height={60} yMax={100} yFmt={() => ''} empty="" /></div>
            </div>
          );
        })}
      </div>

      <h2>Clean % per punch</h2>
      <div className="card"><LineChart series={punchSeries} yMax={100} yFmt={(v) => `${Math.round(v)}%`} /></div>
      <h2>Guard-return time</h2>
      <div className="card"><LineChart series={[{ name: 'Return ms', color: '#4db8ff', points: ret }]} yFmt={(v) => `${(v / 1000).toFixed(2)}s`} /></div>
      <h2>Punch volume</h2>
      <div className="card"><BarChart bars={volume} /></div>
      <h2>Conditioning reps (clean)</h2>
      <div className="card"><BarChart bars={cond.map((c) => ({ ...c, color: "#22e07a" }))} /></div>

      <h2>Skills</h2>
      <div className="card">
        {SKILL_KEYS.map((k) => (
          <div key={k} className="row" style={{ padding: '6px 0' }}>
            <span style={{ width: 140 }} className="small">{SKILL_LABEL[k]}</span>
            <div className="bar grow"><i style={{ width: `${d.skills[k].rating}%`, background: d.skills[k].rating < 60 ? 'var(--bad)' : d.skills[k].rating < 75 ? 'var(--warn)' : 'var(--good)' }} /></div>
            <span className="num small" style={{ width: 34, textAlign: 'right' }}>{d.skills[k].n ? Math.round(d.skills[k].rating) : '—'}</span>
          </div>
        ))}
      </div>

      <h2>Personal records</h2>
      <div className="grid2">
        <div className="card tight"><Stat v={pr.mostPunches} k="punches in a session" /></div>
        <div className="card tight"><Stat v={pct(pr.bestClean)} k="best clean %" /></div>
        <div className="card tight"><Stat v={pr.fastestReturn ? `${(pr.fastestReturn / 1000).toFixed(2)}s` : '—'} k="fastest avg return" /></div>
        <div className="card tight"><Stat v={pct(pr.bestCombo)} k="best combo accuracy" /></div>
        <div className="card tight"><Stat v={pr.mostPushups} k="clean push-ups" /></div>
        <div className="card tight"><Stat v={`${Math.round(pr.longestPlank)}s`} k="plank" /></div>
      </div>

      <h2>History</h2>
      <div className="card">
        {[...s].reverse().slice(0, 40).map((x) => (
          <div key={x.id} className="list-item">
            <div className="grow"><b>{x.title}</b><div className="small muted">{fmtDate(x.date)} · {fmtTime(x.durationSec)}{x.notes.length ? ` · ${x.notes[0]}` : ''}</div></div>
            {totalPunches(x.metrics) > 0 && <span className="chip">{totalPunches(x.metrics)} · {pct(cleanPct(Object.values(x.metrics.punches).reduce((a, b) => ({ total: a.total + b.total, clean: a.clean + b.clean, flawed: a.flawed + b.flawed, unclear: a.unclear + b.unclear }))))}</span>}
          </div>
        ))}
      </div>
    </Page>
  );
}

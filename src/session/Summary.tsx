// End-of-session summary.
import { ArrowDownRight, ArrowUpRight, CheckCircle2, Clock, Dumbbell, NotebookPen, Repeat, Trophy } from 'lucide-react';
import type { SessionMetrics } from '../engine/metrics';
import { PUNCH_NAME } from '../engine/punchDetector';
import { avgGuardReturn, cleanPct, overallCleanPct, punchRate, totalPunches } from '../engine/metrics';
import { EXERCISES, type ExerciseId } from '../engine/repCounters';
import type { PunchBase } from '../engine/types';
import { Stat, fmtTime, pct } from '../ui/components';

export function Summary({ title, metrics, durationSec, notes, levelBefore, levelAfter, onClose }: {
  title: string; metrics: SessionMetrics; durationSec: number; notes: string[]; levelBefore?: number; levelAfter?: number; onClose: () => void;
}) {
  const reps = Object.entries(metrics.reps) as [ExerciseId, { clean: number; flawed: number; unclear: number }][];
  const types = (Object.keys(metrics.punches) as PunchBase[]).filter((k) => metrics.punches[k].total > 0);
  const best = types.filter((k) => metrics.punches[k].clean + metrics.punches[k].flawed >= 5)
    .sort((a, b) => (cleanPct(metrics.punches[b]) ?? 0) - (cleanPct(metrics.punches[a]) ?? 0));
  const tp = totalPunches(metrics), clean = overallCleanPct(metrics), ret = avgGuardReturn(metrics), rate = punchRate(metrics);
  const lvlUp = levelAfter !== undefined && levelBefore !== undefined ? Math.sign(Math.round((levelAfter - levelBefore) * 10)) : null;
  return (
    <div className="page">
      <div className="page-inner" style={{ paddingTop: 'calc(var(--sat) + 28px)' }}>
        <div className="summary-hero">
          <span className="trophy"><Trophy size={30} /></span>
          <div className="eyebrow accent">Session complete</div>
          <div className="lesson-title" style={{ margin: '6px 0 12px' }}>{title}</div>
          <div className="row wrap" style={{ justifyContent: 'center', gap: 6 }}>
            <span className="chip"><Clock size={12} /> {fmtTime(durationSec)}</span>
            {metrics.rounds > 0 && <span className="chip"><Repeat size={12} /> {metrics.rounds} round{metrics.rounds === 1 ? '' : 's'}</span>}
            {lvlUp !== null && <span className={`chip ${lvlUp > 0 ? 'good' : lvlUp < 0 ? 'bad' : ''}`}>{lvlUp > 0 ? <ArrowUpRight size={12} /> : lvlUp < 0 ? <ArrowDownRight size={12} /> : null} Level {levelBefore!.toFixed(1)} → {levelAfter!.toFixed(1)}</span>}
          </div>
        </div>

        {tp > 0 && (
          <>
            <div className="card big-stats">
              <div className="hero-stat"><div className="v num">{tp}</div><div className="k">punches</div></div>
              <div className="hero-stat accent"><div className="v num">{pct(clean)}</div><div className="k">clean</div></div>
            </div>
            <div className="card kpis" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginTop: 10 }}>
              <Stat v={metrics.guardDrops} k="Guard drops" />
              <Stat v={ret === null ? '—' : `${(ret / 1000).toFixed(2)}s`} k="Avg return" />
              <Stat v={metrics.combos.total ? pct(metrics.combos.clean / metrics.combos.total) : rate === null ? '—' : Math.round(rate)} k={metrics.combos.total ? 'Combos clean' : 'Per min'} />
            </div>
            <div className="card" style={{ marginTop: 10 }}>
              <div className="eyebrow" style={{ marginBottom: 12 }}>By punch</div>
              {types.map((k) => {
                const c = cleanPct(metrics.punches[k]);
                return (
                  <div key={k} className="skill-row" style={{ gridTemplateColumns: '112px 1fr 84px' }}>
                    <span className="small" style={{ fontWeight: 600, whiteSpace: 'nowrap', textTransform: 'capitalize' }}>{PUNCH_NAME[k]}</span>
                    <div className="bar"><i style={{ width: `${(c ?? 0) * 100}%`, background: c === null ? 'var(--muted)' : c < 0.6 ? 'var(--bad)' : c < 0.75 ? 'var(--warn)' : 'var(--good)' }} /></div>
                    <span className="num small" style={{ textAlign: 'right' }}>{c === null ? <span className="muted" title="Thrown, but not clear enough to grade">n/a</span> : <b>{pct(c)}</b>} <span className="muted">· {metrics.punches[k].total}</span></span>
                  </div>
                );
              })}
              {metrics.unclearPunches > 0 && <div className="small muted" style={{ marginTop: 8 }}>{metrics.unclearPunches} punch{metrics.unclearPunches > 1 ? 'es' : ''} too unclear to judge.</div>}
            </div>
            {best.length > 1 && (
              <div className="grid2" style={{ marginTop: 10 }}>
                <div className="card tight"><div className="eyebrow" style={{ color: 'var(--good)' }}>Best</div><div style={{ fontWeight: 700, marginTop: 4, textTransform: 'capitalize' }}>{PUNCH_NAME[best[0]]}</div><div className="small muted">{pct(cleanPct(metrics.punches[best[0]]))} clean</div></div>
                <div className="card tight"><div className="eyebrow" style={{ color: 'var(--warn)' }}>Needs work</div><div style={{ fontWeight: 700, marginTop: 4, textTransform: 'capitalize' }}>{PUNCH_NAME[best[best.length - 1]]}</div><div className="small muted">{pct(cleanPct(metrics.punches[best[best.length - 1]]))} clean</div></div>
              </div>
            )}
          </>
        )}

        {(reps.length > 0 || metrics.plankSec > 0) && (
          <div className="card" style={{ marginTop: 10 }}>
            <div className="eyebrow row" style={{ marginBottom: 6, gap: 6 }}><Dumbbell size={14} /> Conditioning</div>
            {reps.map(([id, r]) => <div key={id} className="history-row"><b className="grow" style={{ fontWeight: 600 }}>{EXERCISES[id].name}</b><span className="chip good">{r.clean} clean</span>{r.flawed > 0 && <span className="chip bad">{r.flawed} redone</span>}</div>)}
            {metrics.plankSec > 0 && <div className="history-row"><b className="grow" style={{ fontWeight: 600 }}>Plank</b><span className="chip good">{Math.round(metrics.plankSec)} s</span></div>}
          </div>
        )}
        {notes.length > 0 && (
          <div className="card" style={{ marginTop: 10 }}>
            <div className="eyebrow row" style={{ marginBottom: 6, gap: 6 }}><NotebookPen size={14} /> Notes</div>
            {notes.map((n, i) => <div key={i} className="history-row small">{n}</div>)}
          </div>
        )}
        <div className="sticky-cta"><button className="btn primary big block" onClick={onClose}><CheckCircle2 size={20} /> Done</button></div>
      </div>
    </div>
  );
}

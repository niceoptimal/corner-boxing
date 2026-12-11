// End-of-session summary.
import type { SessionMetrics } from '../engine/metrics';
import { PUNCH_NAME } from '../engine/punchDetector';
import { cleanPct, totalPunches } from '../engine/metrics';
import { EXERCISES, type ExerciseId } from '../engine/repCounters';
import type { PunchBase } from '../engine/types';
import { PunchReport } from './common';
import { fmtTime, pct } from '../ui/components';

export function Summary({ title, metrics, durationSec, notes, levelBefore, levelAfter, onClose }: {
  title: string; metrics: SessionMetrics; durationSec: number; notes: string[]; levelBefore?: number; levelAfter?: number; onClose: () => void;
}) {
  const reps = Object.entries(metrics.reps) as [ExerciseId, { clean: number; flawed: number; unclear: number }][];
  const best = (Object.keys(metrics.punches) as PunchBase[]).filter((k) => metrics.punches[k].clean + metrics.punches[k].flawed >= 5)
    .sort((a, b) => (cleanPct(metrics.punches[b]) ?? 0) - (cleanPct(metrics.punches[a]) ?? 0));
  return (
    <div className="page">
      <div className="page-inner stack" style={{ gap: 14 }}>
        <div className="callout accent" style={{ fontSize: 42 }}>{title} done</div>
        <div className="row wrap"><span className="chip">{fmtTime(durationSec)}</span><span className="chip">{metrics.rounds} rounds</span>
          {levelAfter !== undefined && levelBefore !== undefined && <span className={`chip ${levelAfter > levelBefore ? 'good' : levelAfter < levelBefore ? 'bad' : ''}`}>Level {levelBefore.toFixed(1)} → {levelAfter.toFixed(1)}</span>}</div>
        {totalPunches(metrics) > 0 && <div className="card"><PunchReport m={metrics} title="Boxing" /></div>}
        {best.length > 1 && <div className="card tight small">Best: <b>{PUNCH_NAME[best[0]]}</b> ({pct(cleanPct(metrics.punches[best[0]]))} clean). Needs work: <b>{PUNCH_NAME[best[best.length - 1]]}</b> ({pct(cleanPct(metrics.punches[best[best.length - 1]]))}).</div>}
        {reps.length > 0 && (
          <div className="card">
            <h3>Conditioning</h3>
            {reps.map(([id, r]) => <div key={id} className="list-item"><b className="grow">{EXERCISES[id].name}</b><span className="chip good">{r.clean} clean</span>{r.flawed > 0 && <span className="chip bad">{r.flawed} redone</span>}</div>)}
            {metrics.plankSec > 0 && <div className="list-item"><b className="grow">Plank</b><span className="chip good">{Math.round(metrics.plankSec)} s</span></div>}
          </div>
        )}
        {notes.length > 0 && <div className="card"><h3>Notes</h3>{notes.map((n, i) => <div key={i} className="small" style={{ padding: '4px 0' }}>• {n}</div>)}</div>}
        <button className="btn primary big block" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

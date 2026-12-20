// End-of-session summary.
import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, CheckCircle2, Clock, Dumbbell, Flag, NotebookPen, Repeat, Target, Trophy } from 'lucide-react';
import type { SessionMetrics } from '../engine/metrics';
import { PUNCH_NAME } from '../engine/punchDetector';
import { avgGuardReturn, cleanPct, handDrops, overallCleanPct, punchRate, totalPunches } from '../engine/metrics';
import { nextFocus } from '../engine/skillModel';
import { EXERCISES, type ExerciseId } from '../engine/repCounters';
import type { PunchBase } from '../engine/types';
import { Stat, fmtTime, pct } from '../ui/components';
import { cornerOf } from './common';
import { useStore } from '../app/store';
import type { CornerNote } from './cornerMan';
import { MistakeReview, ReviewButton, useMistakes } from './review/entry';
import './session.css';

export function Summary({ title, metrics, durationSec, notes, levelBefore, levelAfter, early = false, saved = true, onClose }: {
  title: string; metrics: SessionMetrics; durationSec: number; notes: string[]; levelBefore?: number; levelAfter?: number; /** ended before the plan was done */ early?: boolean; /** false = too short to keep */ saved?: boolean; onClose: () => void;
}) {
  const reps = Object.entries(metrics.reps) as [ExerciseId, { clean: number; flawed: number; unclear: number }][];
  const types = (Object.keys(metrics.punches) as PunchBase[]).filter((k) => metrics.punches[k].total > 0);
  const best = types.filter((k) => metrics.punches[k].clean + metrics.punches[k].flawed >= 5)
    .sort((a, b) => (cleanPct(metrics.punches[b]) ?? 0) - (cleanPct(metrics.punches[a]) ?? 0));
  const tp = totalPunches(metrics), clean = overallCleanPct(metrics), ret = avgGuardReturn(metrics), rate = punchRate(metrics);
  const lvlUp = levelAfter !== undefined && levelBefore !== undefined ? Math.sign(Math.round((levelAfter - levelBefore) * 10)) : null;
  const focus = nextFocus(metrics);
  const repN = reps.reduce((a, [, r]) => a + r.clean, 0);
  const empty = tp === 0 && repN === 0 && metrics.plankSec < 1 && metrics.head.called === 0;
  const headline = early ? (empty ? 'Stopped early' : 'Ended early, still counts') : 'Session complete';
  const good = bestThing(metrics);
  const { settings } = useStore();
  const source = useMemo(() => ({ metrics }), [metrics]);
  const mistakes = useMistakes(source);
  const [review, setReview] = useState(false);
  const corner = cornerOf(metrics, settings.stance).notes;
  if (review && mistakes) return <MistakeReview moments={mistakes} inSession onClose={() => setReview(false)} />;
  return (
    <div className="page">
      <div className="page-inner" style={{ paddingTop: 'calc(var(--sat) + 28px)' }}>
        <div className="summary-hero">
          <span className="trophy">{early ? <Flag size={30} /> : <Trophy size={30} />}</span>
          <div className="eyebrow accent">{headline}</div>
          <div className="lesson-title" style={{ margin: '6px 0 12px' }}>{title}</div>
          <div className="row wrap" style={{ justifyContent: 'center', gap: 6 }}>
            <span className="chip"><Clock size={12} /> {fmtTime(durationSec)}</span>
            {metrics.rounds > 0 && <span className="chip"><Repeat size={12} /> {metrics.rounds} round{metrics.rounds === 1 ? '' : 's'}</span>}
            {lvlUp !== null && <span className={`chip ${lvlUp > 0 ? 'good' : ''}`}>{lvlUp > 0 ? <ArrowUpRight size={12} /> : lvlUp < 0 ? <ArrowDownRight size={12} /> : null} Level {lvlUp ? `${levelBefore!.toFixed(1)} → ` : ''}{levelAfter!.toFixed(1)}</span>}
          </div>
          {good && <p style={{ margin: '14px 0 0', fontSize: 17, fontWeight: 600 }}>{good}</p>}
          {!saved && <p className="small muted" style={{ margin: '12px 0 0' }}>Not enough recorded to save, so your history and level stay as they were.</p>}
        </div>

        {!empty && <div style={{ marginTop: 10 }}><ReviewButton moments={mistakes} onOpen={() => setReview(true)} /></div>}
        {corner.length > 0 && <CornerStory notes={corner} />}

        {!empty && (
          <div className="card s-focus">
            <div className="eyebrow accent row" style={{ gap: 6 }}><Target size={14} /> Next time</div>
            <h3>{focus.title}</h3>
            <p>{focus.detail}</p>
          </div>
        )}

        {tp > 0 && (
          <>
            <div className="card big-stats" style={{ marginTop: 10 }}>
              <div className="hero-stat"><div className="v num">{tp}</div><div className="k">punches</div></div>
              <div className="hero-stat accent"><div className="v num">{pct(clean)}</div><div className="k">clean</div></div>
            </div>
            <div className="card kpis" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginTop: 10 }}>
              <Stat v={handDrops(metrics)} k="Hand drops" />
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
            {best.length > 1 && (cleanPct(metrics.punches[best[0]]) ?? 0) - (cleanPct(metrics.punches[best[best.length - 1]]) ?? 0) >= 0.1 && (
              <div className="grid2" style={{ marginTop: 10 }}>
                <div className="card tight"><div className="eyebrow" style={{ color: 'var(--good)' }}>Best</div><div style={{ fontWeight: 700, marginTop: 4, textTransform: 'capitalize' }}>{PUNCH_NAME[best[0]]}</div><div className="small muted">{pct(cleanPct(metrics.punches[best[0]]))} clean</div></div>
                <div className="card tight"><div className="eyebrow" style={{ color: 'var(--warn)' }}>Least clean</div><div style={{ fontWeight: 700, marginTop: 4, textTransform: 'capitalize' }}>{PUNCH_NAME[best[best.length - 1]]}</div><div className="small muted">{pct(cleanPct(metrics.punches[best[best.length - 1]]))} clean</div></div>
              </div>
            )}
          </>
        )}

        {(reps.length > 0 || metrics.plankSec > 0) && (
          <div className="card" style={{ marginTop: 10 }}>
            <div className="eyebrow row" style={{ marginBottom: 6, gap: 6 }}><Dumbbell size={14} /> Conditioning</div>
            {reps.map(([id, r]) => <div key={id} className="history-row"><b className="grow" style={{ fontWeight: 600 }}>{EXERCISES[id].name}</b><span className="chip good">{r.clean} {id === 'jumpRope' ? 'jumps' : 'clean'}</span>{r.flawed > 0 && <span className="chip bad">{r.flawed} redone</span>}</div>)}
            {metrics.plankSec > 0 && <div className="history-row"><b className="grow" style={{ fontWeight: 600 }}>Plank</b><span className="chip good">{Math.round(metrics.plankSec)} s</span></div>}
          </div>
        )}
        {metrics.head.called > 0 && (
          <div className="card" style={{ marginTop: 10 }}>
            <div className="history-row"><b className="grow" style={{ fontWeight: 600 }}>Punches dodged</b><span className="chip good">{metrics.head.success} of {metrics.head.called}</span></div>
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

const VERDICT: Record<CornerNote['verdict'], [string, string]> = { first: ['your corner’s first pick', ''], better: ['better', 'good'], same: ['no change', ''], worse: ['worse', 'bad'], unclear: ['too little to tell', ''] };
/** What the corner man had you work on, and how it went round by round. */
function CornerStory({ notes }: { notes: CornerNote[] }) {
  const groups: { key: string; block: string; title: string; notes: CornerNote[] }[] = [];
  for (const n of notes) { const k = `${n.block}|${n.title}`, g = groups.find((x) => x.key === k); if (g) g.notes.push(n); else groups.push({ key: k, block: n.block, title: n.title, notes: [n] }); }
  const blocks = new Set(groups.map((g) => g.block)).size;
  return (
    <div className="card" style={{ marginTop: 10 }}>
      <div className="eyebrow" style={{ marginBottom: 6 }}>From your corner</div>
      {groups.map((g) => {
        const last = g.notes[g.notes.length - 1], [word, tone] = VERDICT[last.verdict];
        return (
          <div key={g.key} className="history-row">
            <span className="grow"><b style={{ fontWeight: 600, display: 'block' }}>{g.title}</b><span className="small muted">{blocks > 1 ? `${g.block}, ` : ''}{g.notes.map((n) => `round ${n.round}: ${n.n}×`).join(', ')}</span></span>
            <span className={`chip ${tone}`}>{g.notes.length === 1 && last.verdict === 'first' ? 'to work on' : word}</span>
          </div>
        );
      })}
    </div>
  );
}

/** One true, specific good thing, or nothing. */
function bestThing(m: SessionMetrics): string | null {
  const clean = overallCleanPct(m), ret = avgGuardReturn(m), tp = totalPunches(m), min = m.activeMs / 60_000;
  if (clean !== null && tp >= 30 && clean >= 0.85) return `${pct(clean)} of your punches were clean. That’s sharp.`;
  if (m.combos.total >= 8 && m.combos.clean / m.combos.total >= 0.75) return `${m.combos.clean} of ${m.combos.total} combos clean. Good timing.`;
  if (min >= 2 && handDrops(m) === 0 && tp >= 20) return 'Your guard never dropped. That wins rounds.';
  if (ret !== null && m.guardReturnN >= 20 && ret < 400) return `Hands back home in ${(ret / 1000).toFixed(2)} s. Quick.`;
  if (m.head.called >= 5 && m.head.success / m.head.called >= 0.8) return `You made him miss ${m.head.success} of ${m.head.called} times.`;
  if (m.gassed.length) return 'You found your limit and eased off in time. That’s smart training.';
  if (tp >= 100) return `${tp} punches thrown. That’s real work.`;
  return null;
}

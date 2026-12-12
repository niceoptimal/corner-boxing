// Shared pieces for session runners: recovery (gassed) screen, round report, session context.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MetricsCollector, avgGuardReturn, cleanPct, overallCleanPct, punchRate, totalPunches, type SessionMetrics } from '../engine/metrics';
import { Coach } from './coach';
import { Ring, Stat, fmtTime, pct } from '../ui/components';
import { PUNCH_NAME } from '../engine/punchDetector';
import type { PunchBase } from '../engine/types';

export interface SessionCtx {
  metrics: MetricsCollector;
  coach: Coach;
  /** 1 = normal; drops to 0.8 (and lower) after "I'm gassed" for the rest of the session */
  intensity: number;
  setIntensity: (v: number) => void;
  level: number;
  record: boolean;
}

export interface BlockResult { gassed: boolean; aborted?: boolean }

export function useInterval(fn: (dtMs: number) => void, ms: number, on = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!on) return;
    let last = performance.now();
    const id = setInterval(() => { const now = performance.now(); ref.current(now - last); last = now; }, ms);
    return () => clearInterval(id);
  }, [ms, on]);
}

/** Recovery period after "I'm gassed": big countdown + breathing cues. */
export function Recovery({ seconds, note, coach, onDone }: { seconds: number; note: string; coach: Coach; onDone: () => void }) {
  const [left, setLeft] = useState(seconds);
  const done = useRef(false);
  useEffect(() => {
    coach.urgent(`Okay. ${note}. Breathe. ${seconds} seconds recovery.`);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useInterval((dt) => {
    setLeft((l) => {
      const n = l - dt / 1000;
      if (Math.ceil(n) !== Math.ceil(l)) {
        const s = Math.ceil(n);
        if (s === Math.round(seconds / 2)) coach.say('In through the nose, out through the mouth.', 'normal');
        if (s === 10) coach.say('Ten seconds.', 'essential');
        if (s <= 3 && s >= 1) coach.sfx.tick();
      }
      if (n <= 0 && !done.current) { done.current = true; setTimeout(onDone, 0); }
      return n;
    });
  }, 200);
  return (
    <div className="overlay-screen solid">
      <div className="eyebrow" style={{ color: 'var(--good)', fontSize: 13 }}>Recovery</div>
      <div className="callout" style={{ fontSize: 'min(7vh, 10vw)', marginTop: -10 }}>Breathe</div>
      <Ring progress={left / seconds} color="var(--good)" size={Math.min(innerWidth, innerHeight) * 0.5} label={fmtTime(left)} sub="breathe" />
      <div style={{ fontSize: 'min(3.5vh, 5vw)', fontWeight: 800 }}>{note}</div>
      <div className="muted" style={{ maxWidth: 420 }}>Logged honestly. Your streak is safe, and intensity is eased for the rest of this session.</div>
      <button className="btn ghost" onClick={() => { done.current = true; onDone(); }}>Skip recovery</button>
    </div>
  );
}

export function PunchReport({ m, title, footer }: { m: SessionMetrics; title: string; footer?: ReactNode }) {
  const rate = punchRate(m);
  const ret = avgGuardReturn(m);
  const types = (Object.keys(m.punches) as PunchBase[]).filter((k) => m.punches[k].total > 0);
  return (
    <div className="report">
      <div className="callout accent" style={{ fontSize: 'min(6vh, 8vw)', marginBottom: 12 }}>{title}</div>
      <div className="grid" style={{ marginBottom: 14 }}>
        <Stat v={totalPunches(m)} k="punches" />
        <Stat v={pct(overallCleanPct(m))} k="clean" />
        <Stat v={m.guardDrops} k="guard drops" />
        <Stat v={ret === null ? '—' : `${(ret / 1000).toFixed(2)}s`} k="avg return" />
        <Stat v={rate === null ? '—' : Math.round(rate)} k="per min" />
        <Stat v={m.combos.total ? pct(m.combos.clean / m.combos.total) : m.head.called ? pct(m.head.success / m.head.called) : '—'} k={m.combos.total ? 'combos clean' : 'defense'} />
      </div>
      {types.length > 0 && (
        <div className="row wrap" style={{ gap: 6 }}>
          {types.map((k) => <span key={k} className="chip">{PUNCH_NAME[k]} {m.punches[k].total} · {pct(cleanPct(m.punches[k]))}</span>)}
          {m.unclearPunches > 0 && <span className="chip">unclear {m.unclearPunches}</span>}
        </div>
      )}
      {footer}
    </div>
  );
}

export function metricsDelta(before: SessionMetrics, after: SessionMetrics): SessionMetrics {
  // shallow per-round report: subtract before from after
  const d = structuredClone(after);
  for (const k of Object.keys(d.punches) as PunchBase[]) for (const f of ['total', 'clean', 'flawed', 'unclear'] as const) d.punches[k][f] -= before.punches[k][f];
  d.unclearPunches -= before.unclearPunches;
  d.guardDrops -= before.guardDrops; d.guardReturnN -= before.guardReturnN; d.guardReturnSumMs -= before.guardReturnSumMs;
  d.activeMs -= before.activeMs; d.combos.total -= before.combos.total; d.combos.clean -= before.combos.clean;
  d.head.called -= before.head.called; d.head.success -= before.head.success;
  return d;
}

// One honest sentence about what got better: this session against the ones before it. Only a clear
// difference with enough behind it counts, otherwise nothing is said. Pure.
import { avgGuardReturn, handDrops, overallCleanPct, totalPunches, type SessionMetrics } from './metrics';

const MIN_BEFORE = 2, MAX_BEFORE = 5, MIN_PUNCHES = 30;

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
/** guard drops per minute of boxing */
const drops = (m: SessionMetrics) => (m.activeMs >= 120_000 && totalPunches(m) >= MIN_PUNCHES ? handDrops(m) / (m.activeMs / 60_000) : null);
const clean = (m: SessionMetrics) => (totalPunches(m) >= MIN_PUNCHES ? overallCleanPct(m) : null);
const back = (m: SessionMetrics) => (m.guardReturnN >= 20 ? avgGuardReturn(m) : null);
const combos = (m: SessionMetrics) => (m.combos.total >= 8 ? m.combos.clean / m.combos.total : null);
const dodged = (m: SessionMetrics) => (m.head.called >= 8 ? m.head.success / m.head.called : null);

const pct = (v: number) => `${Math.round(v * 100)}%`, sec = (v: number) => `${(v / 1000).toFixed(2)} s`;

interface Line { get: (m: SessionMetrics) => number | null; /** how much is clearly better; negative = lower is better */ step: number; text: (now: number, was: number) => string }
const LINES: Line[] = [
  { get: clean, step: 0.06, text: (n, w) => `${pct(n)} of your punches were clean, up from ${pct(w)}.` },
  { get: dodged, step: 0.15, text: (n, w) => `You dodged ${pct(n)} of his punches, up from ${pct(w)}.` },
  { get: combos, step: 0.12, text: (n, w) => `${pct(n)} of your combos were clean, up from ${pct(w)}.` },
  { get: back, step: -40, text: (n, w) => `Your hands were back in ${sec(n)}, before it was ${sec(w)}.` },
  { get: drops, step: -0.7, text: (n, w) => `Your hands dropped ${n.toFixed(1)}× a minute, before it was ${w.toFixed(1)}×.` },
];

/** `before`: earlier sessions, newest first. */
export function betterThanBefore(now: SessionMetrics, before: SessionMetrics[]): string | null {
  let best: { by: number; text: string } | null = null;
  for (const l of LINES) {
    const n = l.get(now), was = before.map(l.get).filter((v): v is number => v !== null).slice(0, MAX_BEFORE);
    if (n === null || was.length < MIN_BEFORE) continue;
    const w = mean(was), by = (n - w) / l.step;
    if (by >= 1 && (!best || by > best.by)) best = { by, text: l.text(n, w) };
  }
  return best?.text ?? null;
}

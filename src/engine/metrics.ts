// Per-session metrics collection.
import type { ExerciseId } from './repCounters';
import type { FlawCode, PunchBase, PunchEvent, RepVerdict } from './types';

export interface PunchStat { total: number; clean: number; flawed: number; unclear: number }
export interface SessionMetrics {
  punches: Record<PunchBase, PunchStat>;
  unclearPunches: number;
  body: PunchStat;
  /** key `${base}:${code}` -> count */
  flaws: Record<string, number>;
  guardReturnSumMs: number;
  guardReturnN: number;
  guardDrops: number;
  activeMs: number;
  combos: { total: number; clean: number };
  head: { called: number; success: number };
  reps: Partial<Record<ExerciseId, { clean: number; flawed: number; unclear: number }>>;
  plankSec: number;
  rounds: number;
  stanceOkFrames: number;
  stanceFrames: number;
  gassed: { block: string; at: string; t: number }[];
}

const stat = (): PunchStat => ({ total: 0, clean: 0, flawed: 0, unclear: 0 });

export function emptyMetrics(): SessionMetrics {
  return {
    punches: { jab: stat(), cross: stat(), leadHook: stat(), rearHook: stat(), leadUppercut: stat(), rearUppercut: stat() },
    unclearPunches: 0, body: stat(), flaws: {}, guardReturnSumMs: 0, guardReturnN: 0, guardDrops: 0, activeMs: 0,
    combos: { total: 0, clean: 0 }, head: { called: 0, success: 0 }, reps: {}, plankSec: 0, rounds: 0,
    stanceOkFrames: 0, stanceFrames: 0, gassed: [],
  };
}

function bump(s: PunchStat, v: RepVerdict) {
  s.total++;
  s[v.status === 'clean' ? 'clean' : v.status === 'flawed' ? 'flawed' : 'unclear']++;
}

export class MetricsCollector {
  m: SessionMetrics = emptyMetrics();
  addPunch(ev: PunchEvent) {
    if (ev.base === 'unclear') { this.m.unclearPunches++; return; }
    bump(this.m.punches[ev.base], ev.verdict);
    if (ev.target === 'body') bump(this.m.body, ev.verdict);
    if (ev.verdict.status === 'flawed' && ev.verdict.code) this.addFlaw(ev.base, ev.verdict.code);
    if (ev.guardReturnMs !== null) { this.m.guardReturnSumMs += ev.guardReturnMs; this.m.guardReturnN++; }
  }
  addFlaw(base: PunchBase | 'any', code: FlawCode) { const k = `${base}:${code}`; this.m.flaws[k] = (this.m.flaws[k] ?? 0) + 1; }
  addCombo(clean: boolean) { this.m.combos.total++; if (clean) this.m.combos.clean++; }
  addHeadCall(success: boolean) { this.m.head.called++; if (success) this.m.head.success++; }
  addRep(id: ExerciseId, v: RepVerdict) {
    const r = (this.m.reps[id] ??= { clean: 0, flawed: 0, unclear: 0 });
    r[v.status]++;
  }
  addPlank(sec: number) { this.m.plankSec += sec; }
  addGuardDrop() { this.m.guardDrops++; }
  addActive(ms: number) { this.m.activeMs += ms; }
  addRound() { this.m.rounds++; }
  /** Stored as 30-a-second frames (as in older sessions), but counted by time, so the camera rate doesn't matter. */
  addStance(ok: boolean, ms: number) { const n = ms / (1000 / 30); this.m.stanceFrames += n; if (ok) this.m.stanceOkFrames += n; }
  addGassed(block: string, at: string) { this.m.gassed.push({ block, at, t: Date.now() }); }
}

/** Every time a hand left the chin: between punches (guard drops) and while the other hand was punching. */
export function handDrops(m: SessionMetrics): number {
  let n = m.guardDrops;
  for (const k in m.flaws) if (k.endsWith(':otherHandDropped')) n += m.flaws[k];
  return n;
}

export function totalPunches(m: SessionMetrics) {
  return Object.values(m.punches).reduce((a, s) => a + s.total, 0) + m.unclearPunches;
}
export function cleanPct(s: PunchStat): number | null {
  const judged = s.clean + s.flawed;
  return judged ? s.clean / judged : null;
}
export function overallCleanPct(m: SessionMetrics): number | null {
  let c = 0, j = 0;
  for (const s of Object.values(m.punches)) { c += s.clean; j += s.clean + s.flawed; }
  return j ? c / j : null;
}
export function avgGuardReturn(m: SessionMetrics): number | null {
  return m.guardReturnN ? m.guardReturnSumMs / m.guardReturnN : null;
}
export function punchRate(m: SessionMetrics): number | null {
  return m.activeMs > 10_000 ? (totalPunches(m) / m.activeMs) * 60_000 : null;
}
/** What happened between two snapshots of the same session (e.g. one round). */
export function metricsDelta(before: SessionMetrics, after: SessionMetrics): SessionMetrics {
  const d = structuredClone(after);
  const st = (x: PunchStat, y: PunchStat) => { for (const f of ['total', 'clean', 'flawed', 'unclear'] as const) x[f] -= y[f]; };
  for (const k of Object.keys(d.punches) as PunchBase[]) st(d.punches[k], before.punches[k]);
  st(d.body, before.body);
  for (const [k, v] of Object.entries(before.flaws)) { d.flaws[k] -= v; if (!d.flaws[k]) delete d.flaws[k]; }
  for (const [k, v] of Object.entries(before.reps)) {
    const r = d.reps[k as ExerciseId]!;
    r.clean -= v!.clean; r.flawed -= v!.flawed; r.unclear -= v!.unclear;
  }
  for (const f of ['unclearPunches', 'guardReturnSumMs', 'guardReturnN', 'guardDrops', 'activeMs', 'plankSec', 'rounds', 'stanceOkFrames', 'stanceFrames'] as const) d[f] -= before[f];
  d.combos.total -= before.combos.total; d.combos.clean -= before.combos.clean;
  d.head.called -= before.head.called; d.head.success -= before.head.success;
  d.gassed = d.gassed.slice(before.gassed.length);
  return d;
}
export function mergeMetrics(a: SessionMetrics, b: SessionMetrics): SessionMetrics {
  const out = structuredClone(a);
  for (const k of Object.keys(b.punches) as PunchBase[]) for (const f of ['total', 'clean', 'flawed', 'unclear'] as const) out.punches[k][f] += b.punches[k][f];
  for (const f of ['total', 'clean', 'flawed', 'unclear'] as const) out.body[f] += b.body[f];
  for (const [k, v] of Object.entries(b.flaws)) out.flaws[k] = (out.flaws[k] ?? 0) + v;
  for (const [k, v] of Object.entries(b.reps)) {
    const r = (out.reps[k as ExerciseId] ??= { clean: 0, flawed: 0, unclear: 0 });
    r.clean += v!.clean; r.flawed += v!.flawed; r.unclear += v!.unclear;
  }
  out.unclearPunches += b.unclearPunches;
  out.guardReturnSumMs += b.guardReturnSumMs; out.guardReturnN += b.guardReturnN;
  out.guardDrops += b.guardDrops; out.activeMs += b.activeMs;
  out.combos.total += b.combos.total; out.combos.clean += b.combos.clean;
  out.head.called += b.head.called; out.head.success += b.head.success;
  out.plankSec += b.plankSec; out.rounds += b.rounds;
  out.stanceFrames += b.stanceFrames; out.stanceOkFrames += b.stanceOkFrames;
  out.gassed.push(...b.gassed);
  return out;
}

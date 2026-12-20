// Scores a Tracker on fightSim rounds.
//
// SEEDS. TUNE_SEED is for development: thresholds may be tuned on it and it can be looked at
// round by round. HELD_OUT_SEED is only for the final report: never tune on it, never debug
// individual rounds from it.
import { CalibrationSession } from '../src/engine/calibration';
import { Tracker } from '../src/engine/tracker';
import type { CalibrationProfile } from '../src/engine/types';
import { ACTIVITIES, boxingRound, calibrationRound, idleRound, type Activity, type TruthHead, type TruthPunch } from './fightSim';

export const TUNE_SEED = 100_000;
export const HELD_OUT_SEED = 900_000;
/** For the everyday regression test (tests/fightBenchmark.test.ts), so running it never touches the held-out rounds. */
export const REGRESSION_SEED = 300_000;

type TrackerCtor = typeof Tracker;
type CalibCtor = typeof CalibrationSession;
export interface Engine { Tracker: TrackerCtor; CalibrationSession: CalibCtor }
export const CURRENT: Engine = { Tracker, CalibrationSession };

type Tally = Record<string, { n: number; hit: number; type: number }>;
export interface Miss { seed: number; what: string; truth?: TruthPunch; got?: string; t: number; fps: number }
export interface BoxScore {
  rounds: number; truth: number; counted: number; typed: number; graded: number; targetOk: number; events: number; falsePunches: number;
  falseImpacts: number; minutes: number; latency: number[]; byType: Tally; byStyle: Tally; byGuard: Tally;
  heads: number; headHit: number; headType: number; falseHeads: number; misses: Miss[]; usPerFrame: number;
}

/** Runs the app's own calibration on a filmed fighter. */
export function calibrate(E: Engine, round: { fighter: Parameters<typeof calibrationRound>[0]; camera: Parameters<typeof calibrationRound>[1] }, seed: number): CalibrationProfile | null {
  const { frames, slots } = calibrationRound(round.fighter, round.camera, seed);
  const cal = new E.CalibrationSession(round.fighter.stance);
  const tr = new E.Tracker({ stance: round.fighter.stance, calib: null });
  let set = false;
  for (const { t, frame } of frames) {
    const o = tr.process(frame, t);
    cal.update(t, o.frame, o.ff, o.quality);
    if (cal.partial && !set) { set = true; tr.setCalibration(cal.partial); }
    // The person follows the prompts: advance the session when they move on.
    const cur = slots.findIndex((s) => t < s.until);
    while (cal.step === 'punches' && cal.currentPunch && cur >= 0 && slots.findIndex((s) => s.base === cal.currentPunch) < cur) cal.skipPunchType(t);
    for (const p of o.punches) cal.addPunch(p);
  }
  return cal.result();
}

const bump = (m: Tally, k: string, hit: boolean, type: boolean) => { const b = (m[k] ??= { n: 0, hit: 0, type: 0 }); b.n++; if (hit) b.hit++; if (type) b.type++; };

/** Matches events to truth: same hand, landing times within 220 ms, each event used once. */
export function scoreBoxing(E: Engine, seed0: number, rounds: number, useCalib: boolean, ms = 20000): BoxScore {
  const s: BoxScore = { rounds, truth: 0, counted: 0, typed: 0, graded: 0, targetOk: 0, events: 0, falsePunches: 0, falseImpacts: 0, minutes: 0, latency: [], byType: {}, byStyle: {}, byGuard: {}, heads: 0, headHit: 0, headType: 0, falseHeads: 0, misses: [], usPerFrame: 0 };
  let cost = 0, frames = 0;
  for (let i = 0; i < rounds; i++) {
    const rd = boxingRound(seed0 + i, ms);
    const calib = useCalib ? calibrate(E, rd, seed0 + i + 50_000) : null;
    const tr = new E.Tracker({ stance: rd.fighter.stance, calib });
    const ev: { t: number; base: string; hand: string; clear: boolean; target: string }[] = [], imp: { at: number; t: number; hand: string }[] = [], hd: { t: number; type: string }[] = [];
    const c0 = performance.now();
    for (const { t, frame } of rd.frames) {
      const o = tr.process(frame, t);
      for (const p of o.punches) ev.push({ t: p.tPeak, base: p.base, hand: p.hand, clear: p.verdict.status !== 'unclear', target: p.target });
      for (const p of o.impacts) imp.push({ at: t, t: p.tPeak, hand: p.hand });
      if (o.head) hd.push({ t, type: o.head.type });
    }
    cost += performance.now() - c0; frames += rd.frames.length;
    s.minutes += ms / 60000; s.events += ev.length;
    const used = new Set<number>(), usedImp = new Set<number>();
    for (const p of rd.punches) {
      let best = -1, bd = 221;
      ev.forEach((e, k) => { const d = Math.abs(e.t - p.t); if (!used.has(k) && e.hand === p.hand && d < bd) { bd = d; best = k; } });
      const e = best >= 0 ? ev[best] : null;
      if (best >= 0) used.add(best);
      s.truth++;
      if (e) { s.counted++; if (e.base === p.base) s.typed++; if (e.clear) s.graded++; if ((e.target === 'body') === p.body) s.targetOk++; }
      if (!e || e.base !== p.base) s.misses.push({ seed: rd.seed, what: e ? 'type' : 'miss', truth: p, got: e?.base, t: p.t, fps: rd.camera.fps });
      bump(s.byType, p.base, !!e, e?.base === p.base); bump(s.byStyle, p.style, !!e, e?.base === p.base); bump(s.byGuard, rd.fighter.guard, !!e, e?.base === p.base);
      const k = imp.findIndex((x, j) => !usedImp.has(j) && x.hand === p.hand && Math.abs(x.t - p.t) < 221);
      if (k >= 0) { usedImp.add(k); s.latency.push(imp[k].at - p.t); }
    }
    ev.forEach((e, k) => { if (!used.has(k)) { s.falsePunches++; s.misses.push({ seed: rd.seed, what: 'false', got: e.base, t: e.t, fps: rd.camera.fps }); } });
    s.falseImpacts += imp.length - usedImp.size;
    scoreHeads(s, rd.heads, hd);
  }
  s.usPerFrame = (cost * 1000) / frames;
  return s;
}

function scoreHeads(s: { heads: number; headHit: number; headType: number; falseHeads: number }, truth: TruthHead[], got: { t: number; type: string }[]) {
  const used = new Set<number>();
  for (const h of truth) {
    const k = got.findIndex((g, j) => !used.has(j) && g.t > h.t - 330 && g.t < h.end);
    s.heads++;
    if (k >= 0) { used.add(k); s.headHit++; if (got[k].type === h.type) s.headType++; }
  }
  s.falseHeads += got.length - used.size;
}

export interface IdleScore { minutes: number; falsePunches: number; falseImpacts: number; rounds: number; dirtyRounds: number; by: Record<string, number>; falseHeads: number; misses: Miss[] }
export function scoreIdle(E: Engine, seed0: number, perActivity: number, useCalib: boolean, ms = 12000): IdleScore {
  const s: IdleScore = { minutes: 0, falsePunches: 0, falseImpacts: 0, rounds: 0, dirtyRounds: 0, by: {}, falseHeads: 0, misses: [] };
  ACTIVITIES.forEach((kind: Activity, ai) => {
    s.by[kind] = 0;
    for (let i = 0; i < perActivity; i++) {
      const rd = idleRound(kind, seed0 + 10_000 + ai * 500 + i, ms);
      const tr = new E.Tracker({ stance: rd.fighter.stance, calib: useCalib ? calibrate(E, rd, rd.seed + 50_000) : null });
      let n = 0, hd = 0;
      for (const { t, frame } of rd.frames) {
        const o = tr.process(frame, t);
        n += o.punches.length; s.falseImpacts += o.impacts.length;
        for (const p of o.punches) s.misses.push({ seed: rd.seed, what: kind, got: p.base, t: p.tPeak, fps: rd.camera.fps });
        if (o.head && kind !== 'headMoves' && kind !== 'walk') hd++;
      }
      s.rounds++; s.minutes += ms / 60000; s.falsePunches += n; s.by[kind] += n; if (n) s.dirtyRounds++; s.falseHeads += hd;
    }
  });
  return s;
}

const pc = (a: number, b: number) => `${((a / Math.max(1, b)) * 100).toFixed(1)}%`;
export const quantile = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0; };
const table = (m: Tally) => Object.entries(m).map(([k, b]) => `${k} ${pc(b.hit, b.n)}/${pc(b.type, b.n)}`).join('  ');
export function reportBoxing(name: string, s: BoxScore) {
  return `${name}: ${s.rounds} rounds, ${s.truth} punches | counted ${pc(s.counted, s.truth)}  right type ${pc(s.typed, s.truth)}  graded ${pc(s.graded, s.truth)}  head/body ${pc(s.targetOk, s.counted)} | false ${(s.falsePunches / s.minutes).toFixed(2)}/min, false impacts ${(s.falseImpacts / s.minutes).toFixed(2)}/min`
    + `\n  impact latency ms: median ${quantile(s.latency, 0.5).toFixed(0)}  p10 ${quantile(s.latency, 0.1).toFixed(0)}  p90 ${quantile(s.latency, 0.9).toFixed(0)} (n=${s.latency.length})`
    + `\n  counted/typed by punch: ${table(s.byType)}\n  by style: ${table(s.byStyle)}\n  by guard: ${table(s.byGuard)}`
    + `\n  head moves ${pc(s.headHit, s.heads)} seen, ${pc(s.headType, s.heads)} right type (n=${s.heads}), false ${(s.falseHeads / s.minutes).toFixed(2)}/min | ${s.usPerFrame.toFixed(0)} us/frame`;
}
export function reportIdle(name: string, s: IdleScore) {
  return `${name}: ${s.rounds} rounds, ${s.minutes.toFixed(0)} min | false punches ${(s.falsePunches / s.minutes).toFixed(2)}/min in ${pc(s.dirtyRounds, s.rounds)} of rounds, false impacts ${(s.falseImpacts / s.minutes).toFixed(2)}/min, false head moves ${(s.falseHeads / s.minutes).toFixed(2)}/min\n  ${Object.entries(s.by).map(([k, n]) => `${k}:${n}`).join(' ')}`;
}

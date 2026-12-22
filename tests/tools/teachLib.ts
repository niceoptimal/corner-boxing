// Teaching the punch decision from real test rounds. What was called is known, but not when a punch
// that the app missed really landed: so the likeliest movement in its window is taken for it. The
// result is a small correction (src/engine/punchLesson.ts), learned together with simulated fighters
// so that what suits one person doesn't spoil it for everybody else.
import { LESSON, lessonShift, type Lesson } from '../../src/engine/punchLesson';
import { unpackPoses } from '../../src/engine/poseFile';
import { scoreRound, type Step } from '../../src/engine/testRound';
import { Tracker } from '../../src/engine/tracker';
import type { CalibrationProfile, HandRole, PoseFrame, PunchBase, PunchEvent, Stance } from '../../src/engine/types';
import { ACTIVITIES, boxingRound, idleRound, SIM } from '../fightSim';

/** The test round in this file, or null (said out loud) if it's damaged or something else. */
export function readRound(name: string, text: string): Round | null {
  try {
    const d = JSON.parse(text);
    if (!d.steps?.length || !d.poses) return null;
    const frames = unpackPoses(d.poses).map((frame) => ({ t: frame.t, frame }));
    if (frames.length > 1) return { name, stance: d.stance ?? 'orthodox', calib: d.calib ?? null, steps: d.steps, frames };
  } catch { /* said below */ }
  console.log(`${name} is damaged, left out. Send it again.`);
  return null;
}

export interface Round { name: string; stance: Stance; calib: CalibrationProfile | null; steps: Step[]; frames: { t: number; frame: PoseFrame | null }[] }
/** One look at a moving hand. l = how much the general model believes it's a punch (log-odds). */
export interface Look { t: number; hand: HandRole; f: number[]; l: number }
export interface Example { f: number[]; l: number; y: 0 | 1; w: number; /** which step of the round it came from */ step: number }

const HAND = (b: PunchBase): HandRole => (b === 'jab' || b.startsWith('lead') ? 'lead' : 'rear');
const REACT_MS = 150;

/** Runs with another lesson (or none), then puts the old one back. */
export function withLesson<T>(l: Lesson | null, f: () => T): T { const was = LESSON.now; LESSON.now = l; try { return f(); } finally { LESSON.now = was; } }

export function looks(r: Pick<Round, 'stance' | 'calib' | 'frames'>): Look[] {
  return withLesson(null, () => {
    const tr = new Tracker({ stance: r.stance, calib: r.calib }), out: Look[] = [];
    tr.punch.onStroke = (hand, t, f, p) => { const q = Math.min(0.998, Math.max(0.002, 1 - p[0])); out.push({ t, hand, f: Array.from(f), l: Math.log(q / (1 - q)) }); };
    for (const { t, frame } of r.frames) tr.process(frame, t);
    return out;
  });
}

interface Movement { hand: HandRole; from: number; to: number; at: number; best: number; looks: Look[] }
const likely = (m: Movement) => m.looks.filter((x) => x.l > m.best - 1);
/** Neighbouring looks at the same hand are one movement. */
function movements(ls: Look[]): Movement[] {
  const out: Movement[] = [], open: Partial<Record<HandRole, Movement>> = {};
  for (const l of ls) {
    const m = open[l.hand];
    if (m && l.t - m.to < 90 && l.t - m.from < 260) { m.to = l.t; m.looks.push(l); if (l.l > m.best) { m.best = l.l; m.at = l.t; } }
    else out.push((open[l.hand] = { hand: l.hand, from: l.t, to: l.t, at: l.t, best: l.l, looks: [l] }));
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Less believable than this and it was probably not thrown at all. With one call in five ignored, simulated
 * boxers gave 219 wrong labels at -4.5 and 68 at -1.5, for 2 of 790 right ones lost. */
const NOT_SEEN = -1.5;
/** Which movements were the called punches: the most believable set, in the called order. */
function answer(called: PunchBase[], ms: Movement[]): (Movement | null)[] {
  const n = called.length, m = ms.length;
  const memo = new Map<string, [number, (Movement | null)[]]>();
  const go = (i: number, j: number, lastSame: number): [number, (Movement | null)[]] => {
    if (i === n) return [0, []];
    const key = `${i}|${j}|${lastSame}`, known = memo.get(key);
    if (known) return known;
    const skip = go(i + 1, j, -1);
    let best: [number, (Movement | null)[]] = [skip[0] + NOT_SEEN, [null, ...skip[1]]];
    for (let k = j; k < m; k++) {
      if (ms[k].hand !== HAND(called[i])) continue;
      if (lastSame >= 0 && ms[k].hand === ms[lastSame].hand && ms[k].at - ms[lastSame].at < 220) continue;
      const rest = go(i + 1, k + 1, k), s = ms[k].best + rest[0];
      if (s > best[0]) best = [s, [ms[k], ...rest[1]]];
    }
    memo.set(key, best);
    return best;
  };
  return go(0, 0, -1)[1];
}

export interface Labelled { examples: Example[]; called: number; located: number; notMoved: number }
export function label(r: Round, ls: Look[] = looks(r)): Labelled {
  const examples: Example[] = [];
  let called = 0, located = 0;
  // One look is enough to count a movement, so only its most punch-like ones matter, whichever it was.
  const put = (m: Movement, y: 0 | 1, w: number, step: number) => { const l = likely(m); for (const x of l) examples.push({ f: x.f, l: x.l, y, w: w / l.length, step }); };
  r.steps.forEach((s, i) => {
    if (s.kind === 'talk') return;
    const shift = s.kind === 'punch' ? REACT_MS : 0, ms = movements(ls.filter((x) => x.t >= s.t + shift && x.t < s.until + shift));
    if (s.kind === 'still') { for (const m of ms) put(m, 0, 1, i); return; }
    const got = answer(s.punches, ms), hit = got.filter((x): x is Movement => !!x);
    called += s.punches.length; located += hit.length;
    for (const m of hit) put(m, 1, 1, i);
    if (hit.length < s.punches.length) return; // something is unaccounted for, so nothing here is surely not a punch
    for (const m of ms) if (hit.every((h) => h !== m && (h.hand !== m.hand || Math.abs(h.at - m.at) > 180))) put(m, 0, 0.5, i);
  });
  return { examples, called, located, notMoved: called - located };
}

/** Simulated strokes with their true answers: what everybody else looks like. */
export function simExamples(rounds: number, seed = 700_000): Example[] {
  const out: Example[] = [], was = SIM.human;
  const add = (rd: { frames: Round['frames']; fighter: { stance: Stance } }, truth: { t: number; hand: HandRole }[]) => {
    for (const m of movements(looks({ stance: rd.fighter.stance, calib: null, frames: rd.frames }))) {
      const d = Math.min(...truth.filter((p) => p.hand === m.hand).map((p) => Math.abs(p.t - m.at)), 1e9);
      if (d >= 110 && d < 220) continue;
      const y = d < 110 ? 1 : 0, l = likely(m);
      for (const x of l) out.push({ f: x.f, l: x.l, y, w: 1 / l.length, step: -1 });
    }
  };
  for (let i = 0; i < rounds; i++) {
    SIM.human = i % 5 < 4;
    const b = boxingRound(seed + i); add(b, b.punches);
    if (i % 2) add(idleRound(ACTIVITIES[(i >> 1) % ACTIVITIES.length], seed + 50_000 + i), []);
  }
  SIM.human = was;
  return out;
}

export interface TeachOptions { /** how strongly it's held back */ l2: number; /** weight of the real rounds against the simulated ones */ real: number; /** false punches weigh this much more than missed ones */ careful?: number; steps?: number }
export function teach(real: Example[], sim: Example[], o: TeachOptions): Lesson {
  const D = sim[0]?.f.length ?? real[0].f.length, all = [...sim, ...real];
  const sum = (e: Example[]) => e.reduce((s, x) => s + x.w, 0) || 1;
  const wr = o.real / sum(real), ws = (1 - o.real) / sum(sim);
  const weight = all.map((x, i) => x.w * (i < sim.length ? ws : wr) * (x.y ? 1 : o.careful ?? 1));
  const mean = Array<number>(D).fill(0), std = Array<number>(D).fill(0);
  all.forEach((x, j) => x.f.forEach((v, i) => { mean[i] += v * weight[j]; }));
  all.forEach((x, j) => x.f.forEach((v, i) => { std[i] += (v - mean[i]) ** 2 * weight[j]; }));
  for (let i = 0; i < D; i++) std[i] = Math.max(0.02, Math.sqrt(std[i]));
  const Z = new Float64Array(all.length * D);
  all.forEach((x, j) => x.f.forEach((v, i) => { Z[j * D + i] = Math.max(-3, Math.min(3, (v - mean[i]) / std[i])); }));
  // Adam on a convex problem: gets there in a few hundred steps.
  const w = new Float64Array(D + 1), m = new Float64Array(D + 1), v = new Float64Array(D + 1), g = new Float64Array(D + 1), N = o.steps ?? 250;
  for (let e = 1; e <= N; e++) {
    for (let i = 0; i < D; i++) g[i] = o.l2 * w[i];
    g[D] = o.l2 * 0.3 * w[D];
    for (let j = 0; j < all.length; j++) {
      let s = all[j].l + w[D];
      for (let i = 0, k = j * D; i < D; i++, k++) s += w[i] * Z[k];
      const r = weight[j] * (1 / (1 + Math.exp(-s)) - all[j].y);
      for (let i = 0, k = j * D; i < D; i++, k++) g[i] += r * Z[k];
      g[D] += r;
    }
    const lr = 0.03 * (1 - 0.9 * (e / N));
    for (let i = 0; i <= D; i++) { m[i] = 0.9 * m[i] + 0.1 * g[i]; v[i] = 0.99 * v[i] + 0.01 * g[i] * g[i]; w[i] -= (lr * (m[i] / (1 - 0.9 ** e))) / (Math.sqrt(v[i] / (1 - 0.99 ** e)) + 1e-9); }
  }
  const num = (x: number) => +x.toPrecision(4);
  return { mean: mean.map(num), std: std.map(num), w: Array.from(w.subarray(0, D), num), bias: num(w[D]) };
}

/** The whole app on a round, with this lesson. */
export function play(r: Round, l: Lesson | null) {
  return withLesson(l, () => {
    const tr = new Tracker({ stance: r.stance, calib: r.calib }), ev: PunchEvent[] = [];
    for (const { t, frame } of r.frames) ev.push(...tr.process(frame, t).punches);
    return scoreRound(r.steps, ev);
  });
}
export { lessonShift };

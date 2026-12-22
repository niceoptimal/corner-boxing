// Trains src/engine/punchModel.ts. Not a test; run it after changing strokeFeatures():
//   npx rolldown tests/tools/trainPunchModel.ts --file <tmp>/train.mjs --platform node && node <tmp>/train.mjs
// It trains on TRAIN_SEED rounds only: never on TUNE_SEED, HELD_OUT_SEED (tests/fightScore.ts) or
// the seeds used by tests/benchmark.test.ts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { KINDS, HAND, negative, occludeFarArm, prng, randomCond, range, single } from '../benchHelpers';
import { ACTIVITIES, boxingRound, calibrationRound, idleRound, rng, SIM } from '../fightSim';
import { CalibrationSession } from '../../src/engine/calibration';
import { LM } from '../../src/engine/landmarks';
import { Tracker } from '../../src/engine/tracker';
import type { CalibrationProfile, HandRole, PoseFrame, PunchBase, Stance } from '../../src/engine/types';

export const TRAIN_SEED = 500_000;
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const ROUNDS = +(args.rounds ?? 1200), IDLE = +(args.idle ?? 45), SINGLES = +(args.singles ?? 1500), KEEP_NONE = +(args.none ?? 0.35), HIDDEN = +(args.hidden ?? 48), EPOCHS = +(args.epochs ?? 8), L2 = +(args.l2 ?? 2e-4);
/** collecting can be split over processes: part=0..n-1 parts=n only=collect cache=<file>, then cache=<file>,<file>,... */
const PART = +(args.part ?? 0), PARTS = +(args.parts ?? 1);
const CLASS: Record<PunchBase, number> = { jab: 1, cross: 1, leadHook: 2, rearHook: 2, leadUppercut: 3, rearUppercut: 3 };

const X: number[][] = [], Y: number[] = [], W: number[] = [], H: number[] = []; // H: 1 = thrown by a realistic fighter (SIM.human)
const r = rng(77_001 + (+(args.part ?? 0)) * 13);

/** Body measurements only (the guard-hold part of calibration). */
function bodyCalib(rd: { fighter: Parameters<typeof calibrationRound>[0]; camera: Parameters<typeof calibrationRound>[1] }, seed: number): CalibrationProfile | null {
  const cal = new CalibrationSession(rd.fighter.stance), tr = new Tracker({ stance: rd.fighter.stance, calib: null });
  for (const { t, frame } of calibrationRound(rd.fighter, rd.camera, seed).frames) { if (cal.partial) break; const o = tr.process(frame, t); cal.update(t, o.frame, o.ff, o.quality); }
  return cal.result();
}

function collect(frames: { t: number; frame: PoseFrame | null }[], stance: Stance, calib: CalibrationProfile | null, truth: { t: number; hand: HandRole; base: PunchBase }[], weight = 1) {
  const tr = new Tracker({ stance, calib });
  tr.punch.onStroke = (role, t, f, _p, start) => {
    let best: (typeof truth)[number] | null = null;
    for (const p of truth) if (p.hand === role && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
    const d = best ? t - best.t : 1e9;
    const outward = !!best && start < best.t - 40; // set off before the landing: not the hand coming back
    if (outward && d > -60 && d < 150) {
      X.push(f.slice()); Y.push(CLASS[best!.base]); W.push(weight); H.push(+SIM.human);
      return r() < 0.35 || d > 60; // sometimes let it be looked at again a frame later
    }
    // On the way out: the wind-up of a hook or uppercut is not a landing; a straight is neither yet.
    if (outward && d > -150 && d < 200 && (CLASS[best!.base] === 1 || d > -80)) return false;
    // every frame of a braking hand is asked about; neighbours are near-copies, so keep a few
    if (r() < KEEP_NONE) { X.push(f.slice()); Y.push(0); W.push(weight); H.push(+SIM.human); }
    return false;
  };
  for (const { t, frame } of frames) tr.process(frame, t);
}

const cache = args.cache as string | undefined; // reuse collected strokes while trying network settings
if (cache && args.only !== 'collect' && cache.split(',').every((x) => existsSync(x))) for (const file of cache.split(',')) { const c = JSON.parse(readFileSync(file, 'utf8')); for (let i = 0; i < c.X.length; i++) { X.push(c.X[i]); Y.push(c.Y[i]); W.push(c.W[i]); H.push(c.H[i]); } }
else {
// one in five rounds with the calm, tidy fighters: clean technique must keep working too
for (let i = PART; i < ROUNDS; i += PARTS) { SIM.human = i % 5 < 4; const rd = boxingRound(TRAIN_SEED + i); collect(rd.frames, rd.fighter.stance, i % 2 ? bodyCalib(rd, TRAIN_SEED + 90_000 + i) : null, rd.punches); }
ACTIVITIES.forEach((k, a) => { for (let i = PART; i < IDLE * (k === 'bop' ? 4 : 1); i += PARTS) { SIM.human = i % 5 < 4; const rd = idleRound(k, TRAIN_SEED + 10_000 + a * 500 + i); collect(rd.frames, rd.fighter.stance, i % 2 ? bodyCalib(rd, rd.seed + 90_000) : null, []); } });
// The square-on demo body from synthPose, from every side.
SIM.human = false;
const q = prng(31_337);
const wrap = (fr: PoseFrame[]) => fr.map((frame) => ({ t: frame.t, frame }));
for (let i = PART; i < SINGLES; i += PARTS) {
  const c = { ...randomCond(q), ...(i % 3 === 0 ? { yaw: range(q, -95, 95) } : {}) }, k = KINDS[i % 6];
  let fr = single(k, c, 70_000 + i);
  const w = HAND[k] === 'lead' ? LM.leftWrist : LM.rightWrist, g = fr[2].world[w];
  let far = 0, land = 0;
  for (const f of fr) { const d = Math.hypot(f.world[w].x - g.x, f.world[w].y - g.y, f.world[w].z - g.z); if (d > far) { far = d; land = f.t; } }
  if (Math.abs(c.yaw) > 40) fr = occludeFarArm(fr, i);
  collect(wrap(fr), 'orthodox', null, [{ t: land, hand: HAND[k], base: k }]);
  if (i % 2 === 0) { let nf = negative(i / 2, c, q); if (Math.abs(c.yaw) > 40) nf = occludeFarArm(nf, i); collect(wrap(nf), 'orthodox', null, []); }
}
if (cache) writeFileSync(cache, JSON.stringify({ X: X.map((x) => x.map((v) => +v.toFixed(4))), Y, W, H }));
}
if (args.only === 'collect') { console.log('collected', X.length); process.exit(0); }

// ---------------------------------------------------------------- tiny MLP, tanh, softmax, Adam
interface Net { mean: number[]; std: number[]; w: Float64Array; hidden: number }
function train(X: number[][], Y: number[], W: number[], K: number, HIDDEN: number, EPOCHS: number, L2: number, soft: number): Net {
  const N = X.length, D = X[0].length;
  const mean = Array(D).fill(0), std = Array(D).fill(0);
  for (const x of X) x.forEach((v, i) => (mean[i] += v / N));
  for (const x of X) x.forEach((v, i) => (std[i] += (v - mean[i]) ** 2 / N));
  for (let i = 0; i < D; i++) std[i] = Math.sqrt(std[i]) || 1;
  const Z = X.map((x) => Float64Array.from(x, (v, i) => Math.max(-4, Math.min(4, (v - mean[i]) / std[i]))));
  const nP = HIDDEN * (D + 1) + K * (HIDDEN + 1), B = HIDDEN * (D + 1), lo = soft / K, hi = 1 - soft + lo;
  const P = new Float64Array(nP), M = new Float64Array(nP), S = new Float64Array(nP), G = new Float64Array(nP);
  for (let i = 0; i < nP; i++) P[i] = (r() - 0.5) * 2 * Math.sqrt(3 / (i < B ? D : HIDDEN));
  const order = Array.from({ length: N }, (_, i) => i), h = new Float64Array(HIDDEN), o = new Float64Array(K);
  let step = 0, right = 0;
  for (let e = 0; e < EPOCHS; e++) {
    for (let i = N - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
    right = 0; const lr = 0.004 * 0.5 * (1 + Math.cos((Math.PI * e) / EPOCHS)) + 2e-5;
    for (let b = 0; b < N; b += 64) {
      G.fill(0); const m = Math.min(64, N - b);
      for (let bi = 0; bi < m; bi++) {
        const n = order[b + bi], z = Z[n], y = Y[n], w = W[n];
        for (let j = 0; j < HIDDEN; j++) { const base = j * (D + 1); let q = P[base + D]; for (let i = 0; i < D; i++) q += P[base + i] * z[i]; h[j] = Math.tanh(q); }
        let mx = -1e9;
        for (let k = 0; k < K; k++) { const base = B + k * (HIDDEN + 1); let q = P[base + HIDDEN]; for (let j = 0; j < HIDDEN; j++) q += P[base + j] * h[j]; o[k] = q; mx = Math.max(mx, q); }
        let t = 0; for (let k = 0; k < K; k++) { o[k] = Math.exp(o[k] - mx); t += o[k]; }
        let arg = 0; for (let k = 0; k < K; k++) { o[k] /= t; if (o[k] > o[arg]) arg = k; }
        if (arg === y) right++;
        for (let k = 0; k < K; k++) { const g = (w * (o[k] - (k === y ? hi : lo))) / m, base = B + k * (HIDDEN + 1); for (let j = 0; j < HIDDEN; j++) G[base + j] += g * h[j]; G[base + HIDDEN] += g; }
        for (let j = 0; j < HIDDEN; j++) { let g = 0; for (let k = 0; k < K; k++) g += (w * (o[k] - (k === y ? hi : lo)) * P[B + k * (HIDDEN + 1) + j]) / m; g *= 1 - h[j] * h[j]; const base = j * (D + 1); for (let i = 0; i < D; i++) G[base + i] += g * z[i]; G[base + D] += g; }
      }
      step++; const c1 = 1 - 0.9 ** step, c2 = 1 - 0.999 ** step;
      for (let i = 0; i < nP; i++) { const g = G[i] + L2 * P[i]; M[i] = 0.9 * M[i] + 0.1 * g; S[i] = 0.999 * S[i] + 0.001 * g * g; P[i] -= (lr * (M[i] / c1)) / (Math.sqrt(S[i] / c2) + 1e-8); }
    }
  }
  console.log(`${N} strokes, ${D} inputs, ${nP} weights: ${((right / N) * 100).toFixed(1)}% right in training`);
  return { mean, std, w: P, hidden: HIDDEN };
}

// 1. Is it a punch? (Its own opinion of the kind is only used to train it.)
if (args.seed) for (let i = 0; i < +args.seed * 1000; i++) r();
const punch = train(X.map((x) => x.slice(0, 72)), Y, W, 4, HIDDEN, EPOCHS, L2, 0.04);
// 2. Which one? Facing the camera there is no depth to go by, so this one never sees any: only the
// path in the picture plane, measured from where the hands usually rest. Straights
// count more: people throw far more of them than hooks or uppercuts.
const TYPE_IN = [2, 4, 6, 8, 9, 18, 20, 21, 23, 24, 25, 33, 34, 35, 38, 42, ...[45, 50, 55, 60].flatMap((b) => [b, b + 1, b + 3, b + 4]), 65, 66, 67, 68, 69];
const at = Y.map((_, i) => i).filter((i) => Y[i] > 0);
const TX = at.map((i) => TYPE_IN.map((j) => X[i][j])), TY = at.map((i) => Y[i] - 1), TW = at.map((i) => (H[i] ? 1 : +(args.tidy ?? 1)) * (Y[i] === 1 ? +(args.straight ?? 2) : 1));
const kinds = Array.from({ length: +(args.nets ?? 5) }, () => train(TX, TY, TW, 3, +(args.typeHidden ?? 40), +(args.typeEpochs ?? 12), 5e-4, 0.09));

const num = (a: ArrayLike<number>) => { const a2 = Array.from(a, (v) => +v.toPrecision(4)); const out: string[] = []; for (let i = 0; i < a2.length; i += 18) out.push('  ' + a2.slice(i, i + 18).join(',') + ','); return out.join('\n'); };
const net = (n: Net) => `{ hidden: ${n.hidden}, mean: [\n${num(n.mean)}\n], std: [\n${num(n.std)}\n], w: [\n${num(n.w)}\n] }`;
writeFileSync(args.out ?? 'src/engine/punchModel.ts', `// Generated by tests/tools/trainPunchModel.ts: do not edit by hand.
// Two questions about a stroke (strokeFeatures()): is it a punch, and which kind? Each is a very
// small network with one hidden layer of tanh units; the kind is the average of ${kinds.length}.
// Trained on simulated fighters only.
import { LESSON, lessonShift } from './punchLesson';
import { PUNCH_V1 } from './punchNetV1';
/** Turned this far (degrees) from the camera, it sees how far a punch reaches: the first network,
 * which goes by that, then names the punch. */
export const SIDE_ON = { at: 30, by: 4 };
interface Net { hidden: number; mean: number[]; std: number[]; w: number[] }
const PUNCH: Net = ${net(punch)};
/** the inputs that don't depend on depth: a camera in front of the boxer can't see any */
const KIND_IN = [${TYPE_IN.join(', ')}];
const KINDS: Net[] = [${kinds.map(net).join(', ')}];

const out4 = new Float64Array(4), out3 = new Float64Array(3), kindIn = new Float64Array(KIND_IN.length);
function run(n: Net, f: ArrayLike<number>, out: Float64Array) {
  const D = n.mean.length, h = new Float64Array(n.hidden);
  let k = 0;
  for (let j = 0; j < n.hidden; j++) {
    let s = 0;
    for (let i = 0; i < D; i++) s += n.w[k++] * Math.max(-4, Math.min(4, (f[i] - n.mean[i]) / n.std[i]));
    h[j] = Math.tanh(s + n.w[k++]);
  }
  let max = -Infinity, total = 0;
  for (let o = 0; o < out.length; o++) {
    let s = 0;
    for (let j = 0; j < n.hidden; j++) s += n.w[k++] * h[j];
    out[o] = s + n.w[k++];
    if (out[o] > max) max = out[o];
  }
  for (let o = 0; o < out.length; o++) total += out[o] = Math.exp(out[o] - max);
  for (let o = 0; o < out.length; o++) out[o] /= total;
}

/** Probabilities [not a punch, straight, hook, uppercut], written into \`out\`. */
export function runPunchModel(f: ArrayLike<number>, out: Float64Array): Float64Array {
  run(PUNCH_V1, f, out4); const a = out4[0], v1 = out4[1], v2 = out4[2], v3 = out4[3], some = v1 + v2 + v3 || 1e-9;
  run(PUNCH, f, out4); const b = out4[0];
  let odds = Math.sqrt(((1 - a) * (1 - b)) / Math.max(1e-12, a * b)); // the average in log-odds
  if (LESSON.now) odds *= Math.exp(lessonShift(LESSON.now, f));
  const no = 1 / (1 + odds);
  for (let i = 0; i < KIND_IN.length; i++) kindIn[i] = f[KIND_IN[i]];
  out[0] = no; out[1] = out[2] = out[3] = 0;
  const side = 1 / (1 + Math.exp((SIDE_ON.at - (f[72] ?? 0) * 45) / SIDE_ON.by));
  for (const n of KINDS) { run(n, kindIn, out3); for (let i = 0; i < 3; i++) out[i + 1] += ((1 - no) * (1 - side) * out3[i]) / KINDS.length; }
  out[1] += ((1 - no) * side * v1) / some; out[2] += ((1 - no) * side * v2) / some; out[3] += ((1 - no) * side * v3) / some;
  return out;
}
`);

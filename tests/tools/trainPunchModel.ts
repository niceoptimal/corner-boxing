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
const ROUNDS = +(args.rounds ?? 700), IDLE = +(args.idle ?? 45), SINGLES = +(args.singles ?? 3000), KEEP_NONE = +(args.none ?? 0.35), HIDDEN = +(args.hidden ?? 16), EPOCHS = +(args.epochs ?? 40), L2 = +(args.l2 ?? 2e-4);
/** collecting can be split over processes: part=0..n-1 parts=n only=collect cache=<file>, then cache=<file>,<file>,... */
const PART = +(args.part ?? 0), PARTS = +(args.parts ?? 1);
const CLASS: Record<PunchBase, number> = { jab: 1, cross: 1, leadHook: 2, rearHook: 2, leadUppercut: 3, rearUppercut: 3 };

const X: number[][] = [], Y: number[] = [], W: number[] = [];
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
      X.push(f.slice()); Y.push(CLASS[best!.base]); W.push(weight);
      return r() < 0.35 || d > 60; // sometimes let it be looked at again a frame later
    }
    // On the way out: the wind-up of a hook or uppercut is not a landing; a straight is neither yet.
    if (outward && d > -150 && d < 200 && (CLASS[best!.base] === 1 || d > -80)) return false;
    // every frame of a braking hand is asked about; neighbours are near-copies, so keep a few
    if (r() < KEEP_NONE) { X.push(f.slice()); Y.push(0); W.push(weight); }
    return false;
  };
  for (const { t, frame } of frames) tr.process(frame, t);
}

const cache = args.cache as string | undefined; // reuse collected strokes while trying network settings
if (cache && args.only !== 'collect' && cache.split(',').every((x) => existsSync(x))) for (const file of cache.split(',')) { const c = JSON.parse(readFileSync(file, 'utf8')); for (let i = 0; i < c.X.length; i++) { X.push(c.X[i]); Y.push(c.Y[i]); W.push(c.W[i]); } }
else {
// two in five rounds with the calm, tidy fighters: clean technique must keep working too
for (let i = PART; i < ROUNDS; i += PARTS) { SIM.human = i % 5 < 3; const rd = boxingRound(TRAIN_SEED + i); collect(rd.frames, rd.fighter.stance, i % 2 ? bodyCalib(rd, TRAIN_SEED + 90_000 + i) : null, rd.punches); }
ACTIVITIES.forEach((k, a) => { for (let i = PART; i < IDLE * (k === 'bop' ? 4 : 1); i += PARTS) { SIM.human = i % 5 < 3; const rd = idleRound(k, TRAIN_SEED + 10_000 + a * 500 + i); collect(rd.frames, rd.fighter.stance, i % 2 ? bodyCalib(rd, rd.seed + 90_000) : null, []); } });
// The square-on demo body from synthPose, from every side.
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
if (cache) writeFileSync(cache, JSON.stringify({ X: X.map((x) => x.map((v) => +v.toFixed(4))), Y, W }));
}
if (args.only === 'collect') { console.log('collected', X.length); process.exit(0); }

// ---------------------------------------------------------------- tiny MLP, tanh, softmax, Adam
const N = X.length, D = X[0].length, K = 4;
const mean = Array(D).fill(0), std = Array(D).fill(0);
for (const x of X) x.forEach((v, i) => (mean[i] += v / N));
for (const x of X) x.forEach((v, i) => (std[i] += (v - mean[i]) ** 2 / N));
for (let i = 0; i < D; i++) std[i] = Math.sqrt(std[i]) || 1;
const Z = X.map((x) => Float64Array.from(x, (v, i) => Math.max(-4, Math.min(4, (v - mean[i]) / std[i]))));
const nP = HIDDEN * (D + 1) + K * (HIDDEN + 1);
const P = new Float64Array(nP), M = new Float64Array(nP), S = new Float64Array(nP), G = new Float64Array(nP);
for (let i = 0; i < nP; i++) P[i] = (r() - 0.5) * 2 * Math.sqrt(3 / (i < HIDDEN * (D + 1) ? D : HIDDEN));
const count = [0, 0, 0, 0]; Y.forEach((y) => count[y]++);
const order = Array.from({ length: N }, (_, i) => i), h = new Float64Array(HIDDEN), o = new Float64Array(K);
let step = 0;
for (let e = 0; e < EPOCHS; e++) {
  for (let i = N - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
  let loss = 0, right = 0; const lr = 0.004 * 0.5 * (1 + Math.cos((Math.PI * e) / EPOCHS)) + 2e-5;
  for (let b = 0; b < N; b += 64) {
    G.fill(0); const m = Math.min(64, N - b);
    for (let bi = 0; bi < m; bi++) {
      const n = order[b + bi], z = Z[n], y = Y[n], w = W[n];
      for (let j = 0; j < HIDDEN; j++) { const base = j * (D + 1); let s = P[base + D]; for (let i = 0; i < D; i++) s += P[base + i] * z[i]; h[j] = Math.tanh(s); }
      let mx = -1e9; const B = HIDDEN * (D + 1);
      for (let k = 0; k < K; k++) { const base = B + k * (HIDDEN + 1); let s = P[base + HIDDEN]; for (let j = 0; j < HIDDEN; j++) s += P[base + j] * h[j]; o[k] = s; mx = Math.max(mx, s); }
      let t = 0; for (let k = 0; k < K; k++) { o[k] = Math.exp(o[k] - mx); t += o[k]; }
      let arg = 0; for (let k = 0; k < K; k++) { o[k] /= t; if (o[k] > o[arg]) arg = k; }
      loss -= Math.log(o[y] + 1e-9); if (arg === y) right++;
      for (let k = 0; k < K; k++) { const g = (w * (o[k] - (k === y ? 0.97 : 0.01))) / m, base = B + k * (HIDDEN + 1); for (let j = 0; j < HIDDEN; j++) G[base + j] += g * h[j]; G[base + HIDDEN] += g; }
      for (let j = 0; j < HIDDEN; j++) { let g = 0; for (let k = 0; k < K; k++) g += (w * (o[k] - (k === y ? 0.97 : 0.01)) * P[B + k * (HIDDEN + 1) + j]) / m; g *= 1 - h[j] * h[j]; const base = j * (D + 1); for (let i = 0; i < D; i++) G[base + i] += g * z[i]; G[base + D] += g; }
    }
    step++; const c1 = 1 - 0.9 ** step, c2 = 1 - 0.999 ** step;
    for (let i = 0; i < nP; i++) { const g = G[i] + L2 * P[i]; M[i] = 0.9 * M[i] + 0.1 * g; S[i] = 0.999 * S[i] + 0.001 * g * g; P[i] -= (lr * (M[i] / c1)) / (Math.sqrt(S[i] / c2) + 1e-8); }
  }
  if (e % 10 === 9 || e === 0) console.log(`epoch ${e + 1}: loss ${(loss / N).toFixed(3)}  train accuracy ${((right / N) * 100).toFixed(1)}%`);
}
console.log(`strokes ${N}: none ${count[0]}, straight ${count[1]}, hook ${count[2]}, uppercut ${count[3]}; ${nP} weights`);
const num = (a: ArrayLike<number>) => { const a2 = Array.from(a, (v) => +v.toPrecision(4)); const out: string[] = []; for (let i = 0; i < a2.length; i += 18) out.push('  ' + a2.slice(i, i + 18).join(',') + ','); return out.join('\n'); };
writeFileSync(args.out ?? 'src/engine/punchModel.ts', `// Generated by tests/tools/trainPunchModel.ts: do not edit by hand.
// One hidden layer (${HIDDEN} tanh units) over strokeFeatures(): is this stroke a punch, and which kind?
// Trained on simulated fighters only.
const IN = ${D}, HIDDEN = ${HIDDEN}, OUT = ${K};
const MEAN = [
${num(mean)}
];
const STD = [
${num(std)}
];
const W = [
${num(P)}
];
const h = new Float64Array(HIDDEN);

/** Probabilities [not a punch, straight, hook, uppercut], written into \`out\`. */
export function runPunchModel(f: ArrayLike<number>, out: Float64Array): Float64Array {
  let k = 0;
  for (let j = 0; j < HIDDEN; j++) {
    let s = 0;
    for (let i = 0; i < IN; i++) s += W[k++] * Math.max(-4, Math.min(4, (f[i] - MEAN[i]) / STD[i]));
    h[j] = Math.tanh(s + W[k++]);
  }
  let max = -Infinity, total = 0;
  for (let o = 0; o < OUT; o++) {
    let s = 0;
    for (let j = 0; j < HIDDEN; j++) s += W[k++] * h[j];
    out[o] = s + W[k++];
    if (out[o] > max) max = out[o];
  }
  for (let o = 0; o < OUT; o++) total += out[o] = Math.exp(out[o] - max);
  for (let o = 0; o < OUT; o++) out[o] /= total;
  return out;
}
`);

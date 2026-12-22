// The counter replay's choreography: no rendering in here, so all of it can be tested.
//
// Both fighters are planned once on a common clock (ms relative to the mistake) and stored as dense
// tables that are read back with a cubic B-spline. Position, speed and acceleration are therefore
// continuous at every moment and every playback speed; there are no poses to blend between.
//
// The user's figure is their own clip: cleaned without shifting it in time, put on planted feet.
// The opponent is built from layers that add up: a guard, quiet movement and punches captured from
// real boxers (mocapTakes.ts), authored curves for what those boxers did badly (hooks, uppercuts),
// steps, and a seeded set of human differences. The same seed always gives the same attempt.
//
// Coordinates as in technique.ts: metres, y down, -z = towards the other fighter, own left = +x.
// Each fighter has his own frame; toOther() converts between the two.
import { LM } from '../engine/landmarks';
import type { Pose } from '../engine/synthPose';
import type { Vec3 } from '../engine/types';
import type { DemoMove } from '../ui/StickFigure';
import type { CounterPhase, CounterPunch, CounterScript, CounterTiming } from './counterTypes';
import { TAKES, TAKE_CHANNELS } from './mocapTakes';
import { addLeg, bodyAt, build, stance, type Body } from './technique';

const v = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 to 1 with no jump in speed or acceleration */
export const ease = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a || 1), 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
const bump = (a: number, p: number, q: number, b: number, x: number) => ease(a, p, x) * (1 - ease(q, b, x));
function rng(seed: number) { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- tables
const HZ = 120, DT = 1000 / HZ;
class Table {
  data: Float32Array;
  constructor(public t0: number, public n: number, public c: number) { this.data = new Float32Array(n * c); }
  /** zero-phase gaussian per channel; sigma in ms, so timing never shifts */
  smooth(sigma: (c: number) => number, from = 0, to = this.n) {
    const src = this.data.slice(), { c } = this;
    for (let k = 0; k < c; k++) {
      const s = sigma(k) / DT; if (s < 0.2) continue;
      const r = Math.ceil(s * 3), w = Array.from({ length: r + 1 }, (_, i) => Math.exp(-(i * i) / (2 * s * s)));
      for (let i = from; i < to; i++) {
        let a = 0, b = 0;
        for (let j = -r; j <= r; j++) { const g = w[Math.abs(j)]; a += g * src[clamp(i + j, from, to - 1) * c + k]; b += g; }
        this.data[i * c + k] = a / b;
      }
    }
  }
  read(t: number, out: Float32Array) {
    const x = clamp((t - this.t0) / DT, 0, this.n - 1.001), i = Math.floor(x), f = x - i, { c, n, data } = this;
    const a = Math.max(0, i - 1) * c, b = i * c, d = Math.min(n - 1, i + 1) * c, e = Math.min(n - 1, i + 2) * c, g = 1 - f;
    const w0 = (g * g * g) / 6, w1 = (3 * f * f * f - 6 * f * f + 4) / 6, w3 = (f * f * f) / 6, w2 = 1 - w0 - w1 - w3;
    for (let k = 0; k < c; k++) out[k] = w0 * data[a + k] + w1 * data[b + k] + w2 * data[d + k] + w3 * data[e + k];
  }
}
/** A soft push answered by a spring: peak about 1 a little after `at`, then it settles. */
function spring(t0: number, n: number, at: number, width: number, hz: number, zeta: number): Float32Array {
  const y = new Float32Array(n), w = hz * 2 * Math.PI; let x = 0, u = 0, top = 1e-6;
  for (let i = 0; i < n; i++) for (let s = 0; s < 4; s++) {
    const t = t0 + (i + s / 4) * DT, f = Math.exp(-(((t - at) / width) ** 2));
    u += (f * w * w - 2 * zeta * w * u - w * w * x) * (DT / 4000); x += u * (DT / 4000); y[i] = x; top = Math.max(top, x);
  }
  return y.map((q) => q / top);
}

// ---------------------------------------------------------------- captured movement
interface Take { kind: 'jab' | 'cross' | 'idle'; hz: number; land: number; n: number; a: Int16Array }
let takes: Take[] | null = null;
const isAng = (c: number) => c < 2 || c === 10 || c === 11 || c === 14 || c === 15;
function loadTakes(): Take[] {
  return takes ??= TAKES.map((t) => {
    const s = atob(t.data), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    const a = new Int16Array(b.buffer); return { kind: t.kind, hz: t.hz, land: t.land, n: a.length / TAKE_CHANNELS, a };
  });
}
function takeAt(t: Take, sec: number, c: number): number {
  const x = clamp(sec * t.hz, 0, t.n - 1.001), i = Math.floor(x), f = x - i, k = isAng(c) ? 50 : 4000;
  return lerp(t.a[i * TAKE_CHANNELS + c], t.a[(i + 1) * TAKE_CHANNELS + c], f) / k;
}

// ---------------------------------------------------------------- body channels of the opponent
// 0..13 as in the takes, then feet, then the hands relative to their own shoulder, then elbow hints
const B = { hips: 0, chest: 1, drop: 2, leanX: 3, leanY: 4, leanZ: 5, tilt: 6, headX: 7, headY: 8, headZ: 9, headYaw: 10, headPitch: 11, rootX: 12, rootZ: 13, leadPivot: 14, rearPivot: 15, leadHeel: 16, rearHeel: 17,
  lh: 18, rh: 21, lb: 24, rb: 27, liftL: 30, liftR: 31, tuck: 32, leadX: 33, leadY: 34, leadZ: 35, rearX: 36, rearY: 37, rearZ: 38, N: 39 };
const rad = Math.PI / 180;
function shoulder(b: Body, left: boolean): Vec3 {
  const s = left ? 0.18 : -0.18, r = b.chest * rad, R = b.root ?? v();
  return v(R.x + b.lean.x + s * Math.cos(r), b.drop - 0.45 + b.lean.y + (left ? b.tilt - b.liftL : -b.tilt - b.liftR), R.z + b.lean.z + s * Math.sin(r));
}
const unit = (a: Vec3) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return v(a.x / l, a.y / l, a.z / l); };
function toRow(b: Body, o: Float32Array) {
  const R = b.root ?? v(), p = !b.lw || !b.rw ? build(b) : null;
  const lw = b.lw ?? p![LM.leftWrist], rw = b.rw ?? p![LM.rightWrist], sl = shoulder(b, true), sr = shoulder(b, false), lb = unit(b.lBend ?? v(0.35, 1, 0.1)), rb = unit(b.rBend ?? v(-0.35, 1, 0.1));
  o.set([b.hips, b.chest, b.drop, b.lean.x, b.lean.y, b.lean.z, b.tilt, b.head.x, b.head.y, b.head.z, b.headYaw ?? 0, b.headPitch ?? 0, R.x, R.z, b.leadPivot, b.rearPivot, b.leadHeel ?? 0, b.rearHeel,
    lw.x - sl.x, lw.y - sl.y, lw.z - sl.z, rw.x - sr.x, rw.y - sr.y, rw.z - sr.z, lb.x, lb.y, lb.z, rb.x, rb.y, rb.z, b.liftL, b.liftR, b.tuck,
    b.leadFoot.x, b.leadFoot.y - (b.leadLift ?? 0), b.leadFoot.z, b.rearFoot.x, b.rearFoot.y - (b.rearLift ?? 0), b.rearFoot.z]);
}
/** Ankle to ball of the foot (k = 1) or back (k = -1). */
function footShift(o: Float32Array, k: number) {
  o[B.leadX] += k * 0.105 * Math.sin(o[B.leadPivot] * rad); o[B.leadZ] -= k * 0.105 * Math.cos(o[B.leadPivot] * rad);
  o[B.rearX] += k * 0.105 * Math.sin(o[B.rearPivot] * rad); o[B.rearZ] -= k * 0.105 * Math.cos(o[B.rearPivot] * rad);
}
function fromRow(o: Float32Array): Body {
  const b: Body = { hips: o[0], chest: o[1], drop: o[2], lean: v(o[3], o[4], o[5]), tilt: o[6], liftL: o[30], liftR: o[31], head: v(o[7], o[8], o[9]), tuck: o[32], headYaw: o[10], headPitch: o[11], root: v(o[12], 0, o[13]),
    leadPivot: o[14], rearPivot: o[15], leadHeel: Math.max(0, o[16]), rearHeel: Math.max(0, o[17]), leadFoot: v(o[33], o[34], o[35]), rearFoot: v(o[36], o[37], o[38]), lw: null, rw: null, lBend: v(o[24], o[25], o[26]), rBend: v(o[27], o[28], o[29]) };
  const l = shoulder(b, true), r = shoulder(b, false);
  b.lw = v(l.x + o[18], l.y + o[19], l.z + o[20]); b.rw = v(r.x + o[21], r.y + o[22], r.z + o[23]);
  return b;
}

// ---------------------------------------------------------------- the user's figure
const FACE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const ARM = { l: [11, 13, 15, 17, 19, 21], r: [12, 14, 16, 18, 20, 22] };
interface UserInfo { /** where he faced in the recording, and how much he was scaled */ facing: { x: number; z: number }; size: number; table: Table; punchLeft: boolean; peakMs: number; reach: number }

function dist3(a: Vec3, b: Vec3) { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }

function userTable(s: CounterScript, t0: number, n: number, fixed: boolean, land: number, hit: { punch: CounterPunch; twist: number; body: boolean; power: number; at: number }[], rand: () => number): UserInfo {
  const raw = new Table(t0, n, 99), clip = [...s.clip].sort((a, b) => a.t - b.t).filter((f) => f.world.length >= 33);
  const south = s.userStance === 'southpaw';
  if (!clip.length) { // nothing recorded: a plain guard
    const b = build(stance()); clip.push({ t: 0, world: Array.from({ length: 33 }, (_, i) => b[i] ?? v()) });
  }
  // 1. even time steps; points the camera lost are bridged from their neighbours
  for (let i = 0; i < 33; i++) {
    const good = clip.filter((f) => (f.world[i].visibility ?? 1) > 0.35), use = good.length > 2 ? good : clip; let j = 0;
    for (let k = 0; k < n; k++) {
      const t = t0 + k * DT; while (j < use.length - 2 && use[j + 1].t < t) j++;
      const a = use[j], b = use[Math.min(j + 1, use.length - 1)], f = a === b ? 0 : clamp((t - a.t) / (b.t - a.t || 1), 0, 1), p = a.world[i], q = b.world[i], o = k * 99 + i * 3;
      raw.data[o] = lerp(p.x, q.x, f); raw.data[o + 1] = lerp(p.y, q.y, f); raw.data[o + 2] = lerp(p.z, q.z, f);
    }
  }
  // 2. jitter out, depth (the noisy axis) a little more; symmetric, so nothing arrives late
  raw.smooth((c) => { const i = Math.floor(c / 3), hand = i >= 13 && i <= 22; return (hand ? 17 : 34) * (c % 3 === 2 ? 1.5 : 1); });
  const get = (k: number, i: number) => { const o = clamp(k, 0, n - 1) * 99 + i * 3; return v(raw.data[o], raw.data[o + 1], raw.data[o + 2]); };
  const idx = (t: number) => clamp(Math.round((t - t0) / DT), 0, n - 1);
  const mid = (a: Vec3, b: Vec3) => v((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  // 3. which hand punched, and when it was longest
  let best = { e: -1, left: true, k: idx(s.defenceAtMs) };
  for (let k = idx(s.defenceAtMs - 260); k <= idx(s.defenceAtMs + 260); k++) for (const left of [true, false]) {
    const c = mid(get(k, 11), get(k, 12)), w = get(k, left ? 15 : 16), e = Math.hypot(w.x - c.x, w.z - c.z) - Math.abs(k - idx(s.defenceAtMs)) * 0.0015;
    if (e > best.e) best = { e, left, k };
  }
  const punchLeft = best.left, peakMs = t0 + best.k * DT;
  // 4. turn the whole clip so that the attack goes to the opponent
  let fx = 0, fz = 0;
  for (let k = idx(clip[0].t); k <= idx(clip[clip.length - 1].t); k += 4) { const e = mid(get(k, 7), get(k, 8)), o = get(k, 0), l = Math.hypot(o.x - e.x, o.z - e.z) || 1; fx += (o.x - e.x) / l; fz += (o.z - e.z) / l; }
  { const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l; }
  { const sh = get(best.k, punchLeft ? 11 : 12), el = get(best.k, punchLeft ? 13 : 14), w = get(best.k, punchLeft ? 15 : 16), ext = dist3(sh, w) / (dist3(sh, el) + dist3(el, w) || 1);
    const h = get(best.k, 0), dx = w.x - (sh.x + h.x) / 2, dz = w.z - (sh.z + h.z) / 2, l = Math.hypot(dx, dz) || 1, k = ease(0.8, 0.95, ext) * 0.75;
    if ((dx * fx + dz * fz) / l > 0.4) { fx = lerp(fx, dx / l, k); fz = lerp(fz, dz / l, k); const m = Math.hypot(fx, fz) || 1; fx /= m; fz /= m; } }
  const tl: number[] = []; for (let k = 0; k < n; k += 6) tl.push(dist3(mid(get(k, 11), get(k, 12)), mid(get(k, 23), get(k, 24)))); tl.sort((a, b) => a - b);
  const size = clamp(0.46 / (tl[tl.length >> 1] || 0.46), 0.75, 1.35);
  const turn = (p: Vec3) => v((-p.x * fz + p.z * fx) * size, p.y * size, -(p.x * fx + p.z * fz) * size);
  // 5. feet: where they really stood if the camera saw them, otherwise the textbook stance
  const st = stance(), seen = (i: number) => clip.reduce((a, f) => a + (f.world[i].visibility ?? 1), 0) / clip.length;
  const base = south ? { l: v(0.14, 0.86, 0.2), r: v(-0.13, 0.86, -0.22), lp: 50, rp: 10, lh: 0.045, rh: 0 } : { l: { ...st.leadFoot }, r: { ...st.rearFoot }, lp: st.leadPivot, rp: st.rearPivot, lh: 0, rh: st.rearHeel };
  const legsSeen = Math.min(seen(27), seen(28)) > 0.5, sway = new Float32Array(n * 3);
  const square = s.guiltyPart === 'legs';
  if (legsSeen) {
    let lx = 0, lz = 0, rx = 0, rz = 0; for (let k = 0; k < n; k++) { const a = turn(get(k, 27)), b = turn(get(k, 28)); lx += a.x / n; lz += a.z / n; rx += b.x / n; rz += b.z / n; }
    const ahead = south ? lz - rz : rz - lz, wide = lx - rx;
    if (wide > 0.06 && wide < 0.55 && (square || (ahead > 0.15 && ahead < 0.65))) {
      const cx = (lx + rx) / 2, cz = (lz + rz) / 2, k = square ? 1 : 0.6;
      const put = (f: Vec3, x: number, z: number) => { f.x = lerp(f.x, x - cx, k); f.z = lerp(f.z, z - cz, k); };
      put(base.l, lx, lz); put(base.r, rx, rz);
    }
    const hs: number[] = []; for (let k = 0; k < n; k++) hs.push((Math.max(get(k, 27).y, get(k, 28).y) - (get(k, 23).y + get(k, 24).y) / 2) * size); const tall = [...hs].sort((a, b) => a - b)[Math.floor(n * 0.95)];
    for (let k = 0; k < n; k++) { const a = turn(get(k, 27)), b = turn(get(k, 28)); sway[k * 3] = 0.09 * Math.tanh(-((a.x + b.x) / 2 - (lx + rx) / 2) / 0.09); sway[k * 3 + 1] = clamp(tall - hs[k], 0, 0.3); sway[k * 3 + 2] = 0.11 * Math.tanh(-((a.z + b.z) / 2 - (lz + rz) / 2) / 0.11); }
  } else if (square) { base.l.z = base.r.z = 0; base.l.x = 0.19; base.r.x = -0.19; base.lp = -4; base.rp = 4; }
  if (fixed && square) { Object.assign(base, south ? { l: v(0.14, 0.86, 0.2), r: v(-0.13, 0.86, -0.22), lp: 50, rp: 10 } : { l: v(0.13, 0.86, -0.22), r: v(-0.14, 0.86, 0.2), lp: -10, rp: -50 }); }
  // 6. rewrite every frame: own frame, feet planted, hips over them
  let sd = 0; { let mx = 0, mz = 0; for (let k = 0; k < n; k++) { mx += sway[k * 3] / n; mz += sway[k * 3 + 2] / n; } for (let k = 0; k < n; k++) sd += ((sway[k * 3] - mx) ** 2 + (sway[k * 3 + 2] - mz) ** 2) / n; }
  const quiet = 1 - clamp(Math.sqrt(sd) / 0.03, 0, 0.7), rearPunch = punchLeft === south; // add less where the recording already moves
  const T = new Table(t0, n, 99), ph = rand() * 6, hitLeft = s.openSpot.endsWith('Left') || (s.openSpot.endsWith('Front') && s.guiltyPart === 'leftArm');
  const set = (k: number, i: number, p: Vec3) => { const o = k * 99 + i * 3; T.data[o] = p.x; T.data[o + 1] = p.y; T.data[o + 2] = p.z; };
  const R = hit.map((h) => ({ ...h, head: spring(t0, n, h.at - 4, 12, 3.4, 0.52), chest: spring(t0, n, h.at + 34, 32, 1.7, 0.55), root: spring(t0, n, h.at + 75, 60, 0.95, 0.7) }));
  // how he carries his head when nothing is wrong: the middle of the time before the opening
  const quietK = Array.from({ length: 12 }, (_, i) => idx(lerp(clip[0].t, Math.max(clip[0].t, Math.min(s.openFromMs, peakMs - 200) - 150), i / 11))), middle = (f: (h: HeadAt) => number) => quietK.map((k) => f(headAt(Object.fromEntries([0, 7, 8, 11, 12].map((i) => [i, turn(get(k, i))]))))).sort((a, b) => a - b)[6];
  const calm: HeadAt = { pitch: middle((h) => h.pitch), y: middle((h) => h.y), z: middle((h) => h.z) };
  for (let k = 0; k < n; k++) {
    const t = t0 + k * DT, P: Pose = {}; for (let i = 0; i < 33; i++) P[i] = turn(get(k, i));
    const before = 1 - ease(clip[0].t - 200, clip[0].t + 60, t), after = ease(clip[clip.length - 1].t - 60, clip[clip.length - 1].t + 300, t), still = Math.max(before, after);
    const tt = t / 1000, off = v(sway[k * 3] + still * 0.012 * Math.sin(tt * 2.2 + ph), 0.03 + Math.min(0.26, sway[k * 3 + 1]) + still * 0.007 * Math.sin(tt * 4.6 + ph), sway[k * 3 + 2] + still * 0.01 * Math.sin(tt * 1.5 + ph * 2));
    // weight goes into the punch and comes back after it, then settles; he breathes and stays on his knees
    const ld = ease(peakMs - 270, peakMs - 10, t) * (1 - ease(peakMs + 70, peakMs + 560, t)), rb = bump(peakMs + 300, peakMs + 560, peakMs + 600, peakMs + 1050, t);
    off.z += quiet * (-0.034 * ld + 0.02 * rb + 0.006 * Math.sin(tt * 1.9 + ph)); off.x += quiet * ((punchLeft ? -1 : 1) * 0.016 * ld + 0.009 * Math.sin(tt * 2.6 + ph * 1.7));
    off.y += quiet * (0.02 * ld - 0.006 * rb + 0.007 * Math.sin(tt * 7.4 + ph) * (1 - 0.6 * ld));
    const air = 0.0045 * Math.sin(tt * 3.6 + ph * 0.7);
    const hc = mid(P[23], P[24]); for (let i = 0; i < 23; i++) P[i].y -= air; for (let i = 0; i < 33; i++) { P[i].x += off.x - hc.x; P[i].y += off.y - hc.y; P[i].z += off.z - hc.z; }
    if (fixed) { if (s.guiltyPart === 'head') levelHead(P, calm); correct(P, s, { punchLeft, peakMs, t, hitLeft, land, south }); }
    // the blow: the head goes first, then the chest, then the weight
    const root = mid(P[23], P[24]);
    for (const r of R) {
      const a = r.power * r.head[k], c = r.power * r.chest[k], w = r.power * r.root[k], dir = /Hook/.test(r.punch) ? (r.punch === 'leadHook' ? 1 : -1) : 0, up = /Upper/.test(r.punch) ? 1 : 0;
      const guard = fixed ? 0.3 : 1;
      for (let i = 0; i < 23; i++) { const q = P[i], h = clamp((root.y - q.y) / 0.5, 0, 1.3); // the trunk bends from the hips up
        if (r.body) { q.z -= 0.05 * c * guard * h; q.y += 0.035 * c * guard * h; } else { q.x += dir * 0.035 * c * guard * h; q.z += (dir ? 0.012 : 0.04) * c * guard * h; } }
      { // the shoulders are pulled round after the head
        const w = (dir ? dir * 13 : r.twist * 8) * rad * c * guard, sm = mid(P[11], P[12]), cw = Math.cos(w), sw = Math.sin(w);
        for (let i = 0; i < 23; i++) { const x = P[i].x - sm.x, z = P[i].z - sm.z; P[i].x = sm.x + x * cw - z * sw; P[i].z = sm.z + x * sw + z * cw; }
      }
      if (!r.body) {
        const sm = mid(P[11], P[12]), nk = v(sm.x, sm.y - 0.1, sm.z), y = (dir ? dir * 38 : r.twist * 20) * rad * a * guard, pt = -(dir ? 4 : up ? 24 : 19) * rad * a * guard, rl = dir * 12 * rad * a * guard;
        const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(pt), sp = Math.sin(pt), cr = Math.cos(rl), sr = Math.sin(rl);
        for (const i of FACE) { let x = P[i].x - nk.x, yy = P[i].y - nk.y, z = P[i].z - nk.z;
          [yy, z] = [yy * cp - z * sp, yy * sp + z * cp]; [x, z] = [x * cy - z * sy, x * sy + z * cy]; [x, yy] = [x * cr - yy * sr, x * sr + yy * cr];
          P[i] = v(nk.x + x + dir * 0.022 * a * guard, nk.y + yy, nk.z + z + (dir ? 0.006 : 0.042) * a * guard); }
      }
      for (let i = 0; i < 25; i++) { P[i].x += dir * 0.065 * w * guard; P[i].z += (dir ? 0.02 : 0.065) * w * guard; P[i].y += 0.022 * w * guard; }
      if (fixed) { const h = hitLeft ? ARM.l : ARM.r; for (const i of h.slice(1)) { P[i].x += dir * 0.025 * a; P[i].z += (dir ? 0.005 : 0.03) * a; } }
    }
    // too late: the hand that was missing comes up now
    if (hit.length && !fixed && hit[0].power > 0.3 && s.guiltyPart.endsWith('Arm')) raise(P, s.guiltyPart === 'leftArm', 0.85 * ease(land + 95, land + 400, t), 0.1);
    // a small step to catch the balance
    const st0 = land + 120, m = hit.length && !fixed ? ease(st0, st0 + 260, t) * hit[0].power : 0, lift = hit.length && !fixed ? Math.sin(Math.PI * clamp((t - st0) / 260, 0, 1)) ** 2 * 0.03 * hit[0].power : 0;
    const side = /Hook/.test(hit[0]?.punch ?? '') ? (hit[0].punch === 'leadHook' ? 0.1 : -0.09) : 0, rear = south ? 'l' : 'r';
    for (const f of ['l', 'r'] as const) { const b = base[f], on = f === rear ? 1 : 0, p0 = f === 'l' ? base.lp : base.rp, tw = square ? 0 : on * (rearPunch ? 26 : 7) * ld * quiet, p1 = p0 - Math.sign(p0) * tw, dx = 0.105 * (Math.sin(p0 * rad) - Math.sin(p1 * rad)), dz = 0.105 * (Math.cos(p1 * rad) - Math.cos(p0 * rad)); // the back foot turns on its ball
      addLeg(P, f === 'l', v(b.x + dx + side * m * on, b.y - lift * on, b.z + dz + 0.06 * m * on), p1, (f === 'l' ? base.lh : base.rh) + on * ld * quiet * (rearPunch ? 0.035 : 0.01)); }
    for (let i = 0; i < 33; i++) set(k, i, P[i]);
  }
  T.smooth(() => 9);
  const o = idx(s.defenceAtMs) * 99 + (punchLeft ? 15 : 16) * 3;
  return { facing: { x: fx, z: fz }, size, table: T, punchLeft, peakMs, reach: Math.max(0.3, -T.data[o + 2]) + 0.1 };
}

/** The same exchange without the mistake. */
interface HeadAt { /** nose below (+) or above (-) the ears (rad) */ pitch: number; /** ears seen from the middle of the shoulders */ y: number; z: number }
function headAt(P: Pose): HeadAt {
  const e = v((P[7].x + P[8].x) / 2, (P[7].y + P[8].y) / 2, (P[7].z + P[8].z) / 2), o = P[0];
  return { pitch: Math.atan2(o.y - e.y, Math.hypot(o.x - e.x, o.z - e.z) || 0.01), y: e.y - (P[11].y + P[12].y) / 2, z: e.z - (P[11].z + P[12].z) / 2 };
}
/** Chin down and eyes up again: the head goes back to how he carries it when nothing is wrong. */
function levelHead(P: Pose, calm: HeadAt) {
  const h = headAt(P), ex = (P[7].x + P[8].x) / 2, ey = (P[7].y + P[8].y) / 2, ez = (P[7].z + P[8].z) / 2, l = Math.hypot(P[0].x - ex, P[0].z - ez) || 1, fx = (P[0].x - ex) / l, fz = (P[0].z - ez) / l;
  const a = calm.pitch - h.pitch, c = Math.cos(a), s = Math.sin(a), dy = (calm.y - h.y) * 0.8, dz = (calm.z - h.z) * 0.8;
  for (const i of FACE) {
    const x = P[i].x - ex, y = P[i].y - ey, z = P[i].z - ez, f = x * fx + z * fz, side = [x - f * fx, z - f * fz], g = f * c - y * s;
    P[i] = v(ex + side[0] + g * fx, ey + f * s + y * c + dy, ez + side[1] + g * fz + dz);
  }
}

function correct(P: Pose, s: CounterScript, c: { punchLeft: boolean; peakMs: number; t: number; hitLeft: boolean; land: number; south: boolean }) {
  const g = s.guiltyPart, back = ease(c.peakMs + 30, Math.min(c.peakMs + 330, Math.max(c.peakMs + 230, c.land - 60)), c.t);
  if (g === 'head' || g === 'torso') { // weight stays between the feet
    const hc = v((P[23].x + P[24].x) / 2, 0, (P[23].z + P[24].z) / 2), m = v((P[11].x + P[12].x) / 2, 0, (P[11].z + P[12].z) / 2);
    const lx = m.x - hc.x, lz = m.z - hc.z, l = Math.hypot(lx, lz), k = l > 0.07 ? (l - 0.07 - (l - 0.07) * 0.15) / l : 0;
    for (let i = 0; i < 23; i++) { P[i].x -= lx * k; P[i].z -= lz * k; }
  }
  if (g === 'legs') { // turned side on again
    const a = -Math.atan2(P[11].z - P[12].z, P[11].x - P[12].x) + (c.south ? 38 : -38) * rad, k = 1 - ease(c.peakMs - 300, c.peakMs - 80, c.t) * (1 - back), cs = Math.cos(a * k), sn = Math.sin(a * k), hx = (P[23].x + P[24].x) / 2, hz = (P[23].z + P[24].z) / 2;
    for (const i of [11, 12, 13, 14, 23, 24]) { const x = P[i].x - hx, z = P[i].z - hz; P[i] = v(hx + x * cs - z * sn, P[i].y, hz + x * sn + z * cs); }
  }
  for (const left of [true, false]) {
    const punching = left === c.punchLeft, mine = g === (left ? 'leftArm' : 'rightArm') || left === c.hitLeft || g === 'head' || g === 'torso' || g === 'legs';
    if (!mine) continue;
    raise(P, left, punching ? back : 1, punching ? 0 : 0.12);
  }
}
/** Bring a hand back to the chin by the weight w. */
function raise(P: Pose, left: boolean, w: number, keep: number) {
  if (w <= 0) return;
  const ids = left ? ARM.l : ARM.r;
    const n = P[LM.nose], ear = v((P[7].x + P[8].x) / 2, 0, (P[7].z + P[8].z) / 2), yw = Math.atan2(n.x - ear.x, -(n.z - ear.z)) * 0.6, x0 = (left ? 1 : -1) * 0.1, z0 = -0.07;
    const G = v(n.x + x0 * Math.cos(yw) - z0 * Math.sin(yw), n.y + 0.1, n.z + x0 * Math.sin(yw) + z0 * Math.cos(yw)), W = P[ids[2]], S = P[ids[0]];
    const dx = lerp(G.x, W.x, keep) - W.x, dy = lerp(G.y, W.y, keep) - W.y, dz = lerp(G.z, W.z, keep) - W.z;
    const E = P[ids[1]], e1 = v((S.x + G.x) / 2 + x0 * 1.1, (S.y + G.y) / 2 + 0.2, (S.z + G.z) / 2 + 0.02);
    P[ids[1]] = v(lerp(E.x, e1.x, w), lerp(E.y, e1.y, w), lerp(E.z, e1.z, w));
    for (const i of ids.slice(2)) { P[i].x += dx * w; P[i].y += dy * w; P[i].z += dz * w; }
}

/** Gloves are solid: a hand that would sink into its owner's head or neck is held off it, softly. */
function keepOff(P: Pose): Pose {
  const e = head(P), n = P[LM.nose], sh = v((P[11].x + P[12].x) / 2, (P[11].y + P[12].y) / 2 - 0.02, (P[11].z + P[12].z) / 2 - 0.02), l = Math.hypot(n.x - e.x, n.z - e.z) || 1, fx = (n.x - e.x) / l, fz = (n.z - e.z) / l, top = v(e.x + fx * 0.02, e.y - 0.02, e.z + fz * 0.02);
  for (const ids of [ARM.l, ARM.r]) {
    const w = P[ids[2]], el = P[ids[1]], k = dist3(w, el) || 1, g = v(w.x + ((w.x - el.x) / k) * 0.09, w.y + ((w.y - el.y) / k) * 0.09, w.z + ((w.z - el.z) / k) * 0.09);
    const ax = v(sh.x - top.x, sh.y - top.y, sh.z - top.z), u0 = ((g.x - top.x) * ax.x + (g.y - top.y) * ax.y + (g.z - top.z) * ax.z) / (ax.x ** 2 + ax.y ** 2 + ax.z ** 2), u = 1 - 0.12 * Math.log(1 + Math.exp((1 - Math.max(-1, u0)) / 0.12)), c = v(top.x + ax.x * u, top.y + ax.y * u, top.z + ax.z * u);
    const d = dist3(g, c) || 1e-3, r = 0.162, q = 0.024, e1 = r - d, push = e1 > 8 * q ? e1 : q * Math.log(1 + Math.exp(e1 / q)); if (push < 1e-4) continue;
    let dx = (g.x - c.x) / d + fx * 0.9, dy = (g.y - c.y) / d * 0.4, dz = (g.z - c.z) / d + fz * 0.9; const m = Math.hypot(dx, dy, dz) || 1; dx /= m; dy /= m; dz /= m;
    for (const i of ids.slice(2)) P[i] = v(P[i].x + dx * push, P[i].y + dy * push, P[i].z + dz * push);
    P[ids[1]] = v(el.x + dx * push * 0.5, el.y, el.z + dz * push * 0.5);
  }
  return P;
}

// ---------------------------------------------------------------- timing
/** From the first visible movement to contact, for an experienced amateur (ms). */
const COMMIT: Record<CounterPunch, number> = { jab: 230, cross: 290, leadHook: 310, rearHook: 350, leadUppercut: 330, rearUppercut: 350 };
/** punches speed up all the way: the glove is fastest as it arrives */
const SNAP = 1.6;
/** Progress (0..0.9) of a lesson move after the fraction s of its way. Going by the glove's path and not by
 * the move's own clock keeps the glove from stalling where its arc turns the corner. */
const paths = new Map<DemoMove, number[]>();
function along(m: DemoMove, left: boolean, s: number): number {
  let p = paths.get(m);
  if (!p) {
    p = [0]; let a: Vec3 | null = null;
    for (let i = 0; i <= 90; i++) { const b = bodyAt(m, i / 100), w = (left ? b.lw : b.rw) as Vec3; if (a) p.push(p[i - 1] + dist3(a, w) + 0.0045); a = w; }
    paths.set(m, p);
  }
  const want = s * p[90]; let i = 0; while (i < 89 && p[i + 1] < want) i++;
  return (i + clamp((want - p[i]) / (p[i + 1] - p[i]), 0, 1)) / 100;
}
const LOAD: Record<CounterPunch, number> = { jab: 60, cross: 70, leadHook: 100, rearHook: 100, leadUppercut: 120, rearUppercut: 120 };

export function planTiming(s: CounterScript, vary = 0): CounterTiming {
  if (!s.counter.length) { const at = s.openFromMs + (s.reactionMs ?? 260); return { startMs: at, landMs: at + 520, inWindow: false, read: false, lateByMs: 0 }; } // he sees it and lets it go
  const first = s.counter[0]?.punch ?? 'cross', commit = COMMIT[first] * (1 + vary * 0.1), learned = Math.min(90, (s.seenBefore ?? 0) * 22);
  const react = clamp((s.reactionMs ?? 230) + vary * 42 - learned, 130, 600), ready = s.defenceAtMs + (s.defence === 'none' ? -60 : s.defence === 'stepBack' || s.defence === 'pivot' ? 90 : 50), margin = 25;
  let start = Math.max(s.openFromMs + react, ready), read = false;
  if (s.result !== 'late' && start + commit > s.openToMs - margin) { const early = Math.max(s.openToMs - margin - commit, ready); if (early < start) { read = early < s.openFromMs + Math.min(react, 150); start = early; } }
  if (s.result === 'late') start = Math.max(start, s.openToMs + 70 - commit);
  if ((s.result === 'clean' || s.result === 'partial') && start + commit > s.openToMs) { // he knew it was coming and goes with the punch
    start = Math.max(s.openFromMs + 5, s.openToMs - (s.result === 'partial' ? 8 : margin)) - commit; read = start < s.openFromMs + Math.min(react, 150);
  }
  const land = start + commit;
  return { startMs: start, landMs: land, inWindow: land >= s.openFromMs && land <= s.openToMs, read, lateByMs: Math.max(0, Math.round(land - s.openToMs)) };
}

// ---------------------------------------------------------------- the opponent
interface Blow { punch: CounterPunch; body: boolean; land: number; left: boolean; commit: number }
interface Step { a: number; b: number; x: number; z: number; leadFirst: boolean; w?: number }

export interface Contact { t: number; left: boolean; punch: CounterPunch; body: boolean; spot: CounterScript['openSpot']; from: number; glove: 'l' | 'r' | null; power: number; miss: Vec3; /** stopped on a glove, or (to the body) short of the target */ safe: boolean }
export interface Duel {
  t0: number; t1: number; timing: CounterTiming; dist: number;
  /** empty when he sees the opening and lets it go */
  contacts: Contact[];
  /** the moment and place the story is about, also without a punch */
  focus: Contact;
  phases: { p: CounterPhase; t: number }[];
  /** poses at any moment (ms), each in his own frame */
  user(t: number): Pose; opponent(t: number): Pose;
  /** share of the small aiming correction that is in the punch by now (0..1) */
  spread(t: number, c: Contact): number;
  /** the last centimetre: how firmly the glove is held to the contact point (0..1) */
  pull(t: number, c: Contact): number;
  /** the opponent's hand meeting the user's punch (parry, catch, block): weight and which hand */
  guardPull(t: number): number; guardLeft: boolean; userPunchLeft: boolean;
  /** the user's direction in the recording (landmark axes) and the scale from the recording to this scene */
  facing: { x: number; z: number }; size: number;
  /** 0..1 strain on the opponent's face */
  effort(t: number): number;
}
/** A point in one fighter's frame, seen from the other's. */
export const toOther = (p: Vec3, dist: number): Vec3 => v(-p.x, p.y, -p.z - dist);

const head = (P: Pose) => v((P[7].x + P[8].x) / 2, (P[7].y + P[8].y) / 2, (P[7].z + P[8].z) / 2);
/** Roughly where a blow lands, from landmarks (the scene uses the model's real skin). */
export function spotOf(P: Pose, name: CounterScript['openSpot']): Vec3 {
  const L = name.endsWith('Left') ? 1 : name.endsWith('Right') ? -1 : 0;
  if (name.startsWith('body')) { const a = P[LM.leftShoulder], b = P[LM.rightShoulder], c = P[LM.leftHip], d = P[LM.rightHip], m = L > 0 ? [a, c] : L < 0 ? [b, d] : [a, d]; return v((m[0].x + m[1].x) / 2, lerp(m[0].y, m[1].y, 0.55), (m[0].z + m[1].z) / 2 - 0.08); }
  const h = head(P), n = P[LM.nose], l = Math.hypot(n.x - h.x, n.z - h.z) || 1, f = [(n.x - h.x) / l, (n.z - h.z) / l], tmp = name.startsWith('temple');
  const fw = tmp ? 0.05 : L ? 0.06 : 0.09; return v(h.x + f[0] * fw - f[1] * L * 0.06, h.y + (tmp ? -0.03 : 0.085), h.z + f[1] * fw + f[0] * L * 0.06);
}
/** From the contact point to the middle of the glove that hits it (user's frame). */
export function gloveOffset(p: CounterPunch, r = 0.06): Vec3 {
  if (p === 'leadHook') return v(-0.94 * r, 0, -0.34 * r);
  if (p === 'rearHook') return v(0.94 * r, 0, -0.34 * r);
  if (/Upper/.test(p)) return v(0, 0.72 * r, -0.7 * r);
  return v(0, 0.06 * r, -r);
}

/** level and dip: how deep; side: head off the line; over: weight over the front foot; away: how he makes room (x, z) */
const FORMS = [
  { yaw: -5, level: 0, dip: 0, side: 0, over: 0, long: 0, arc: 1, def: 1, away: [0, 0.26] },
  { yaw: 8, level: 0.11, dip: 0.09, side: 0.085, over: 0.02, long: 0, arc: 1.15, def: 1.5, away: [0, 0.13] },
  { yaw: -19, level: 0.04, dip: 0.02, side: -0.02, over: 0.07, long: 0.08, arc: 1.2, def: 0.8, away: [-0.05, 0.32] },
  { yaw: 4, level: -0.015, dip: 0, side: 0.02, over: -0.05, long: -0.07, arc: 0.75, def: 1.2, away: [0.1, 0.16] },
  { yaw: 27, level: 0.05, dip: 0.04, side: 0.05, over: 0.03, long: 0.03, arc: 0.95, def: 0.95, away: [0.14, 0.2] },
];

export function planDuel(s: CounterScript, mode: 'mistake' | 'fixed'): Duel {
  const R = rng((s.seed ?? 1) + 17), r1 = () => R() * 2 - 1, fixed = mode === 'fixed', style = s.style ?? 'counterpuncher';
  const timing = planTiming(s, r1()), late = !timing.inWindow && timing.lateByMs > 0;
  const ghost = !s.counter.length;
  const counters = s.counter.length ? s.counter.slice(0, 2) : [{ punch: 'cross' as const, target: 'head' as const }];
  const gap = 300 + 40 * r1(), power = s.result === 'partial' ? 0.5 : late ? 0.25 : 0.9 + 0.12 * R();
  const blows: Blow[] = counters.map((c, i) => ({ punch: c.punch, body: c.target === 'body', land: timing.landMs + i * gap, left: c.punch === 'jab' || c.punch.startsWith('lead'), commit: COMMIT[c.punch] + LOAD[c.punch] }));
  const land = blows[0].land, last = blows[blows.length - 1].land;
  const t0 = Math.min(s.defenceAtMs - 1500, (s.clip[0]?.t ?? 0) - 250) - 150 * R(), t1 = last + 1750, n = Math.ceil((t1 - t0) / DT) + 4;
  const guarded = fixed || late;
  const U = userTable(s, t0, n, fixed, land, ghost ? [] : blows.map((b, i) => ({ punch: b.punch, twist: /Upper/.test(b.punch) ? 0 : s.openSpot.endsWith('Left') ? -1 : s.openSpot.endsWith('Right') ? 1 : 0.3 * r1(), body: b.body, power: guarded && b.body ? 0 : power * (i ? 0.8 : 1), at: b.land })), R);
  const ub = new Float32Array(99);
  const user = (t: number): Pose => { U.table.read(t, ub); const P: Pose = {}; for (let i = 0; i < 33; i++) P[i] = v(ub[i * 3], ub[i * 3 + 1], ub[i * 3 + 2]); return keepOff(P); };

  // --- distance: without a defence the user's punch would have reached him
  const dist = clamp(U.reach + 0.2 + 0.02 * r1() - (style === 'pressure' ? 0.03 : 0), 0.82, 1.42);

  // --- five ways of throwing the same counter: tall, from below, lunging, close, off to the side
  const form = FORMS[((((s.seed ?? 1) - 1) % FORMS.length) + FORMS.length) % FORMS.length], yaw = (form.yaw + 5 * r1()) * (blows[0].left ? 1 : -1);
  // --- his habits for this attempt. `guard`: high and tight, normal, or lead hand low and relaxed
  const guard = [[-0.02, -0.015], [0.015, 0.01], [0.085, 0.015]][Math.floor(R() * 3)], leave = [[0, 0.22], [0.17, 0.12], [-0.16, 0.14], [0.04, 0.06]][Math.floor(R() * 4)];
  const q = { hip: 1 + 0.16 * r1(), arc: form.arc * (1 + 0.1 * r1()), high: 0.035 * r1(), slow: 1 + 0.14 * r1(), guardL: v(0.025 * r1(), guard[0] + 0.015 * r1(), 0.035 * r1() - guard[0] * 0.3), guardR: v(0.015 * r1(), guard[1] + 0.02 * r1(), 0.02 * r1()),
    chest: 8 * r1(), drop: 0.045 * R(), lean: 0.03 * r1(), over: 0.1 + 0.18 * R(), back: 1 + 0.25 * r1(), loose: 0.6 + 0.8 * R(), def: form.def * (1 + 0.1 * r1()), early: 30 * r1(), angle: 5 * r1(), sit: 0.02 + 0.05 * R(), swayH: 0.6 * r1(), idle: 1 + 0.7 * R(), tilt: 0.03 * r1() };
  const all = loadTakes(), idles = all.filter((t) => t.kind === 'idle'), ia = idles[Math.floor(R() * idles.length)], ib = idles[Math.floor(R() * idles.length)], i0 = R() * 1.2, i1 = R() * 1.2;
  const pick = blows.map((b) => { const c = all.filter((t) => t.kind === b.punch); return c.length && !b.body ? c[Math.floor(R() * c.length)] : null; }), rate = blows.map(() => 1 + 0.07 * r1());

  // --- defence
  const out = (s.defence === 'roll' ? 430 : 330) * q.slow, go0 = land - blows[0].commit * 0.75, dB = Math.min(s.defenceAtMs + 10, go0 - 20), dA = dB - out + q.early * 0.5, hold = Math.max(dB + 20, go0);
  const room = clamp((land - s.defenceAtMs - 60) / 330, 0.15, 1); // when he goes with the punch there's no time for a full step away
  const outside: DemoMove = U.punchLeft ? 'slipRight' : 'slipLeft', inside: DemoMove = U.punchLeft ? 'slipLeft' : 'slipRight';
  const defMove: [DemoMove, number] | null = ({ stepBack: ['pullBack', 0.45], slipOutside: [outside, 1], slipInside: [inside, 1], roll: ['roll', 1], duck: ['duck', 1], pivot: [outside, 0.45], parry: [outside, 0.3], catch: ['pullBack', 0.25], block: ['duck', 0.22], none: null } as const)[s.defence] as [DemoMove, number] | null;
  const handsOn = s.defence === 'parry' || s.defence === 'catch' || s.defence === 'block', guardLeft = s.defence === 'block' ? !U.punchLeft : false;
  const defU = (t: number) => s.defence === 'roll' ? 2 * ease(dA, Math.max(dB + 200, hold + 120), t) : ease(dA, dB, t) + ease(hold, hold + 330, t);

  // --- feint or probing half step before the user commits
  const tease = style !== 'pressure' && (R() < 0.75 || timing.read || (s.seenBefore ?? 0) > 0), f0 = Math.max(t0 + 120, dA - 900 + 120 * R()), f1 = f0 + 210 + 50 * R();

  const rows = new Table(t0, n, B.N), zero = new Float32Array(B.N), cur = new Float32Array(B.N), seg = new Float32Array(B.N), late1 = new Float32Array(B.N);
  toRow(stance(), zero);
  const make = (ox: number, oz: number, low: number, rise: number, from = 0, to = n) => {
    const bx = room * (s.defence === 'pivot' ? (U.punchLeft ? -0.2 : 0.2) : s.defence === 'stepBack' ? form.away[0] * (blows[0].left ? 1 : -1) : 0), bz = room * (s.defence === 'stepBack' ? form.away[1] : s.defence === 'pivot' ? 0.06 : 0);
    const steps: Step[] = [];
    if (tease) { steps.push({ a: f0, b: f0 + 290, x: 0, z: -0.055, leadFirst: true }, { a: f1 + 120, b: f1 + 440, x: 0, z: 0.055, leadFirst: false }); }
    if (bx || bz) steps.push({ a: s.defenceAtMs - 340, b: s.defenceAtMs + 70, x: bx, z: bz, leadFirst: false });
    const inA = Math.max(land - blows[0].commit - 110, bx || bz ? s.defenceAtMs + 60 : land - 460); // he steps in with the counter
    steps.push({ a: Math.min(inA, land - 290), b: land + 70, x: ox - bx, z: oz - bz, leadFirst: oz - bz < 0.02, w: ghost ? 0 : yaw });
    steps.push({ a: last + 190, b: last + 590, x: leave[0] - ox * 0.6, z: leave[1] - oz, leadFirst: false, w: ghost ? 0 : -yaw });
    for (let i = from; i < to; i++) {
      const t = t0 + i * DT, sec = (t - t0) / 1000; cur.set(zero);
      const busy = Math.max(...(ghost ? [] : blows).map((b) => bump(b.land - b.commit - 80, b.land - b.commit + 120, b.land + 200, b.land + 620, t)), 0.6 * bump(dA - 60, dA + 160, dB, dB + 250, t));
      // guard shape, quiet captured movement, breathing on the knees
      cur[B.chest] += q.chest; cur[B.drop] += q.drop; cur[B.leanX] += q.lean;
      for (const [h, g] of [[B.lh, q.guardL], [B.rh, q.guardR]] as const) { cur[h] += g.x; cur[h + 1] += g.y; cur[h + 2] += g.z; }
      const tri = (x: number, m: number) => { const y = x % (2 * m); return y > m ? 2 * m - y : y; }, mix = 0.5 - 0.5 * Math.cos(sec * 1.1 + i0 * 5), amp = (1 - 0.75 * busy) * q.idle;
      for (let c = 0; c < 24; c++) if (c !== B.leadPivot && c !== B.rearPivot && c !== B.leadHeel) {
        const x = lerp(takeAt(ia, tri(i0 + sec * 0.62, 2.4), c), takeAt(ib, tri(i1 + sec * 0.7, 2.4), c), mix);
        cur[c] += amp * x * (c < 2 ? 0.16 : c === B.headYaw || c === B.headPitch ? 0.22 : c >= B.lh ? 0.2 * q.loose : c === B.drop ? 0.2 : 0.24);
      }
      cur[B.drop] += amp * 0.008 * (0.5 - 0.5 * Math.cos(sec * (10.4 + q.high * 60) + i1 * 4));
      const addMove = (m: DemoMove, u: number, k: number, arms = 1) => { toRow(bodyAt(m, clamp(u, 0, 2)), seg); for (let c = 0; c < B.leadX; c++) cur[c] += (seg[c] - zero[c]) * k * (c >= B.lh && c < B.liftL ? arms : 1); };
      // feint: the shoulder and knee of a jab that never comes
      if (tease) { const f = bump(f0 + 20, f1 - 60, f1, f1 + 260, t); if (f > 0) addMove('jab', f * 0.42, 0.8, 0.9); }
      if (defMove) addMove(defMove[0], defU(t), defMove[1] * q.def);
      if (s.defence === 'block' || s.defence === 'catch' || s.defence === 'parry') { const g = bump(dA + 60, dB - 10, dB + 60, dB + 300, t), h = guardLeft ? B.lh : B.rh; cur[h + 1] -= 0.05 * g; cur[h + 2] -= (s.defence === 'block' ? 0 : 0.1) * g; }
      // his own way of getting out of the way: some head movement comes along
      cur[B.leanX] += 0.07 * q.swayH * bump(dA, dB, hold, hold + 330, t); cur[B.tilt] += q.tilt * bump(dA, dB, hold, hold + 330, t);
      // punches
      if (ghost) addMove('jab', 0.34 * bump(land - 480, land - 330, land - 290, land - 40, t), 0.8, 0.7); // the shoulder twitches, the hand stays home
      else blows.forEach((b, bi) => {
        const T = pick[bi], h = b.left ? B.lh : B.rh, o = b.left ? B.rh : B.lh;
        // tension builds before he goes: he sits into his legs and the hand settles a touch
        const pre = bump(b.land - b.commit - 170, b.land - b.commit + 10, b.land - b.commit + 60, b.land - 60, t); cur[B.drop] += q.sit * pre; cur[B.headX] += 0.02 * q.swayH * pre; cur[h + 1] += 0.012 * pre * q.loose; cur[h + 2] += 0.01 * pre;
        if (T) {
          const x = T.land - 0.022 + ((t - b.land) / 1000) * rate[bi], w = bump(0.02, 0.24, T.n / T.hz - 0.3, T.n / T.hz - 0.02, x); if (w <= 0) return;
          for (let c = 0; c < B.lh; c++) {
            let y = takeAt(T, x, c); if (c === B.headPitch) y += 20; if (c === B.headYaw) y *= 0.4; if (c === B.rearPivot) y = clamp(y, -62, 5); if (c === B.leadPivot) y = clamp(y, -45, 0); if (c === B.leadHeel || c === B.rearHeel) y = clamp(y, 0, 0.1);
            const k = c < 2 ? q.hip : c === B.rootZ || c === B.rootX ? 0.7 : c === B.drop ? 0.7 : c >= 7 && c <= 9 ? 0.6 : 0.9; cur[c] += w * (y - zero[c]) * k;
          }
          // the punching hand leaves the guard with the punch and not before; the other one mostly stays home
          const go = bump(T.land - 0.3, T.land - 0.12, T.land + 0.1, T.land + 0.42, x), bh = b.left ? B.lb : B.rb;
          for (let a = 0; a < 3; a++) { cur[h + a] += go * (takeAt(T, x, h + a) - cur[h + a]); cur[bh + a] += go * (takeAt(T, x, bh + a) - cur[bh + a]); cur[o + a] += w * 0.22 * q.loose * (takeAt(T, x, o + a) - cur[o + a]) * (a === 1 ? 0.6 : 1); }
          if (b.left) cur[B.liftL] += 0.035 * go; else cur[B.liftR] += 0.02 * go; cur[B.tuck] += 0.015 * w;
        } else {
          const move = (b.punch + (b.body && !/Upper/.test(b.punch) ? 'Body' : '')) as DemoMove, back = 470 * q.back, dwell = /Hook/.test(b.punch) ? 80 : 40, a0 = b.land - b.commit * q.slow, a1 = b.land - b.commit * 0.66, x = t < b.land ? along(move, b.left, clamp((t - a0) / (b.land - a0), 0, 1) ** 2.2) : t < b.land + dwell ? lerp(0.9, 1, (t - b.land) / dwell) : 1 + clamp((t - b.land - dwell) / (back * (dwell < 80 ? 0.7 : 1)), 0, 1) ** (dwell < 80 ? 0.8 : 1);
          if (x <= 0 || x >= 2) return;
          // floor, hips, chest, and the hand whips round last
          toRow(bodyAt(move, x), seg); 
          if (t < b.land + 1 && /Hook/.test(b.punch)) { // one round arc, quicker and quicker; the elbow comes up with it
            toRow(bodyAt(move, 0.9), late1); const l = clamp((t - b.land + 215 * q.slow) / (215 * q.slow), 0, 1), z = l ** 2.7, sd = b.left ? 1 : -1, e = b.left ? B.lb : B.rb, w = ease(b.land - b.commit - 30, b.land - 45, t);
            for (let a = 0; a < 3; a++) {
              const g = zero[h + a], f = late1[h + a] - (a === 2 ? 0.09 : 0), m = (g + f) / 2 + [sd * 0.27 * q.arc, -0.01, -0.02][a];
              seg[h + a] = (1 - z) * (1 - z) * g + 2 * z * (1 - z) * m + z * z * f; seg[e + a] = lerp(zero[e + a], late1[e + a], w);
            }
          } else if (/Hook/.test(b.punch)) { // through the target and round, not up to it: then the arm folds and comes home
            toRow(bodyAt(move, 0.9), late1); const u = 1 - (1 - clamp((t - b.land) / 140, 0, 1)) ** 2.5, hm = ease(b.land + 65, b.land + 65 + back * 0.8, t), sd = b.left ? 1 : -1, e = b.left ? B.lb : B.rb;
            for (let a = 0; a < 3; a++) { seg[h + a] = lerp(late1[h + a] - (a === 2 ? 0.09 : 0) + [-sd * 0.25, 0.03, 0.12][a] * u, zero[h + a], hm); seg[e + a] = lerp(late1[e + a], zero[e + a], hm); }
          } else if (t < b.land && !/Hook/.test(b.punch)) { toRow(bodyAt(move, along(move, b.left, clamp((t - a1) / (b.land - a1), 0, 1) ** SNAP)), late1); for (let c = h; c < h + 3; c++) seg[c] = late1[c]; }
          for (let c = 0; c < B.leadX; c++) {
            let d = seg[c] - zero[c]; if (c < 2) d *= q.hip * (t > b.land ? 1 + q.over * bump(b.land, b.land + 90, b.land + 140, b.land + 420, t) : 1);
            if (c === h + 1) d -= q.high * bump(0.1, 0.5, 0.7, 1, x);
            if (c >= o && c < o + 3) d *= 0.6; cur[c] += d;
          }
          const op = bump(b.land - 200, b.land - 40, b.land + 40, b.land + 320, t); cur[o + 1] += 0.02 * op * q.loose; cur[o + 2] += 0.015 * op;
        }
        { // his level, his line and his range at contact
          const k = bump(b.land - b.commit - 90, b.land - b.commit * 0.5, b.land - b.commit * 0.42, b.land - 25, t), at = bump(b.land - b.commit, b.land - 60, b.land + 70, b.land + 420, t), sd = b.left ? 1 : -1;
          cur[B.drop] += form.dip * k + form.level * at; cur[B.leanX] += sd * (form.side * at + 0.5 * form.dip * k); cur[B.tilt] += sd * 0.35 * form.side * at; cur[B.leanZ] -= form.over * at; cur[B.rootZ] -= 0.5 * form.over * at;
          cur[h + 2] -= form.long * at * (T ? (form.long > 0 ? 0 : 0.6) : 1);
        }
        { // thrown from a little to one side: hips, chest and arm turn together
          const w = q.angle * bump(b.land - b.commit, b.land - 70, b.land + 60, b.land + 430, t), c = Math.cos(w * rad), z = Math.sin(w * rad); cur[B.hips] += w; cur[B.chest] += w;
          for (const i of [B.lh, B.rh]) { const x = cur[i], y = cur[i + 2]; cur[i] = x * c - y * z; cur[i + 2] = x * z + y * c; }
        }
        cur[h + 1] += rise * bump(b.land - b.commit, b.land - 50, b.land + 60, b.land + 360, t); cur[(b.left ? B.lb : B.rb) + 1] += rise * 0.6 * bump(b.land - b.commit, b.land - 50, b.land + 60, b.land + 360, t);
        cur[B.drop] += low * bump(b.land - b.commit, b.land - 60, b.land + 60, b.land + 380, t) * (bi ? 0.8 : 1);
      });
      // afterwards: balance, hands reset, a small nod
      const bal = bump(last + 120, last + 330, last + 380, last + 800, t); cur[B.leanX] += 0.012 * r0(q) * bal; cur[B.rootX] += 0.01 * r0(q) * bal;
      cur[B.headPitch] -= 7 * bump(last + 850, last + 1010, last + 1040, last + 1300, t) * (q.over > 0.17 ? 1 : 0.25);
      const set = bump(last + 600, last + 760, last + 800, last + 1050, t); cur[B.lh + 1] -= 0.02 * set * q.loose; cur[B.rh + 1] -= 0.025 * set * q.loose; cur[B.lh] -= 0.012 * set;
      // feet and weight
      const st = stance(), lf = v(st.leadFoot.x, 0, st.leadFoot.z), rf = v(st.rearFoot.x, 0, st.rearFoot.z); let ll = 0, rl = 0, lw = 0, rw = 0, turnBy = 0;
      for (const p of steps) {
        const L = p.b - p.a, size = Math.hypot(p.x, p.z); if (size < 1e-3 && !p.w) continue;
        const A = ease(p.a + L * 0.05, p.a + L * 0.57, t), C = ease(p.a + L * 0.43, p.b - L * 0.05, t), H = ease(p.a + L * 0.06, p.b - L * 0.04, t), up = Math.min(0.034, 0.014 + size * 0.12);
        const la = bump(p.a - L * 0.04, p.a + L * 0.2, p.a + L * 0.42, p.a + L * 0.64, t) * up, lc = bump(p.a + L * 0.34, p.a + L * 0.58, p.a + L * 0.8, p.b + L * 0.02, t) * up;
        const [l, r] = p.leadFirst ? [A, C] : [C, A]; lf.x += p.x * l; lf.z += p.z * l; rf.x += p.x * r; rf.z += p.z * r; ll += p.leadFirst ? la : lc; rl += p.leadFirst ? lc : la; cur[B.rootX] += p.x * H; cur[B.rootZ] += p.z * H;
        if (p.w) { // he turns as he steps: every foot while it is in the air
          const spin = (o: { x: number; z: number }, k: number) => { const c = Math.cos(p.w! * rad), z = Math.sin(p.w! * rad); return [(o.x * c - o.z * z - o.x) * k, (o.x * z + o.z * c - o.z) * k]; };
          const sl = spin(st.leadFoot, l), sr = spin(st.rearFoot, r); lf.x += sl[0]; lf.z += sl[1]; rf.x += sr[0]; rf.z += sr[1]; lw += p.w * l; rw += p.w * r; turnBy += p.w * H;
        }
      }
      if (turnBy) { const c = Math.cos(turnBy * rad), z = Math.sin(turnBy * rad); cur[B.hips] += turnBy; cur[B.chest] += turnBy; for (const i of [B.lh, B.rh, B.lb, B.rb, B.leanX]) { const x = cur[i], y = cur[i + 2]; cur[i] = x * c - y * z; cur[i + 2] = x * z + y * c; } }
      cur[B.leadPivot] += lw; cur[B.rearPivot] += rw;
      // a foot turns on its ball, not on the ankle
      for (const [f, p0, c] of [[lf, st.leadPivot, B.leadPivot], [rf, st.rearPivot, B.rearPivot]] as const) { const a = p0 * rad, b = cur[c] * rad; f.x += 0.105 * (Math.sin(a) - Math.sin(b)); f.z += 0.105 * (Math.cos(b) - Math.cos(a)); }
      cur[B.leadX] = lf.x; cur[B.leadY] = st.leadFoot.y - ll; cur[B.leadZ] = lf.z; cur[B.rearX] = rf.x; cur[B.rearY] = st.rearFoot.y - rl; cur[B.rearZ] = rf.z;
      // never onto straight legs: the knees keep some bend, so the hips sink a little when the feet are far apart
      for (const left of [true, false]) {
        const s = left ? 0.1 : -0.1, a = cur[B.hips] * rad, k = left ? B.leadX : B.rearX, heel = cur[left ? B.leadHeel : B.rearHeel];
        const dx = cur[B.rootX] + s * Math.cos(a) - cur[k], dz = cur[B.rootZ] + s * Math.sin(a) - cur[k + 2], need = cur[k + 1] - heel * 0.6 - Math.sqrt(Math.max(0.2, 0.853 ** 2 - dx * dx - dz * dz)), e = need - cur[B.drop], w = 0.016;
        cur[B.drop] += e > 8 * w ? e : w * Math.log(1 + Math.exp(e / w));
      }
      footShift(cur, 1); // stored as the ball of the foot, so smoothing can't make it skate
      rows.data.set(cur, i * B.N);
    }
    rows.smooth((c) => (c >= B.lh && c < B.liftL ? 12 : c === B.leadPivot || c === B.rearPivot ? 34 : 16), from, to);
  };
  const ob = new Float32Array(B.N);
  const opponent = (t: number): Pose => { rows.read(t, ob); footShift(ob, -1); return keepOff(build(fromRow(ob))); };

  // --- contacts
  const other = (n: CounterScript['openSpot'], b: Blow): CounterScript['openSpot'] => { // a hook can only land on its own side
    const kind = b.body ? 'body' : n.startsWith('temple') ? 'temple' : 'chin', side = /Hook/.test(b.punch) ? (b.left ? 'Right' : 'Left') : n.startsWith('body') === b.body ? n.replace(/^(chin|temple|body)/, '') : 'Front';
    return `${kind}${kind === 'temple' && side === 'Front' ? 'Left' : side}` as CounterScript['openSpot'];
  };
  const contacts: Contact[] = blows.map((b) => { const spot = other(s.openSpot, b), side = spot.endsWith('Left') ? 'l' : spot.endsWith('Right') ? 'r' : s.guiltyPart === 'leftArm' ? 'l' : s.guiltyPart === 'rightArm' ? 'r' : U.punchLeft ? 'l' : 'r';
    return { t: b.land, left: b.left, punch: b.punch, body: b.body, spot, from: b.commit * 0.8, glove: guarded && !b.body ? side : null, safe: guarded, power: guarded && b.body ? 0 : power, miss: v(0.012 * r1(), 0.012 * r1(), guarded && b.body ? -0.11 : 0) }; });
  const aim = (c: Contact): Vec3 => { const P = user(c.t), g = gloveOffset(c.punch, c.glove ? 0.12 : 0.06), w = c.glove === 'l' ? [LM.leftWrist, LM.leftIndex] : [LM.rightWrist, LM.rightIndex];
    const p = c.glove ? v(P[w[1]].x, P[w[1]].y, P[w[1]].z) : spotOf(P, c.spot); return v(p.x + g.x + c.miss.x, p.y + g.y + c.miss.y, p.z + g.z + c.miss.z); };
  const fistOf = (P: Pose, left: boolean): Vec3 => { const w = P[left ? 15 : 16], e = P[left ? 13 : 14], l = dist3(w, e) || 1; return v(w.x + ((w.x - e.x) / l) * 0.1, w.y + ((w.y - e.y) / l) * 0.1, w.z + ((w.z - e.z) / l) * 0.1); };
  // stand so that his own punch, thrown naturally, arrives there
  let ox = 0, oz = 0, low = 0, rise = 0;
  const spare = blows[0].body && !/Hook|Upper/.test(blows[0].punch) ? -0.05 : /Hook|Upper/.test(blows[0].punch) ? 0.02 : 0.075; // the model's arms are longer than the plan's
  if (ghost) oz = -0.1;
  else for (let k = 0; k < 6; k++) {
    const at = Math.round((land - t0) / DT); make(ox, oz, low, rise, at - 18, at + 19); const f = fistOf(opponent(land), contacts[0].left), a = toOther(aim(contacts[0]), dist);
    ox = clamp(ox + a.x - f.x, -0.5, 0.5); oz = clamp(oz + a.z - f.z + spare, 0.5 - dist, 0.3); const l0 = low; low = clamp(low + (a.y - f.y) * 0.8, -0.04, blows[0].body ? 0.26 : 0.16); rise = clamp(rise + (a.y - f.y - (low - l0)) * 0.9, -0.24, 0.12);
  }
  make(ox, oz, low, rise);

  const phases: Duel['phases'] = [{ p: 'punch' as const, t: t0 }, { p: 'defence' as const, t: dA }, { p: 'opening' as const, t: Math.max(s.openFromMs, dA + 1) }, { p: 'counter' as const, t: timing.startMs }, { p: 'freeze' as const, t: land }].sort((a, b) => a.t - b.t);
  return {
    t0, t1: t1 - 60, timing, dist, contacts: ghost ? [] : contacts, focus: contacts[0], phases, user, opponent, guardLeft, userPunchLeft: U.punchLeft, facing: U.facing, size: U.size,
    spread: (t, c) => bump(c.t - c.from, c.t - 20, c.t + 60, c.t + 330, t),
    pull: (t, c) => bump(c.t - 46, c.t - 3, c.t + 12, c.t + 62, t),
    guardPull: (t) => (handsOn ? bump(s.defenceAtMs - 170, s.defenceAtMs - 5, s.defenceAtMs + 25, s.defenceAtMs + 190, t) : 0),
    effort: (t) => Math.max(0.5 * bump(dA - 60, dB - 60, dB, dB + 300, t), ...blows.map((b) => bump(b.land - b.commit, b.land - 40, b.land + 80, b.land + 450, t))),
  };
}
const r0 = (q: { over: number }) => (q.over > 0.19 ? 1 : -1);

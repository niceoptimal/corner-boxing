// Synthetic landmark sequences: used by engine tests (fixtures) and lesson demo animations. World coords: metres, hips at origin,
// y down, smaller z = closer to camera, person's LEFT = +x (as MediaPipe reports a
// front-facing person in an un-mirrored camera image).
import type { Landmark, PoseFrame, Vec3 } from './types';
import { LM } from './landmarks';

export type Pose = Record<number, Vec3>;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a.x, a.y, a.z); return v(a.x / l, a.y / l, a.z / l); };
const add = (a: Vec3, b: Vec3) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, s: number) => v(a.x * s, a.y * s, a.z * s);
export const lerp = (a: Vec3, b: Vec3, t: number) => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);

export const UPPER = 0.28, FORE = 0.26;

export function guardPose(): Pose {
  return {
    [LM.nose]: v(0, -0.62, -0.08),
    [LM.leftEyeInner]: v(0.015, -0.655, -0.08), [LM.leftEye]: v(0.03, -0.66, -0.075), [LM.leftEyeOuter]: v(0.045, -0.66, -0.07),
    [LM.rightEyeInner]: v(-0.015, -0.655, -0.08), [LM.rightEye]: v(-0.03, -0.66, -0.075), [LM.rightEyeOuter]: v(-0.045, -0.66, -0.07),
    [LM.leftEar]: v(0.07, -0.64, 0), [LM.rightEar]: v(-0.07, -0.64, 0),
    [LM.mouthLeft]: v(0.025, -0.58, -0.08), [LM.mouthRight]: v(-0.025, -0.58, -0.08),
    [LM.leftShoulder]: v(0.18, -0.45, 0), [LM.rightShoulder]: v(-0.18, -0.45, 0.02),
    [LM.leftElbow]: v(0.17, -0.3, -0.2), [LM.rightElbow]: v(-0.17, -0.3, -0.18),
    [LM.leftWrist]: v(0.08, -0.56, -0.22), [LM.rightWrist]: v(-0.08, -0.56, -0.2),
    [LM.leftHip]: v(0.1, 0, 0), [LM.rightHip]: v(-0.1, 0, 0),
    [LM.leftKnee]: v(0.14, 0.42, -0.04), [LM.rightKnee]: v(-0.14, 0.42, 0.04),
    [LM.leftAnkle]: v(0.2, 0.85, -0.15), [LM.rightAnkle]: v(-0.2, 0.85, 0.12),
    [LM.leftHeel]: v(0.2, 0.88, -0.12), [LM.rightHeel]: v(-0.2, 0.88, 0.15),
    [LM.leftFoot]: v(0.22, 0.9, -0.22), [LM.rightFoot]: v(-0.22, 0.9, 0.05),
  };
}

function arm(shoulder: Vec3, upperDir: Vec3, foreDir: Vec3) {
  const elbow = add(shoulder, mul(norm(upperDir), UPPER));
  const wrist = add(elbow, mul(norm(foreDir), FORE));
  return { elbow, wrist };
}

export type PunchKind = 'jab' | 'cross' | 'leadHook' | 'rearHook' | 'leadUppercut' | 'rearUppercut';

/** Target pose at full extension for an ORTHODOX boxer. */
export function punchTarget(kind: PunchKind, body = false): Pose {
  const p = guardPose();
  const ls = p[LM.leftShoulder], rs = p[LM.rightShoulder];
  const drop = body ? 0.3 : 0;
  const set = (side: 'l' | 'r', a: { elbow: Vec3; wrist: Vec3 }) => {
    p[side === 'l' ? LM.leftElbow : LM.rightElbow] = a.elbow;
    p[side === 'l' ? LM.leftWrist : LM.rightWrist] = a.wrist;
  };
  const turn = (deg: number) => {
    // rotate shoulders/hips about the vertical axis (rear side forward = positive for rear punches)
    const r = (deg * Math.PI) / 180;
    for (const [i, k] of [[LM.leftShoulder, 1], [LM.rightShoulder, 1], [LM.leftHip, 0.5], [LM.rightHip, 0.5]] as const) {
      const q = p[i];
      const a = r * k;
      p[i] = v(q.x * Math.cos(a) - q.z * Math.sin(a), q.y, q.x * Math.sin(a) + q.z * Math.cos(a));
    }
  };
  switch (kind) {
    case 'jab': turn(-8); set('l', arm(p[LM.leftShoulder], v(-0.2, 0.05 + drop, -1), v(-0.15, 0.05 + drop, -1))); break;
    case 'cross': turn(25); set('r', arm(p[LM.rightShoulder], v(0.35, 0.05 + drop, -1), v(0.35, 0.05 + drop, -1))); break;
    case 'leadHook': turn(-25); set('l', arm(p[LM.leftShoulder], v(0.15, 0.05 + drop, -1), v(-1, drop * 0.3, -0.1))); break;
    case 'rearHook': turn(25); set('r', arm(p[LM.rightShoulder], v(-0.15, 0.05 + drop, -1), v(1, drop * 0.3, -0.1))); break;
    case 'leadUppercut': set('l', arm(ls, v(-0.1, 0.4 + drop, -1), v(-0.2, -1 + drop, -0.8))); break;
    case 'rearUppercut': turn(15); set('r', arm(rs, v(0.1, 0.4 + drop, -1), v(0.2, -1 + drop, -0.8))); break;
  }
  return p;
}

/** Midpoint for the arc/dip of hooks and uppercuts. */
export function punchVia(kind: PunchKind): Partial<Pose> | null {
  const g = guardPose();
  if (kind === 'leadHook') return { [LM.leftWrist]: v(0.24, -0.5, -0.24), [LM.leftElbow]: v(0.3, -0.42, -0.1) };
  if (kind === 'rearHook') return { [LM.rightWrist]: v(-0.24, -0.5, -0.22), [LM.rightElbow]: v(-0.3, -0.42, -0.08) };
  if (kind === 'leadUppercut') return { [LM.leftWrist]: add(g[LM.leftWrist], v(0.02, 0.15, 0)), [LM.leftElbow]: add(g[LM.leftElbow], v(0, 0.05, 0)) };
  if (kind === 'rearUppercut') return { [LM.rightWrist]: add(g[LM.rightWrist], v(-0.02, 0.15, 0)), [LM.rightElbow]: add(g[LM.rightElbow], v(0, 0.05, 0)) };
  return null;
}

export function blend(a: Pose, b: Pose, t: number): Pose {
  const out: Pose = {};
  for (const k of Object.keys(a)) out[+k] = lerp(a[+k], b[+k] ?? a[+k], t);
  return out;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

export interface SeqOpts { fps?: number; noise?: number; seed?: number; southpaw?: boolean }

function prng(seed: number) {
  let s = seed || 7;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

export function toFrame(p: Pose, t: number, rand?: () => number, noise = 0, southpaw = false, visibility = 0.99): PoseFrame {
  const world: Landmark[] = [], image: Landmark[] = [];
  for (let i = 0; i < 33; i++) {
    let src = p[i] ?? p[LM.nose];
    if (southpaw) {
      // mirror the body: swap left/right landmarks and negate x
      const swap = mirrorIndex(i);
      const q = p[swap] ?? p[LM.nose];
      src = v(-q.x, q.y, q.z);
    }
    const n = () => (rand ? (rand() - 0.5) * 2 * noise : 0);
    const w = { x: src.x + n(), y: src.y + n(), z: src.z + n(), visibility };
    world.push(w);
    image.push({ x: 0.5 + w.x * 0.6, y: 0.45 + w.y * 0.45, z: w.z, visibility });
  }
  return { t, world, image, aspect: 0.75 };
}

function mirrorIndex(i: number): number {
  const pairs: [number, number][] = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
  for (const [a, b] of pairs) { if (i === a) return b; if (i === b) return a; }
  return i;
}

/** Build frames: guard hold, then a punch out/back, then guard hold. */
export function punchSequence(kind: PunchKind, o: SeqOpts & {
  t0?: number; outMs?: number; holdMs?: number; backMs?: number; body?: boolean;
  dropOtherHand?: boolean; noReturn?: boolean;
  /** how far the punch goes, 1 = full extension */
  extent?: number;
  /** guard frames before / after the punch */
  pre?: number; post?: number;
} = {}): PoseFrame[] {
  const fps = o.fps ?? 30, dt = 1000 / fps;
  const rand = prng(o.seed ?? 1);
  const g = guardPose();
  let tgt = punchTarget(kind, o.body);
  if (o.extent !== undefined && o.extent !== 1) tgt = blend(g, tgt, o.extent);
  if (o.dropOtherHand) {
    const otherLead = kind === 'cross' || kind === 'rearHook' || kind === 'rearUppercut';
    const wi = otherLead ? LM.leftWrist : LM.rightWrist, ei = otherLead ? LM.leftElbow : LM.rightElbow;
    tgt[wi] = add(g[wi], v(0, 0.4, 0.05));
    tgt[ei] = add(g[ei], v(0, 0.15, 0.05));
  }
  const via = punchVia(kind);
  const viaPose = via ? { ...g, ...via } as Pose : null;
  const outMs = o.outMs ?? 160, holdMs = o.holdMs ?? 40, backMs = o.backMs ?? 200;
  const frames: PoseFrame[] = [];
  let t = o.t0 ?? 0;
  const push = (p: Pose) => { frames.push(toFrame(p, t, rand, o.noise ?? 0.004, o.southpaw)); t += dt; };
  for (let i = 0; i < (o.pre ?? 15); i++) push(g);
  const n1 = Math.max(2, Math.round(outMs / dt));
  for (let i = 1; i <= n1; i++) {
    const s = smooth(i / n1);
    if (viaPose) push(s < 0.4 ? blend(g, viaPose, s / 0.4) : blend(viaPose, tgt, (s - 0.4) / 0.6));
    else push(blend(g, tgt, s));
  }
  for (let i = 0; i < Math.round(holdMs / dt); i++) push(tgt);
  if (o.noReturn) {
    const half = blend(g, tgt, 0.7);
    for (let i = 0; i < 60; i++) push(half);
    return frames;
  }
  const n2 = Math.max(2, Math.round(backMs / dt));
  for (let i = 1; i <= n2; i++) push(blend(tgt, g, smooth(i / n2)));
  for (let i = 0; i < (o.post ?? 20); i++) push(g);
  return frames;
}

export function holdSequence(p: Pose, ms: number, t0 = 0, fps = 30, seed = 3): PoseFrame[] {
  const rand = prng(seed), dt = 1000 / fps, out: PoseFrame[] = [];
  for (let t = t0; t < t0 + ms; t += dt) out.push(toFrame(p, t, rand, 0.003));
  return out;
}

export function headMoveSequence(offset: Vec3, t0 = 0, fps = 30): PoseFrame[] {
  const g = guardPose(), dt = 1000 / fps, out: PoseFrame[] = [];
  const headIdx = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const moved: Pose = { ...g };
  for (const i of headIdx) moved[i] = add(g[i], offset);
  // shoulders follow a bit, hands stay with the head
  for (const i of [LM.leftShoulder, LM.rightShoulder]) moved[i] = add(g[i], mul(offset, 0.5));
  for (const i of [LM.leftWrist, LM.rightWrist, LM.leftElbow, LM.rightElbow]) moved[i] = add(g[i], mul(offset, 0.9));
  let t = t0;
  const rand = prng(5);
  const push = (p: Pose) => { out.push(toFrame(p, t, rand, 0.003)); t += dt; };
  for (let i = 0; i < 30; i++) push(g);
  for (let i = 1; i <= 8; i++) push(blend(g, moved, smooth(i / 8)));
  for (let i = 0; i < 5; i++) push(moved);
  for (let i = 1; i <= 8; i++) push(blend(moved, g, smooth(i / 8)));
  for (let i = 0; i < 20; i++) push(g);
  return out;
}

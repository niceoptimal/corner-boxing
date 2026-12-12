// Detection benchmark: hundreds of randomised punches and combos across body sizes, camera
// angles and heights, speeds, extension, frame rates, tracking noise, under-read depth and
// motion-blurred wrists, plus a negative set of body movement with the hands in guard.
// Shared by tests/benchmark.test.ts and the tuning scans.
import { Tracker } from '../src/engine/tracker';
import { LM } from '../src/engine/landmarks';
import { guardPose, punchSequence, toFrame, type PunchKind } from '../src/engine/synthPose';
import type { CalibrationProfile, PoseFrame, PunchEvent, Vec3 } from '../src/engine/types';

export const KINDS: PunchKind[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
export const HAND: Record<PunchKind, 'lead' | 'rear'> = { jab: 'lead', cross: 'rear', leadHook: 'lead', rearHook: 'rear', leadUppercut: 'lead', rearUppercut: 'rear' };
const ARM = (k: PunchKind): number[] => (HAND[k] === 'lead' ? [LM.leftWrist, LM.leftElbow] : [LM.rightWrist, LM.rightElbow]);

export function prng(seed: number) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
export const pick = <T,>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];
export const range = (r: () => number, lo: number, hi: number) => lo + r() * (hi - lo);

export interface Cond { scale: number; yaw: number; pitch: number; speed: number; extent: number; fps: number; noise: number; depth: number; blur: boolean }

export function randomCond(r: () => number): Cond {
  return {
    scale: range(r, 0.85, 1.15),          // body size
    yaw: range(r, -25, 25),                // phone off to one side (deg)
    pitch: range(r, -15, 15),              // phone low / high (deg)
    speed: range(r, 0.6, 1.6),             // 1 = 160 ms out
    extent: range(r, 0.72, 1),             // short punches to full extension
    fps: pick(r, [15, 20, 24, 30, 30, 30, 60]),
    noise: range(r, 0.003, 0.014),
    depth: range(r, 0.4, 1),               // how much forward travel the camera reads
    blur: r() < 0.35,                      // wrist visibility dips mid-punch
  };
}

/** Camera viewpoint + body size, applied to world coords; image recomputed like toFrame. */
export function view(frames: PoseFrame[], c: Cond, kind?: PunchKind, startIdx = 0): PoseFrame[] {
  const g = toFrame(guardPose(), 0);
  const ya = (c.yaw * Math.PI) / 180, pa = (c.pitch * Math.PI) / 180;
  const cam = (q: Vec3): Vec3 => {
    let p = { x: q.x * c.scale, y: q.y * c.scale, z: q.z * c.scale };
    p = { x: p.x * Math.cos(ya) - p.z * Math.sin(ya), y: p.y, z: p.x * Math.sin(ya) + p.z * Math.cos(ya) };
    return { x: p.x, y: p.y * Math.cos(pa) - p.z * Math.sin(pa), z: p.y * Math.sin(pa) + p.z * Math.cos(pa) };
  };
  return frames.map((f, fi) => {
    const out = structuredClone(f);
    for (let i = 0; i < 33; i++) {
      let p = cam(out.world[i]);
      // The camera under-reads depth along ITS viewing axis (not the body's forward axis): a punch
      // thrown side-on to the phone travels across the image and is read well.
      if (kind && ARM(kind).includes(i)) { const gz = cam(g.world[i]).z; p = { ...p, z: gz + (p.z - gz) * c.depth }; }
      const vis = c.blur && kind && ARM(kind).includes(i) && fi >= startIdx + 2 && fi <= startIdx + 2 + Math.round(c.fps * 0.2) ? 0.35 : out.world[i].visibility;
      out.world[i] = { ...p, visibility: vis };
      out.image[i] = { x: 0.5 + p.x * 0.6, y: 0.45 + p.y * 0.45, z: p.z, visibility: vis };
    }
    return out;
  });
}

export function run(frames: PoseFrame[], calib: CalibrationProfile | null = null) {
  const tr = new Tracker({ stance: 'orthodox', calib });
  const out: PunchEvent[] = [];
  for (const f of frames) out.push(...tr.process(f, f.t).punches);
  return out;
}

export function single(kind: PunchKind, c: Cond, seed: number) {
  const pre = Math.round(c.fps * 0.5);
  const frames = punchSequence(kind, { seed, fps: c.fps, noise: c.noise, extent: c.extent, outMs: 160 / c.speed, backMs: 200 / c.speed, holdMs: 30, pre, post: Math.round(c.fps * 0.7) });
  return view(frames, c, kind, pre);
}

/** A combo: punches back to back with ~gapMs of guard between them. */
export function combo(kinds: PunchKind[], c: Cond, seed: number, gapMs: number) {
  const frames: PoseFrame[] = [];
  let t = 0;
  kinds.forEach((k, i) => {
    const seq = punchSequence(k, { seed: seed + i, fps: c.fps, noise: c.noise, extent: c.extent, outMs: 150 / c.speed, backMs: 170 / c.speed, holdMs: 20, t0: t,
      pre: i === 0 ? Math.round(c.fps * 0.5) : Math.max(1, Math.round((gapMs / 1000) * c.fps)), post: i === kinds.length - 1 ? Math.round(c.fps * 0.7) : 0 });
    frames.push(...view(seq, c, k, 0));
    t = seq[seq.length - 1].t + 1000 / c.fps;
  });
  return frames;
}


/** Things that are NOT punches: guard fidgets, touching the face, re-setting the guard, a hand
 * dropping and coming back, wiping the brow, slow reaches — with the same viewpoint variety. */
export function negative(i: number, c: Cond, r: () => number): PoseFrame[] {
  const g = guardPose();
  const arm = r() < 0.5 ? [LM.leftWrist, LM.leftElbow] : [LM.rightWrist, LM.rightElbow];
  const side = arm[0] === LM.leftWrist ? 1 : -1;
  const kind = i % 6;
  const off = (dx: number, dy: number, dz: number, ex = 0.4) => {
    const p = structuredClone(g);
    p[arm[0]] = { x: g[arm[0]].x + dx * side, y: g[arm[0]].y + dy, z: g[arm[0]].z + dz };
    p[arm[1]] = { x: g[arm[1]].x + dx * side * ex, y: g[arm[1]].y + dy * ex, z: g[arm[1]].z + dz * ex };
    return p;
  };
  const target = [
    () => off(range(r, -0.08, 0.08), range(r, -0.08, 0.08), range(r, -0.08, 0.05)),   // fidget
    () => off(-0.06, -0.04, 0.12, 0.2),                                                   // touch the face / chin
    () => off(0.02, range(r, 0.25, 0.4), 0.05, 0.6),                                      // hand drops
    () => off(-0.05, -0.12, 0.08, 0.5),                                                   // wipe the brow
    () => off(range(r, -0.05, 0.05), range(r, -0.05, 0.05), range(r, -0.14, -0.1), 0.5), // guard pushed out a little
    () => off(0.1, 0.1, -0.05, 0.6),                                                      // reset the guard
  ][kind]();
  const fps = c.fps, dt = 1000 / fps;
  const outMs = range(r, 120, 600), holdMs = range(r, 0, 500), backMs = range(r, 150, 600);
  const frames: PoseFrame[] = [];
  const rand = prng(i + 99);
  let t = 0;
  const push = (p: typeof g) => { frames.push(toFrame(p, t, rand, c.noise)); t += dt; };
  for (let k = 0; k < fps * 0.5; k++) push(g);
  const blendP = (a: typeof g, b: typeof g, u: number) => { const o: typeof g = {}; for (const key of Object.keys(a)) { const A = a[+key], B = b[+key]; o[+key] = { x: A.x + (B.x - A.x) * u, y: A.y + (B.y - A.y) * u, z: A.z + (B.z - A.z) * u }; } return o; };
  for (let k = 1; k <= Math.max(2, outMs / dt); k++) push(blendP(g, target, k / Math.max(2, outMs / dt)));
  for (let k = 0; k < holdMs / dt; k++) push(target);
  for (let k = 1; k <= Math.max(2, backMs / dt); k++) push(blendP(target, g, k / Math.max(2, backMs / dt)));
  for (let k = 0; k < fps * 0.7; k++) push(g);
  return view(frames, { ...c, blur: false });
}

/** Side-on to the camera: the far arm hides behind the body (low visibility, noisy depth). */
export function occludeFarArm(frames: PoseFrame[], seed: number): PoseFrame[] {
  const r = prng(seed);
  return frames.map((f) => {
    const farLeft = f.world[LM.leftShoulder].z > f.world[LM.rightShoulder].z;
    const ids = farLeft ? [LM.leftWrist, LM.leftElbow] : [LM.rightWrist, LM.rightElbow];
    const o = structuredClone(f);
    for (const i of ids) { o.world[i].visibility = 0.3; o.image[i].visibility = 0.3; o.world[i].z += (r() - 0.5) * 0.06; }
    return o;
  });
}

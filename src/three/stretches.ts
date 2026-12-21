// The cool-down, shown by the fighter: one held position per stretch, breathing, and the other side
// after half the time. Built from the same body parameters as the boxing moves (see technique.ts).
import { LM } from '../engine/landmarks';
import type { Pose } from '../engine/synthPose';
import type { Vec3 } from '../engine/types';
import { build, type Body } from './technique';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
type Full = Required<Body> & { lw: Vec3; rw: Vec3; /** head to the shoulder (deg, + = to his left) */ roll: number };

/** Standing relaxed, arms at the sides. */
const STAND: Full = {
  hips: 0, chest: 0, drop: 0.02, lean: v(0, 0, 0), tilt: 0, liftL: 0, liftR: 0, head: v(0, 0, 0), tuck: 0,
  lw: v(0.27, 0.05, -0.05), rw: v(-0.27, 0.05, -0.05), lBend: v(0.5, 0, 1), rBend: v(-0.5, 0, 1),
  leadFoot: v(0.12, 0.86, 0), rearFoot: v(-0.12, 0.86, 0), leadPivot: 10, rearPivot: -10, leadHeel: 0, rearHeel: 0,
  root: v(0, 0, 0), leadLift: 0, rearLift: 0, headYaw: 0, headPitch: 0, turn: 0, roll: 0,
};
const from = (o: Partial<Full>): Full => ({ ...STAND, ...o });

export type StretchId = 'crossBody' | 'triceps' | 'lunge' | 'fold' | 'calf' | 'neck' | 'breath';
const POSES: Record<StretchId, { b: Full; /** camera round him (deg) */ az: number; /** how much of him is in the picture */ view: 'upper' | 'full'; wall?: boolean; /** on the way there he passes near this */ via?: Full }> = {
  crossBody: { az: -18, view: 'upper', b: from({ chest: 10, rw: v(0.34, -0.44, -0.2), rBend: v(0, 0.3, -1), lw: v(0.06, -0.4, -0.27), lBend: v(0.5, 1, -0.3) }) },
  // the arm goes up at the side first, or the elbow would have to flip over
  triceps: { az: 24, view: 'upper', via: from({ rw: v(-0.45, -1.05, 0), rBend: v(-1, -0.6, 0.1), lw: v(0.42, -0.62, -0.25), lBend: v(1, 0, 0.5) }), b: from({ liftR: 0.04, rw: v(-0.09, -0.52, 0.15), rBend: v(-0.35, -1, 0.05), lw: v(-0.13, -0.77, 0.03), lBend: v(1, -0.7, 0.2), head: v(0.01, 0, -0.03) }) },
  lunge: { az: -62, view: 'full', b: from({ drop: 0.4, lean: v(0, 0, 0.03), leadFoot: v(0.12, 0.86, -0.42), rearFoot: v(-0.12, 0.86, 0.56), leadPivot: 4, rearPivot: -4, rearHeel: 0.1, lw: v(0.13, 0.27, -0.33), rw: v(0.02, 0.25, -0.33), lBend: v(1, 0.3, 0.4), rBend: v(-1, 0.3, 0.4) }) },
  fold: { az: -62, view: 'full', b: from({ drop: 0.05, root: v(0, 0, 0.1), lean: v(0, 0.64, -0.36), head: v(0, 0.34, -0.03), headPitch: -120, lw: v(0.13, 0.74, -0.3), rw: v(-0.13, 0.74, -0.3), lBend: v(0.6, 0, -0.4), rBend: v(-0.6, 0, -0.4) }) },
  calf: { az: -66, view: 'full', wall: true, b: from({ drop: 0.09, root: v(0, 0, -0.08), lean: v(0, 0.02, -0.14), leadFoot: v(0.1, 0.86, -0.3), rearFoot: v(-0.1, 0.86, 0.42), leadPivot: 2, rearPivot: -2, lw: v(0.17, -0.42, -0.66), rw: v(-0.17, -0.42, -0.66), lBend: v(0.6, 1, 0), rBend: v(-0.6, 1, 0) }) },
  neck: { az: -10, view: 'upper', b: from({ roll: 58, liftL: -0.012, liftR: -0.012 }) },
  breath: { az: -14, view: 'upper', b: from({ lw: v(0.07, -0.13, -0.17), rw: v(-0.05, -0.2, -0.17), lBend: v(1, 0.5, 0.4), rBend: v(-1, 0.5, 0.4) }) },
};
const NAMES: Record<string, StretchId> = {
  'Shoulder cross-body': 'crossBody', 'Triceps overhead': 'triceps', 'Hip flexor lunge': 'lunge', 'Hamstring fold': 'fold',
  'Calf stretch': 'calf', 'Neck release': 'neck', 'Box breathing': 'breath',
};
export const stretchId = (name: string): StretchId | null => NAMES[name] ?? null;
export const stretchView = (id: StretchId) => POSES[id];

const flip = (p: Vec3) => v(-p.x, p.y, p.z);
const other = (b: Full): Full => ({
  ...b, hips: -b.hips, chest: -b.chest, tilt: -b.tilt, roll: -b.roll, headYaw: -b.headYaw, turn: -b.turn,
  liftL: b.liftR, liftR: b.liftL, lean: flip(b.lean), head: flip(b.head), root: flip(b.root),
  lw: flip(b.rw), rw: flip(b.lw), lBend: flip(b.rBend), rBend: flip(b.lBend),
  leadFoot: flip(b.rearFoot), rearFoot: flip(b.leadFoot), leadPivot: -b.rearPivot, rearPivot: -b.leadPivot,
  leadHeel: b.rearHeel, rearHeel: b.leadHeel, leadLift: b.rearLift, rearLift: b.leadLift,
});
function mix(a: Full, b: Full, k: number): Full {
  const out = {} as Record<string, number | Vec3>;
  for (const key of Object.keys(a) as (keyof Full)[]) {
    const p = a[key], q = b[key];
    out[key] = typeof p === 'number' ? p + ((q as number) - p) * k : v(p.x + ((q as Vec3).x - p.x) * k, p.y + ((q as Vec3).y - p.y) * k, p.z + ((q as Vec3).z - p.z) * k);
  }
  return out as unknown as Full;
}
const ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

const MOVE = 1.6; // seconds into the position
/** The fighter `t` seconds into a stretch of `seconds`. `sides`: the other side after half of it.
 * `breath`: 0 = empty, 1 = full lungs (default: slow and by himself). */
export function stretchPose(id: StretchId, t: number, seconds: number, sides: boolean, breath?: number): Pose {
  const full = POSES[id].b, via = POSES[id].via, half = seconds / 2;
  const go = (f: Full, w: Full | undefined, k: number) => (w ? mix(mix(STAND, w, k), mix(w, f, k), k) : mix(STAND, f, k));
  let b: Full;
  if (!sides || t < half) b = go(full, via, ease(t / MOVE));
  else if (t < half + MOVE * 0.8) b = go(full, via, 1 - ease((t - half) / (MOVE * 0.8)));
  else b = go(other(full), via && other(via), ease((t - half - MOVE * 0.8) / MOVE));
  const air = breath ?? 0.5 - 0.5 * Math.cos((t / 5.5) * 2 * Math.PI);
  const lift = air * (id === 'breath' ? 0.022 : 0.008);
  // breathing out, he sinks a little deeper into it
  b = { ...b, liftL: b.liftL + lift, liftR: b.liftR + lift, drop: b.drop + (id === 'lunge' ? (1 - air) * 0.012 : 0), lean: id === 'fold' ? v(b.lean.x, b.lean.y + (1 - air) * 0.02, b.lean.z) : b.lean, roll: b.roll * (1 + (1 - air) * 0.08) };
  // feet that change places step, they don't slide
  const step = Math.hypot(full.leadFoot.z, full.rearFoot.z) > 0.1 ? (k: number) => Math.max(0, Math.sin(Math.PI * Math.max(0, Math.min(1, k)))) * 0.05 : () => 0;
  const moving = t < MOVE ? t / MOVE : sides && t >= half && t < half + MOVE * 0.8 ? (t - half) / (MOVE * 0.8) : sides && t >= half + MOVE * 0.8 ? (t - half - MOVE * 0.8) / MOVE : 1;
  b.leadLift = step(moving * 2); b.rearLift = step(moving * 2 - 1);
  const p = build(b);
  if (b.roll) {
    // ear to shoulder: the head tips about the base of the neck
    const c = { x: (p[LM.leftShoulder].x + p[LM.rightShoulder].x) / 2, y: (p[LM.leftShoulder].y + p[LM.rightShoulder].y) / 2 - 0.06 }, r = (b.roll * Math.PI) / 180;
    for (let i = 0; i <= 10; i++) { const x = p[i].x - c.x, y = p[i].y - c.y; p[i] = v(c.x + x * Math.cos(r) - y * Math.sin(r), c.y + x * Math.sin(r) + y * Math.cos(r), p[i].z); }
  }
  return p;
}

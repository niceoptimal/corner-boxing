// Moving the body with the hands in guard must never count as a punch: turning the torso,
// pivoting, stepping around, bouncing, ducking, slipping and weaving. Real punches thrown
// while moving must still count.
import { describe, expect, it } from 'vitest';
import { Tracker } from '../src/engine/tracker';
import { LM } from '../src/engine/landmarks';
import { guardPose, punchSequence, toFrame, type Pose } from '../src/engine/synthPose';
import type { PoseFrame, PunchEvent, Vec3 } from '../src/engine/types';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const isLeg = (i: number) => i >= LM.leftKnee;

function prng(seed: number) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

/** Rotate the upper body about the vertical axis through the hips (deg), hips turn half as much. */
function turn(p: Pose, deg: number): Pose {
  const out: Pose = {};
  for (const [k, q] of Object.entries(p)) {
    const i = +k;
    const a = ((isLeg(i) ? 0 : i === LM.leftHip || i === LM.rightHip ? 0.5 : 1) * deg * Math.PI) / 180;
    out[i] = v(q.x * Math.cos(a) - q.z * Math.sin(a), q.y, q.x * Math.sin(a) + q.z * Math.cos(a));
  }
  return out;
}
/** Bend at the hips: pitch forward (deg, about x) and roll sideways (deg, about z). */
function bend(p: Pose, pitchDeg: number, rollDeg: number): Pose {
  const out: Pose = {};
  const pa = (pitchDeg * Math.PI) / 180, ra = (rollDeg * Math.PI) / 180;
  for (const [k, q] of Object.entries(p)) {
    const i = +k;
    if (isLeg(i) || i === LM.leftHip || i === LM.rightHip) { out[i] = q; continue; }
    // pitch: y,z ; forward = towards the camera (−z), body above hips has y < 0
    const y1 = q.y * Math.cos(pa) + q.z * Math.sin(pa), z1 = -q.y * Math.sin(pa) + q.z * Math.cos(pa);
    const x2 = q.x * Math.cos(ra) - y1 * Math.sin(ra), y2 = q.x * Math.sin(ra) + y1 * Math.cos(ra);
    out[i] = v(x2, y2, z1);
  }
  return out;
}
function shift(p: Pose, d: Vec3, legsToo = true): Pose {
  const out: Pose = {};
  for (const [k, q] of Object.entries(p)) out[+k] = isLeg(+k) && !legsToo ? q : v(q.x + d.x, q.y + d.y, q.z + d.z);
  return out;
}

/** Frames of the guard pose transformed by fn(t) for `ms`, with tracking noise. */
function moving(fn: (g: Pose, t: number) => Pose, ms: number, seed = 4, noise = 0.006): PoseFrame[] {
  const rand = prng(seed), g = guardPose(), out: PoseFrame[] = [];
  for (let t = 0; t < ms; t += 33) out.push(toFrame(fn(g, t), t, rand, noise));
  return out;
}
const run = (frames: PoseFrame[]) => {
  const tr = new Tracker({ stance: 'orthodox', calib: null });
  const out: PunchEvent[] = [];
  for (const f of frames) out.push(...tr.process(f, f.t).punches);
  return out;
};
const TAU = Math.PI * 2;
const names = (e: PunchEvent[]) => e.map((x) => x.base);

describe('body movement is not punching', () => {
  it('turning the upper body back and forth fast', () => {
    expect(names(run(moving((g, t) => turn(g, 45 * Math.sin((t / 1000) * 1.6 * TAU)), 5000)))).toEqual([]);
  });
  it('a quick pivot turn and back', () => {
    const f = (g: Pose, t: number) => {
      const k = t < 500 ? 0 : t < 750 ? (t - 500) / 250 : t < 1500 ? 1 : t < 1750 ? 1 - (t - 1500) / 250 : 0;
      return turn(g, -70 * k);
    };
    expect(names(run(moving(f, 2500)))).toEqual([]);
  });
  it('stepping around the ring (whole body moves)', () => {
    const f = (g: Pose, t: number) => shift(g, v(0.3 * Math.sin((t / 1000) * 1.2 * TAU), 0.02 * Math.abs(Math.sin((t / 1000) * 4 * TAU)), 0.25 * Math.sin((t / 1000) * 0.8 * TAU)));
    expect(names(run(moving(f, 5000)))).toEqual([]);
  });
  it('bouncing on the toes and ducking with a forward lean', () => {
    const f = (g: Pose, t: number) => {
      const duck = Math.max(0, Math.sin((t / 1000) * 0.9 * TAU));
      return bend(shift(g, v(0, 0.03 * Math.sin((t / 1000) * 3 * TAU) + 0.2 * duck, 0), false), 25 * duck, 0);
    };
    expect(names(run(moving(f, 5000)))).toEqual([]);
  });
  it('slipping side to side', () => {
    expect(names(run(moving((g, t) => bend(g, 8, 22 * Math.sin((t / 1000) * 1.8 * TAU)), 5000)))).toEqual([]);
  });
  it('weaving: turn + slip + level change together', () => {
    const f = (g: Pose, t: number) => {
      const s = (t / 1000) * TAU;
      return bend(turn(shift(g, v(0, 0.12 * Math.max(0, Math.sin(s * 1.1)), 0), false), 30 * Math.sin(s * 0.9)), 15 * Math.max(0, Math.sin(s * 1.1)), 18 * Math.sin(s * 1.3));
    };
    expect(names(run(moving(f, 6000, 7)))).toEqual([]);
  });
  it('still counts a jab thrown while turning slowly', () => {
    const frames = punchSequence("jab", { seed: 3, noise: 0.005 });
    expect(names(run(frames))).toEqual(['jab']);
  });
});

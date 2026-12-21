// The pose model sometimes sees the body the wrong way round for a few frames as a fist crosses it.
import { describe, expect, it } from 'vitest';
import { LM } from '../src/engine/landmarks';
import { TurnRepair } from '../src/engine/turnRepair';
import type { Landmark, PoseFrame } from '../src/engine/types';

const at = (x: number, y: number, z = 0): Landmark => ({ x, y, z, visibility: 1 });
/** Facing us (their left is on the right of the picture), left fist at `fist`. */
function body(t: number, fist: number): PoseFrame {
  const image = Array.from({ length: 33 }, () => at(0.5, 0.5));
  image[LM.leftShoulder] = at(0.6, 0.4, -0.05); image[LM.rightShoulder] = at(0.4, 0.4, 0.05);
  image[LM.leftHip] = at(0.55, 0.7); image[LM.rightHip] = at(0.45, 0.7);
  image[LM.leftElbow] = at(0.62, 0.5, -0.2); image[LM.rightElbow] = at(0.38, 0.5, -0.1);
  image[LM.leftWrist] = at(fist, 0.4, -0.4); image[LM.rightWrist] = at(0.44, 0.38, -0.2);
  return { t, image, world: image.map((p) => ({ ...p })) } as PoseFrame;
}
/** What the model makes of it when it thinks it sees a back: sides swap except the crossed fist, depth flips. */
function reversed(f: PoseFrame): PoseFrame {
  const turn = (l: Landmark[]) => {
    const o = l.map((p) => ({ ...p, z: -p.z }));
    for (const [a, b] of [[LM.leftShoulder, LM.rightShoulder], [LM.leftElbow, LM.rightElbow]]) { const x = o[a]; o[a] = o[b]; o[b] = x; }
    return o;
  };
  return { ...f, image: turn(f.image), world: turn(f.world) };
}
const x = (f: PoseFrame, i: number) => f.image[i].x;

describe('a body that seems to turn round mid-punch', () => {
  it('is put right: shoulders stay, the punching arm keeps its elbow and its fist, the other rests', () => {
    const r = new TurnRepair();
    for (let i = 0; i < 10; i++) r.apply(body(i * 33, 0.56 - i * 0.012));
    const o = r.apply(reversed(body(330, 0.36)));
    expect(r.active).toBe(0);
    expect(x(o, LM.leftShoulder)).toBeGreaterThan(x(o, LM.rightShoulder));
    expect(x(o, LM.leftElbow)).toBeCloseTo(0.62);
    expect(x(o, LM.leftWrist)).toBeCloseTo(0.36);
    expect(x(o, LM.rightWrist)).toBeCloseTo(0.44);
    expect(o.world[LM.leftWrist].z).toBeCloseTo(-0.4); // in front of the chest, not behind the back
  });
  it('leaves normal frames exactly as they are', () => {
    const r = new TurnRepair();
    for (let i = 0; i < 20; i++) { const f = body(i * 33, 0.56); expect(r.apply(f)).toBe(f); expect(r.active).toBeNull(); }
  });
  it('believes someone who really turns their back', () => {
    const r = new TurnRepair();
    for (let i = 0; i < 10; i++) r.apply(body(i * 33, 0.56));
    let last: PoseFrame | null = null, f: PoseFrame | null = null;
    for (let i = 10; i < 30; i++) { f = reversed(body(i * 33, 0.56)); last = r.apply(f); }
    expect(last).toBe(f);
  });
});

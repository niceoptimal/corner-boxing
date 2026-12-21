// A punch crossing the body pulls the resting hand's landmarks along. That mustn't look like a second punch.
import { describe, expect, it } from 'vitest';
import { DragRepair } from '../src/engine/dragRepair';
import { LM } from '../src/engine/landmarks';
import type { Landmark, PoseFrame } from '../src/engine/types';

const at = (x: number, y: number, z = 0): Landmark => ({ x, y, z, visibility: 1 });
function body(t: number, left: number, right: number, dx = 0): PoseFrame {
  const image = Array.from({ length: 33 }, () => at(0.5 + dx, 0.5));
  image[LM.leftShoulder] = at(0.6 + dx, 0.4); image[LM.rightShoulder] = at(0.4 + dx, 0.4);
  image[LM.leftHip] = at(0.55 + dx, 0.7); image[LM.rightHip] = at(0.45 + dx, 0.7);
  image[LM.leftElbow] = at(0.62 + dx, 0.5); image[LM.rightElbow] = at(0.38 + dx, 0.5);
  image[LM.leftWrist] = at(left + dx, 0.4); image[LM.rightWrist] = at(right + dx, 0.4);
  return { t, image, world: image.map((p) => ({ ...p })), aspect: 1 } as PoseFrame;
}
const rw = (f: PoseFrame) => f.image[LM.rightWrist].x;

describe('a hand pulled along by the punch in front of it', () => {
  it('stays where it was, and moves on normally afterwards', () => {
    const r = new DragRepair();
    for (let i = 0; i < 6; i++) r.apply(body(i * 33, 0.56, 0.4));
    r.apply(body(198, 0.52, 0.4));
    expect(rw(r.apply(body(231, 0.42, 0.47)))).toBeCloseTo(0.4); // hook passes, right hand is dragged
    expect(rw(r.apply(body(264, 0.36, 0.38)))).toBeCloseTo(0.38); // and let go again
    expect(rw(r.apply(body(297, 0.56, 0.4)))).toBeCloseTo(0.4);
  });
  it('follows the body while it is held', () => {
    const r = new DragRepair();
    for (let i = 0; i < 6; i++) r.apply(body(i * 33, 0.56, 0.4));
    expect(rw(r.apply(body(198, 0.42, 0.47, 0.03)))).toBeCloseTo(0.43);
  });
  it('never holds a hand for long', () => {
    const r = new DragRepair();
    for (let i = 0; i < 6; i++) r.apply(body(i * 33, 0.56, 0.4));
    let last = 0;
    for (let i = 6; i < 16; i++) last = rw(r.apply(body(i * 33, 0.42, 0.47)));
    expect(last).toBeCloseTo(0.47);
  });
  it('leaves a real punch by that hand alone', () => {
    const r = new DragRepair();
    for (let i = 0; i < 6; i++) r.apply(body(i * 33, 0.56, 0.4));
    for (let i = 6; i < 10; i++) { const f = body(i * 33, 0.56, 0.4 + (i - 5) * 0.04); expect(r.apply(f)).toBe(f); }
  });
});

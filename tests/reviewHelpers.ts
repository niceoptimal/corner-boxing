// A made-up boxer for the review tests: stands in guard, and the rear (right) hand can drop for a while.
import type { FrameFeatures } from '../src/engine/features';
import type { Landmark, PoseFrame } from '../src/engine/types';
import { PoseRing } from '../src/session/review/clip';
import { sessionStories } from '../src/session/review/counter';
import type { MistakeKind, Moment } from '../src/session/review/moments';

export { fullPose } from '../src/session/review/counter';

const BASE: Record<number, [number, number, number]> = {
  0: [0, -0.62, -0.2], 7: [0.07, -0.64, -0.1], 8: [-0.07, -0.64, -0.1], 9: [0.02, -0.57, -0.18], 10: [-0.02, -0.57, -0.18],
  11: [0.18, -0.45, -0.05], 12: [-0.18, -0.45, 0.05], 13: [0.2, -0.25, -0.15], 14: [-0.2, -0.25, -0.1], 15: [0.08, -0.5, -0.3], 16: [-0.08, -0.52, -0.25],
  23: [0.1, 0, 0], 24: [-0.1, 0, 0], 25: [0.15, 0.4, -0.1], 26: [-0.15, 0.4, 0.1], 27: [0.18, 0.8, -0.1], 28: [-0.18, 0.8, 0.2], 29: [0.18, 0.85, -0.05], 30: [-0.18, 0.85, 0.25], 31: [0.2, 0.86, -0.2], 32: [-0.2, 0.86, 0.1],
};
export interface Drop { downFrom?: number; downTo?: number }

export function frameAt(t: number, o: Drop = {}): PoseFrame {
  const down = o.downFrom !== undefined && t >= o.downFrom && t <= o.downTo!;
  const world: Landmark[] = [], image: Landmark[] = [];
  for (let i = 0; i < 33; i++) {
    const [x, y, z] = BASE[i] ?? BASE[0];
    const p = { x: x + Math.sin(t / 300) * 0.02, y: y + (down && i === 16 ? 0.4 : 0), z, visibility: 0.95 };
    world.push(p); image.push({ x: 0.5 + p.x * 0.4, y: 0.5 + p.y * 0.4, z: 0, visibility: 0.95 });
  }
  return { t, world, image } as PoseFrame;
}

export function ringOf(from: number, to: number, step = 1000 / 30, o: Drop = {}): PoseRing {
  const r = new PoseRing();
  for (let t = from; t <= to + 0.01; t += step) {
    const f = frameAt(t, o), d = (i: number) => Math.hypot(f.world[i].x - f.world[0].x, f.world[i].y - f.world[0].y - 0.06, f.world[i].z - f.world[0].z);
    const sw = 0.37, arm = (i: number) => ({ visible: true, guardDist: Math.max(0.1, d(i) - 0.08) / sw });
    r.push(f, { sw, lead: arm(15), rear: arm(16) } as unknown as FrameFeatures);
  }
  return r;
}

/** 3 s of movement with the rear hand down from 1.0 to 1.7 s. */
export const makeMoment = (kind: MistakeKind, o: Partial<Moment> = {}): Moment => ({
  at: 1_700_000_000_000, block: 'Pads', kind, stance: 'orthodox', m: {}, confidence: 0.9, badFrom: 1000, badTo: 1700,
  clip: ringOf(0, 3000, 1000 / 30, { downFrom: 1000, downTo: 1700 }).cut(0, 3000, 0.75)!.clip, ...o,
});

export const counterFor = (m: Moment) => sessionStories([m]).get(m) ?? null;

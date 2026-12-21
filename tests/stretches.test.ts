import { describe, expect, it } from 'vitest';
import { STRETCHES } from '../src/engine/adaptive';
import { LM } from '../src/engine/landmarks';
import { stretchId, stretchPose, stretchView } from '../src/three/stretches';
import { workoutDone } from '../src/data/progress';

const d = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('the cool-down', () => {
  for (const s of STRETCHES) it(`${s.name}: he can show it, both sides, without a jump`, () => {
    const id = stretchId(s.name)!, sides = /switch|both sides/i.test(s.cue);
    expect(id).toBeTruthy();
    let last = stretchPose(id, 0, s.seconds, sides), worst = 0;
    for (let t = 1 / 30; t <= s.seconds; t += 1 / 30) {
      const p = stretchPose(id, t, s.seconds, sides);
      for (const k in p) { expect(Number.isFinite(p[k].x + p[k].y + p[k].z)).toBe(true); worst = Math.max(worst, d(p[k], last[k])); }
      expect(d(p[LM.leftElbow], p[LM.leftWrist])).toBeCloseTo(0.26, 1);
      last = p;
    }
    expect(worst).toBeLessThan(0.08); // 2.4 m/s
    if (sides && stretchView(id).view === 'full') {
      const f = (t: number) => { const p = stretchPose(id, t, s.seconds, true); return p[LM.rightAnkle].z - p[LM.leftAnkle].z; };
      expect(Math.sign(f(s.seconds * 0.3))).toBe(-Math.sign(f(s.seconds * 0.9)));
    }
  });
});

describe('today’s workout', () => {
  const now = new Date(2026, 5, 5, 20).getTime(), s = (min: number, h = 1, type: 'workout' | 'pads' = 'workout') => ({ type, date: now - h * 3600_000, durationSec: min * 60 });
  it('is only done after ten minutes of it', () => {
    expect(workoutDone([s(2)], now)).toBe(false);
    expect(workoutDone([s(4), s(7, 3)], now)).toBe(true);
    expect(workoutDone([s(30, 1, 'pads')], now)).toBe(false);
    expect(workoutDone([s(30, 30)], now)).toBe(false);
  });
});

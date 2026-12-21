import { describe, expect, it } from 'vitest';
import { rolling } from '../src/engine/punchDetector';

/** 300 ms at 30 fps: the shoulders go down by `drop` torso lengths, the fist leaves the chin by `out`. */
const move = (drop: number, out: number) =>
  Array.from({ length: 10 }, (_, i) => ({ t: i * 33, torsoImg: 0.3, shImgY: 0.3 + (drop * 0.3 * i) / 9, guardDist: 0.4 + (out * i) / 9 }));
const seen = (drop: number, out: number) => { const h = move(drop, out); return rolling(h, h[h.length - 1]); };

describe('rolling under', () => {
  it('is a big drop with the hands at home', () => expect(seen(0.4, 0.1)).toBe(true));
  it('is not a dip into a punch', () => expect(seen(0.4, 0.9)).toBe(false));
  it('is not standing or bouncing', () => { expect(seen(0, 0.1)).toBe(false); expect(seen(0.08, 0.1)).toBe(false); });
});

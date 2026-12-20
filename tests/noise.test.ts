// Shaky landmarks (dim light, phone far away): the detector must get stricter, and only then.
import { describe, expect, it } from 'vitest';
import { NOISE, NoiseMeter } from '../src/engine/noiseMeter';
import { Tracker } from '../src/engine/tracker';
import { boxingRound, randomCamera, randomFighter, rng } from './fightSim';

const film = (seed: number, noise: number, fps = 30) => {
  const r = rng(seed), fighter = randomFighter(r), camera = { ...randomCamera(r), noise, fps };
  return boxingRound(seed, 12000, { fighter, camera });
};

describe('noise meter', () => {
  it('a steady picture changes nothing, at 24 to 60 fps, even with somebody boxing', () => {
    for (const fps of [24, 30, 60]) {
      const m = new NoiseMeter();
      for (const { frame } of film(301_000 + fps, 0.5, fps).frames) { m.update(frame); expect(m.strictness).toBe(0); }
    }
  });
  it('a shaky one asks for more certainty, within its limit, and lets go when it settles', () => {
    const m = new NoiseMeter();
    for (const { frame } of film(301_100, 2.5).frames) m.update(frame);
    expect(m.strictness).toBeGreaterThan(0.9);
    expect(m.strictness).toBeLessThanOrEqual(NOISE.max);
    for (const { t, frame } of film(301_101, 0.4).frames) m.update(frame && { ...frame, t: t + 12000 });
    expect(m.strictness).toBeLessThan(0.05);
  });
  it('shaky rounds: most punches still count and false ones stay rare', { timeout: 60000 }, () => {
    let n = 0, hit = 0, extra = 0;
    for (let i = 0; i < 14; i++) {
      const rd = film(301_200 + i, 2), tr = new Tracker({ stance: rd.fighter.stance, calib: null });
      const ev = rd.frames.flatMap(({ t, frame }) => tr.process(frame, t).punches), used = new Set<unknown>();
      for (const p of rd.punches) { n++; const e = ev.find((x) => !used.has(x) && x.hand === p.hand && Math.abs(x.tPeak - p.t) < 221); if (e) { used.add(e); hit++; } }
      extra += ev.length - used.size;
    }
    expect(hit / n).toBeGreaterThanOrEqual(0.75);
    expect(extra / (14 * 0.2)).toBeLessThanOrEqual(7);
  });
});

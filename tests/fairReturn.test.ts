// A hand that is back at the chin must not be told to come back, and one left out there must be.
import { describe, expect, it } from 'vitest';
import { comboFor } from '../src/engine/combos';
import { ComboMatcher } from '../src/engine/padSession';
import { Tracker } from '../src/engine/tracker';
import type { PunchEvent } from '../src/engine/types';
import { calibrate, CURRENT } from './fightScore';
import { randomCamera, randomFighter, rng, Scene } from './fightSim';

function told(back: number) {
  let n = 0, told = 0;
  for (let i = 0; i < 12; i++) {
    const r = rng(810_000 + i), f = randomFighter(r), cam = { ...randomCamera(r), fps: 30, dist: 2.5, failRate: 0 };
    const calib = calibrate(CURRENT, { fighter: f, camera: cam }, 820_000 + i);
    if (!calib) continue;
    for (const base of ['leadUppercut', 'rearUppercut'] as const) {
      const s = new Scene(f, rng(i * 77 + 5)), hand = base === 'leadUppercut' ? 'lead' : 'rear';
      let t = 1200;
      for (let k = 0; k < 4; k++) { const p = s.punch(base, t, 'snappy', false, back); if (back < 1) s.home(hand, p.home + 1500, 300); t = p.home + 3000; }
      const tr = new Tracker({ stance: f.stance, calib }), ev: PunchEvent[] = [];
      for (const q of s.film(cam, t, rng(i + 3))) ev.push(...tr.process(q.frame, q.t).punches);
      for (const p of s.punches) {
        const e = ev.find((x) => x.hand === hand && Math.abs(x.tPeak - p.t) < 220);
        if (e) { n++; if (e.verdict.code === 'noReturn' || e.verdict.code === 'slowReturn') told++; }
      }
    }
  }
  return told / n;
}

describe('fair judging', () => {
  it('uppercuts that came home are not told to come home', () => { expect(told(1)).toBeLessThan(0.12); });
  it('uppercuts left hanging still are', () => { expect(told(0.05)).toBeGreaterThan(0.7); });
  it('a call to the head takes the punch at any height; a body call has to go down', () => {
    const jab = (target: 'head' | 'body') => ({ kind: 'punch', base: 'jab', hand: 'lead', target, tPeak: 500, confidence: 0.95, verdict: { status: 'clean' } }) as unknown as PunchEvent;
    const run = (call: string, target: 'head' | 'body') => { const m = new ComboMatcher(comboFor(call, 'orthodox'), 0, { startWindowMs: 3500, gapMs: 1400 }); m.feed(jab(target)); return m.result!.verdict.status; };
    expect([run('1', 'head'), run('1', 'body'), run('1b', 'body'), run('1b', 'head')]).toEqual(['clean', 'clean', 'clean', 'flawed']);
  });
});

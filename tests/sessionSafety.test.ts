// A session that is cut off, storage that refuses, and going to the background: nothing gets lost or counted twice.
import { describe, expect, it } from 'vitest';
import { START_LEVEL, normalizeLevel } from '../src/data/normalize';
import { emptyMetrics } from '../src/engine/metrics';
import { CalibrationSession } from '../src/engine/calibration';
import { PersonalModel } from '../src/engine/personalModel';
import { Tracker } from '../src/engine/tracker';
import { reviewLog, type Moment } from '../src/session/review/moments';
import { boxingRound, Scene, rng, randomFighter, randomCamera, SIM } from './fightSim';

describe('a cut-off session', () => {
  it('gets its mistakes back, with how often each happened', () => {
    const m = emptyMetrics(), log = reviewLog(m);
    const x = { at: 5, block: 'Pads', kind: 'slowReturn', hand: 'rear', stance: 'orthodox', m: {}, confidence: 0.9, clip: null, badFrom: 0, badTo: 1, total: 4, rounds: { 'Pads|1': 4 } } as Moment;
    log.restore([x]);
    expect(log.size).toBe(1);
    expect(log.happened).toBe(4);
    expect(log.list()[0]).toMatchObject({ total: 4, rounds: { 'Pads|1': 4 } });
  });
});

it('somebody new starts low, a saved level is kept', () => {
  expect(normalizeLevel(null).level).toBe(START_LEVEL);
  expect(START_LEVEL).toBeLessThan(4);
  expect(normalizeLevel({ level: 6.4 }).level).toBe(6.4);
});

it('going to the background doesn’t count as another session', () => {
  const pm = PersonalModel.load(null, 'orthodox');
  const learn = () => { for (let i = 0; i < 8; i++) pm.label({ hand: 'rear', features: Array(11).fill(i / 10), model: [0.1, 0.5, 0.2, 0.2] } as never, 'cross', 'calibration'); };
  learn(); pm.endSession(); expect(pm.kept).toBe(true);
  learn(); pm.endSession({ again: true });
  expect(pm.status.sessions).toBe(1);
  expect(pm.status.examples).toBeGreaterThan(5);
});

it('the bell doesn’t swallow a punch that has landed', () => {
  SIM.human = false;
  let cut = 0, flushed = 0;
  for (let i = 0; i < 8; i++) {
    const rd = boxingRound(4200 + i, 9000), full = new Tracker({ stance: rd.fighter.stance, calib: null }), all = rd.frames.flatMap((f) => full.process(f.frame, f.t).punches);
    const last = all[all.length - 1];
    if (!last) continue;
    const bell = last.tPeak + 150, tr = new Tracker({ stance: rd.fighter.stance, calib: null }), got = rd.frames.filter((f) => f.t <= bell).flatMap((f) => tr.process(f.frame, f.t).punches);
    const more = tr.punch.flush();
    cut += got.length; flushed += more.length;
    expect(got.length + more.length).toBeLessThanOrEqual(all.length + 1);
    expect(tr.punch.flush()).toEqual([]);
  }
  expect(flushed).toBeGreaterThan(3);
}, 20_000);

it('sees most slips that go with a jab', () => {
  SIM.human = false;
  let n = 0, seen = 0;
  for (let i = 0; i < 16; i++) {
    const r = rng(33000 + i), f = randomFighter(r), s = new Scene(f, r);
    let t = 2000;
    for (let k = 0; k < 5; k++) { const p = s.punch('jab', t, 'snappy'); t = Math.max(s.headMove(k % 2 ? 'slipLeft' : 'slipRight', t + 100), p.home) + 1300; }
    const tr = new Tracker({ stance: f.stance, calib: null }), heads: number[] = [];
    for (const x of s.film({ ...randomCamera(r), fps: 30, dropRate: 0, failRate: 0 }, t, r)) if (tr.process(x.frame, x.t).head) heads.push(x.t);
    for (const h of s.heads) { n++; if (heads.some((g) => g > h.t - 330 && g < h.end)) seen++; }
  }
  expect(seen / n).toBeGreaterThan(0.7);
});

it('calibration doesn’t move on while you’re still throwing', () => {
  const run = (every: number) => {
    const c = new CalibrationSession('orthodox');
    c.step = 'punches';
    for (let t = 0; t < 90_000; t += 100) {
      if (every && t % every === 0) c.addPunch({ kind: 'punch', hand: 'lead', base: 'leadHook', confidence: 0.95, tPeak: t, features: [] } as never);
      if (c.update(t, null, null, { issue: 'ok' } as never).punch !== 'jab') return t;
    }
    return Infinity;
  };
  expect(run(0)).toBeCloseTo(25_100, -3);
  expect(run(4000)).toBeCloseTo(60_100, -3);
});

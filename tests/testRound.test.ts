// The test round: does it score what was called, and does its file replay exactly like on the phone?
import { describe, expect, it } from 'vitest';
import { rng } from '../src/engine/combos';
import { PosePacker, unpackPoses } from '../src/engine/poseFile';
import { guardPose, punchSequence, toFrame } from '../src/engine/synthPose';
import { align, makeRound, scoreRound, sureAnswers, wait } from '../src/engine/testRound';
import { Tracker } from '../src/engine/tracker';
import type { HandRole, PoseFrame, PunchBase, PunchEvent } from '../src/engine/types';

const hand = (b: PunchBase): HandRole => (b === 'jab' || b.startsWith('lead') ? 'lead' : 'rear');
const ev = (tPeak: number, base: PunchBase, h = hand(base)) => ({ tPeak, base, hand: h }) as PunchEvent;

describe('the round', () => {
  it('takes about three minutes, without gaps, and never calls the same thing twice in a row', () => {
    for (let seed = 1; seed < 60; seed++) {
      const s = makeRound(1000, rng(seed));
      expect((s.at(-1)!.until - 1000) / 1000).toBeGreaterThan(150);
      expect((s.at(-1)!.until - 1000) / 1000).toBeLessThan(200);
      s.forEach((x, i) => { if (i) { expect(x.t).toBe(s[i - 1].until); if (x.kind === 'punch' && x.section !== 'combos') expect(x.show).not.toBe(s[i - 1].show); } });
      const called = s.flatMap((x) => (x.section === 'singles' ? x.punches : []));
      for (const p of ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut']) expect(called.filter((x) => x === p)).toHaveLength(4);
    }
  });
});

describe('stepping out', () => {
  it('waits, and what was already over stays where it was', () => {
    const s = makeRound(0, rng(2)), was = s.map((x) => ({ t: x.t, until: x.until })), i = 9, last = s[i].t + 400;
    wait(s, last, 5000);
    expect(s[i - 1]).toMatchObject(was[i - 1]);
    expect(s[i]).toMatchObject({ t: was[i].t, until: was[i].until + 5000 });
    expect(s[i + 1]).toMatchObject({ t: was[i + 1].t + 5000, until: was[i + 1].until + 5000 });
  });
});

describe('scoring', () => {
  it('finds the best match in order, and only with the same hand', () => {
    expect(align(['jab', 'cross', 'leadHook'], [ev(1, 'jab'), ev(2, 'cross'), ev(3, 'leadHook')])).toEqual([0, 1, 2]);
    expect(align(['jab', 'cross', 'leadHook'], [ev(1, 'jab'), ev(3, 'jab')])).toEqual([0, null, 1]);
    expect(align(['jab', 'jab'], [ev(1, 'jab')]).filter((x) => x !== null)).toHaveLength(1);
    expect(align(['cross'], [ev(1, 'rearHook'), ev(2, 'cross')])).toEqual([1]);
    expect(align(['jab'], [ev(1, 'cross')])).toEqual([null]);
    expect(align(['jab', 'cross'], [])).toEqual([null, null]);
  });
  it('counts misses, wrong names, extras and false punches apart', () => {
    const s = makeRound(0, rng(1)), bounce = s.find((x) => x.kind === 'still')!, one = s.find((x) => x.show === 'Cross' && x.section === 'singles')!, two = s.find((x) => x.show === 'Double jab')!;
    const r = scoreRound(s, [ev(bounce.t + 500, 'jab'), ev(s[0].t + 100, 'jab'), ev(one.t + 700, 'rearHook'), ev(one.t + 1100, 'jab'), ev(two.t + 600, 'jab'), ev(two.t + 800, 'jab')]);
    expect(r.bySection.bounce.extra).toBe(1); // while he's still talking nothing counts
    expect(r.falsePerMin).toBeCloseTo(60 / 26, 1);
    expect(r.byPunch.cross).toMatchObject({ found: 1, named: 0 });
    expect(r.mixups).toEqual({ 'cross>rearHook': 1 });
    expect(r.bySection.singles.extra).toBe(1);
    expect(r.bySection.combos).toMatchObject({ found: 2, named: 2, extra: 0 });
  });
});

describe('what the phone learns from it', () => {
  const s = makeRound(0, rng(1)), one = s.find((x) => x.show === 'Cross' && x.section === 'singles')!, two = s.find((x) => x.show === '1 - 2')!;
  it('takes a punch with the wrong name, but only if there is no doubt which one it was', () => {
    expect(sureAnswers(s, [ev(one.t + 700, 'rearHook')]).map((x) => [x.ev.base, x.base])).toEqual([['rearHook', 'cross']]);
    expect(sureAnswers(s, [ev(one.t + 700, 'jab')])).toEqual([]);
    expect(sureAnswers(s, [ev(one.t + 700, 'cross'), ev(one.t + 1500, 'cross')])).toEqual([]);
    expect(sureAnswers(s, [ev(two.t + 600, 'leadHook'), ev(two.t + 850, 'cross')]).map((x) => x.base)).toEqual(['jab', 'cross']);
    expect(sureAnswers(s, [ev(two.t + 600, 'jab')])).toEqual([]);
  });
});

describe('the file', () => {
  const steps = makeRound(1000, rng(7)), frames: PoseFrame[] = [];
  let t = 0;
  for (const s of steps) {
    if (s.kind === 'punch') {
      while (t < s.t + 500) { frames.push(toFrame(guardPose(), t)); t += 33; }
      for (const p of s.punches) { const q = punchSequence(p, { t0: t, pre: 0, post: 0, seed: Math.round(t) }); frames.push(...q); t = q[q.length - 1].t + 33; }
    }
    while (t < s.until) { frames.push(toFrame(guardPose(), t)); t += 33; }
  }
  const play = (f: PoseFrame[]) => { const tr = new Tracker({ stance: 'orthodox', calib: null }); return scoreRound(steps, f.flatMap((x) => tr.process(x, x.t).punches)); };
  const direct = play(frames);
  it('a boxer who does what he’s told gets nearly everything', () => {
    expect(direct.total.found / direct.total.called).toBeGreaterThan(0.95);
    expect(direct.falsePerMin).toBe(0);
  });
  it('replays to the same result, and is small enough to send', () => {
    const p = new PosePacker();
    for (const f of frames) p.add(f);
    const text = JSON.stringify(p.pack());
    expect(text.length / frames.length).toBeLessThan(700); // 3 minutes: under 4 MB
    const back = unpackPoses(JSON.parse(text));
    expect(back).toHaveLength(frames.length);
    expect(back[50].world[15].x).toBeCloseTo(frames[50].world[15].x, 3);
    const again = play(back);
    expect(Math.abs(again.total.found - direct.total.found)).toBeLessThanOrEqual(1);
    expect(Math.abs(again.total.named - direct.total.named)).toBeLessThanOrEqual(1);
  });
  it('says so when it’s damaged', () => {
    const p = new PosePacker(); p.add(frames[0]); p.add(frames[1]);
    expect(() => unpackPoses({ ...p.pack(), n: 9 })).toThrow();
  });
});

// The in-app Tracking Check: calls are scored correctly, and a simulated session where the
// boxer throws every called punch scores (near) perfect, with no false punches.
import { describe, expect, it } from 'vitest';
import { makeCalls, scoreCheck, CALL_GAP_MS } from '../src/engine/trackCheck';
import { Tracker } from '../src/engine/tracker';
import { guardPose, punchSequence, toFrame } from '../src/engine/synthPose';
import type { PoseFrame, PunchEvent } from '../src/engine/types';

const rand = (() => { let s = 5; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; })();

describe('tracking check', () => {
  it('makes 18 calls, 3 of each, never the same twice in a row', () => {
    const c = makeCalls(1000, rand);
    expect(c.length).toBe(18);
    for (let i = 1; i < c.length; i++) expect(c[i].base).not.toBe(c[i - 1].base);
  });

  it('a boxer who throws every call scores 100 with no false punches', () => {
    const calls = makeCalls(1000, rand);
    const frames: PoseFrame[] = [];
    let t = 0;
    for (; t < 1000; t += 33) frames.push(toFrame(guardPose(), t));
    for (const call of calls) {
      while (t < call.t + 400) { frames.push(toFrame(guardPose(), t)); t += 33; }
      const seq = punchSequence(call.base, { t0: t, pre: 0, post: 0, seed: Math.round(t) });
      frames.push(...seq);
      t = seq[seq.length - 1].t + 33;
      while (t < call.t + CALL_GAP_MS) { frames.push(toFrame(guardPose(), t)); t += 33; }
    }
    const tr = new Tracker({ stance: 'orthodox', calib: null });
    const ev: PunchEvent[] = [];
    for (const f of frames) ev.push(...tr.process(f, f.t).punches);
    const s = scoreCheck(calls, ev);
    expect(s.falsePunches).toBe(0);
    expect(s.counted).toBe(18);
    expect(s.score).toBeGreaterThanOrEqual(95);
  });

  it('misses and false punches cost points', () => {
    const calls = makeCalls(0, rand).slice(0, 4);
    const fake = (t: number, base: PunchEvent['base'], hand: 'lead' | 'rear') => ({ tPeak: t, base, hand } as PunchEvent);
    const hand = (b: string) => (b === 'jab' || b === 'leadHook' || b === 'leadUppercut' ? 'lead' : 'rear');
    const ev = [fake(calls[0].t + 500, calls[0].base, hand(calls[0].base)), fake(calls[1].t + 500, calls[1].base, hand(calls[1].base)), fake(calls[3].t + 2500, 'jab', 'lead')];
    const s = scoreCheck(calls, ev);
    expect(s.hits).toBe(2);
    expect(s.calls[2].result).toBe('miss');
    expect(s.falsePunches).toBe(1);
    expect(s.score).toBe(46);
  });
});

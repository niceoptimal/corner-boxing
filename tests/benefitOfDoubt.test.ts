// He called the punch, so he knows what to expect: a doubtful read is never held against you.
import { describe, expect, it } from 'vitest';
import { parseCombo } from '../src/engine/combos';
import { asCalled, ComboMatcher } from '../src/engine/padSession';
import type { PunchEvent } from '../src/engine/types';

const punch = (t: number, o: Partial<PunchEvent>): PunchEvent => ({
  kind: 'punch', base: 'jab', target: 'head', hand: 'lead', confidence: 0.9, tStart: t - 100, tPeak: t, tEnd: t + 150, guardReturnMs: 200,
  otherHandUp: true, shoulderTurnDeg: 20, hipTurnDeg: 10, features: [], verdict: { status: 'clean' }, ...o,
});
const drill = (combo: string) => new ComboMatcher(parseCombo(combo), 0, { startWindowMs: 3500, gapMs: 1400, noRush: true });

describe('a called punch', () => {
  it('that looks a bit like another one counts, under its real name', () => {
    const close = punch(500, { base: 'jab', confidence: 0.6, probs: { jab: 0.6, leadHook: 0.35, leadUppercut: 0.05 } });
    const m = drill('3');
    expect(m.read(close).base).toBe('leadHook');
    m.feed(close);
    expect(m.result!.verdict.status).toBe('clean');
  });
  it('that surely looks like another one is said, but isn’t a failure', () => {
    const m = drill('2');
    const sure = punch(500, { hand: 'rear', base: 'rearHook', confidence: 0.93, probs: { cross: 0.05, rearHook: 0.93, rearUppercut: 0.02 } });
    expect(m.read(sure).base).toBe('rearHook');
    m.feed(sure);
    expect(m.result!.verdict).toMatchObject({ status: 'unclear', reason: 'looked like a rear hook' });
  });
  it('with the other hand is wrong, whatever it was', () => {
    const m = drill('2');
    m.feed(punch(500, {}));
    expect(m.result!.verdict).toMatchObject({ status: 'flawed', reason: 'wrong hand' });
  });
  it('keeps the faults that hold for any punch, and drops the one that doesn’t', () => {
    const f = (code: 'noRotation' | 'otherHandDropped') => asCalled(punch(1, { base: 'leadHook', verdict: { status: 'flawed', code, reason: 'x' } }), 'jab').verdict.status;
    expect(f('noRotation')).toBe('clean');
    expect(f('otherHandDropped')).toBe('flawed');
  });
  it('in a drill may come late', () => {
    const m = drill('1');
    m.tick(4000); m.feed(punch(3900, {}));
    expect(m.result!.verdict.status).toBe('clean');
    const pads = new ComboMatcher(parseCombo('1'), 0, { startWindowMs: 3500, gapMs: 1400 });
    pads.feed(punch(3900, {}));
    expect(pads.result!.verdict.reason).toBe('too slow off the call');
  });
});

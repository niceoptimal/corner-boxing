import { describe, expect, it } from 'vitest';
import { BotCombo, botConfig, surpriseAttack, type MittCue } from '../src/engine/padBot';
import { parseCombo, rng } from '../src/engine/combos';
import type { HeadMoveEvent, PunchBase, PunchEvent } from '../src/engine/types';

const cfg = botConfig(5);
let nextId = 1;
function punch(base: PunchBase | 'unclear', hand: 'lead' | 'rear', tPeak: number, extra: Partial<PunchEvent> = {}): PunchEvent {
  return { kind: 'punch', id: nextId++, base, target: 'head', hand, confidence: 0.9, tStart: tPeak - 150, tPeak, tEnd: tPeak + 200,
    guardReturnMs: 250, otherHandUp: true, shoulderTurnDeg: 20, hipTurnDeg: 10, features: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    probs: base === 'unclear' ? {} : { [base]: 0.9 }, verdict: { status: 'clean' }, ...extra };
}
const mitts = (b: BotCombo) => b.cues.filter((c): c is MittCue => c.kind === 'mitt');
const runTo = (b: BotCombo, until: number) => { for (let t = 0; t <= until; t += 33) b.tick(t, null); };

describe('pad bot', () => {
  it('1-2 on the beat is clean and perfect', () => {
    const b = new BotCombo(parseCombo('1-2'), 0, cfg, rng(1));
    const [m1, m2] = mitts(b);
    b.onImpact(punch('jab', 'lead', m1.at + 20));
    b.onImpact(punch('cross', 'rear', m2.at - 30));
    runTo(b, m2.at + 2000);
    expect(b.done).toBe(true);
    expect(b.result!.verdict.status).toBe('clean');
    expect(mitts(b).map((m) => m.grade)).toEqual(['perfect', 'perfect']);
  });
  it('follows a late start, then holds the rhythm', () => {
    const b = new BotCombo(parseCombo('1-2'), 0, cfg, rng(1));
    const [m1, m2] = mitts(b);
    const gap = m2.at - m1.at;
    b.onImpact(punch('jab', 'lead', m1.at + 500));
    expect(m1.grade).toBe('good');
    b.onImpact(punch('cross', 'rear', m1.at + 500 + gap));
    expect(m2.grade).toBe('perfect');
  });
  it('wrong hand does not count and the mitt is missed', () => {
    const b = new BotCombo(parseCombo('1'), 0, cfg, rng(1));
    const [m1] = mitts(b);
    expect(b.onImpact(punch('cross', 'rear', m1.at))).toBeNull();
    runTo(b, m1.at + 3000);
    expect(m1.grade).toBe('miss');
    expect(m1.reason).toBe('wrong hand');
    expect(b.result!.verdict.status).toBe('flawed');
  });
  it('accepts a close read of the right hand (hook read as jab but plausible)', () => {
    const b = new BotCombo(parseCombo('3'), 0, cfg, rng(1));
    const [m1] = mitts(b);
    b.onImpact(punch('jab', 'lead', m1.at, { probs: { jab: 0.55, leadHook: 0.35, leadUppercut: 0.1 } }));
    expect(m1.grade).toBe('perfect');
  });
  it('a clearly different read of the right hand is said, not held against you', () => {
    const b = new BotCombo(parseCombo('3'), 0, cfg, rng(1));
    const [m1] = mitts(b);
    b.onImpact(punch('leadUppercut', 'lead', m1.at, { probs: { jab: 0.05, leadHook: 0.05, leadUppercut: 0.9 } }));
    expect(m1).toMatchObject({ grade: 'unclear', reason: 'looked like an uppercut' });
    runTo(b, m1.at + 2000);
    expect(b.result!.verdict.status).toBe('unclear');
  });
  it('a slow return downgrades the hit when the final event arrives', () => {
    const b = new BotCombo(parseCombo('1'), 0, cfg, rng(1));
    const [m1] = mitts(b);
    const imp = punch('jab', 'lead', m1.at);
    b.onImpact(imp);
    b.onFinal({ ...imp, verdict: { status: 'flawed', reason: 'too slow back to the chin', code: 'slowReturn' } });
    expect(m1.grade).toBe('flawed');
  });
  it('duck under the hook = dodged; standing still = tagged', () => {
    for (const moved of [true, false]) {
      const b = new BotCombo(parseCombo('duck'), 0, cfg, rng(1));
      const a = b.cues[0];
      if (a.kind !== 'attack') throw new Error('expected attack');
      expect(a.tellAt).toBeGreaterThan(0);
      if (moved) b.onHead({ kind: 'head', type: 'duck', t: a.at - 150, magnitude: 0.3 } as HeadMoveEvent);
      runTo(b, a.at + 1500);
      expect(a.grade).toBe(moved ? 'perfect' : 'tagged');
    }
  });
  it('a misread that turns out right once the punch is over counts', () => {
    const b = new BotCombo(parseCombo('3'), 0, cfg, rng(1));
    const [m1] = mitts(b);
    const imp = punch('leadUppercut', 'lead', m1.at, { probs: { jab: 0.05, leadHook: 0.05, leadUppercut: 0.9 } });
    b.onImpact(imp);
    b.onFinal({ ...imp, base: 'leadHook', probs: { leadHook: 0.8 } });
    runTo(b, m1.at + 2000);
    expect(b.result!.verdict.status).toBe('clean');
  });
  it('a stray flicker of the other hand isn’t blamed for a miss', () => {
    const b = new BotCombo(parseCombo('1'), 0, cfg, rng(1));
    const [m1] = mitts(b);
    b.onImpact(punch('cross', 'rear', m1.at, { confidence: 0.5 }));
    runTo(b, m1.at + 3000);
    expect(m1.reason).not.toBe('wrong hand');
    expect(b.noShow).toBe(true);
  });
  it('a wobble before the right move doesn’t decide it', () => {
    const b = new BotCombo(parseCombo('roll'), 0, cfg, rng(1));
    const a = b.cues[0];
    if (a.kind !== 'attack') throw new Error('expected attack');
    b.onHead({ kind: 'head', type: 'slipLeft', t: a.at - 250, magnitude: 0.2 });
    b.onHead({ kind: 'head', type: 'roll', t: a.at - 60, magnitude: 0.4 });
    runTo(b, a.at + 1500);
    expect(a.grade).toBe('perfect');
  });
  it('biting on a feint is flagged', () => {
    const b = surpriseAttack(0, cfg, rng(3), true);
    const a = b.cues[0];
    if (a.kind !== 'attack') throw new Error('expected attack');
    expect(a.tellAt).toBeGreaterThanOrEqual(0);
    b.onHead({ kind: 'head', type: 'slipLeft', t: a.at - 100, magnitude: 0.3 });
    runTo(b, a.at + 1500);
    expect(a.grade).toBe('bit');
  });
});

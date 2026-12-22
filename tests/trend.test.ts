import { describe, expect, it } from 'vitest';
import { emptyMetrics, type SessionMetrics } from '../src/engine/metrics';
import { betterThanBefore } from '../src/engine/trend';

const session = (cleanPart: number, o: Partial<SessionMetrics> = {}, n = 60): SessionMetrics => {
  const m = emptyMetrics();
  Object.assign(m.punches.jab, { total: n, clean: Math.round(n * cleanPart), flawed: n - Math.round(n * cleanPart) });
  return Object.assign(m, { activeMs: 300_000, guardDrops: 0 }, o);
};

describe('what got better', () => {
  it('says the clearest improvement, with both numbers', () => {
    expect(betterThanBefore(session(0.8), [session(0.6), session(0.6), session(0.6)])).toBe('80% of your punches were clean, up from 60%.');
    expect(betterThanBefore(session(0.67, { guardReturnN: 40, guardReturnSumMs: 40 * 300 }), [1, 2].map(() => session(0.6, { guardReturnN: 40, guardReturnSumMs: 40 * 480 })))).toContain('0.30 s, before it was 0.48 s');
  });
  it('stays quiet when it is the same, worse, or there is too little to compare', () => {
    expect(betterThanBefore(session(0.62), [session(0.6), session(0.6)])).toBeNull();
    expect(betterThanBefore(session(0.4), [session(0.6), session(0.6)])).toBeNull();
    expect(betterThanBefore(session(0.9), [session(0.5)])).toBeNull();
    expect(betterThanBefore(session(0.9, {}, 12), [session(0.5), session(0.5)])).toBeNull();
    expect(betterThanBefore(emptyMetrics(), [])).toBeNull();
  });
  it('only looks at the last five', () => {
    const old = Array.from({ length: 20 }, () => session(0.2));
    expect(betterThanBefore(session(0.82), [...Array.from({ length: 5 }, () => session(0.8)), ...old])).toBeNull();
  });
});

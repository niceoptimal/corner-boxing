// Detection on the independent fight simulator (tests/fightSim.ts): bladed stance, footwork,
// overlapping combinations, mixed styles and guards, tracker failures, 12-60 fps.
// Floors sit a little under today's level: raise them when detection improves, never lower them.
// These are REGRESSION_SEED rounds. The held-out rounds are only run by hand for a final report.
import { describe, expect, it } from 'vitest';
import { CURRENT, REGRESSION_SEED, quantile, reportBoxing, reportIdle, scoreBoxing, scoreIdle } from './fightScore';

describe('fight simulator', () => {
  it('shadow boxing: punches counted, typed, and reported as they land', { timeout: 60000 }, () => {
    const s = scoreBoxing(CURRENT, REGRESSION_SEED, 40, false);
    console.info(reportBoxing('FIGHT', s));
    expect(s.counted / s.truth).toBeGreaterThanOrEqual(0.87);
    expect(s.typed / s.truth).toBeGreaterThanOrEqual(0.85);
    expect(s.falsePunches / s.minutes).toBeLessThanOrEqual(1.5);
    expect(quantile(s.latency, 0.5)).toBeLessThanOrEqual(45);
    expect(s.headType / s.heads).toBeGreaterThanOrEqual(0.65);
    expect(s.falseHeads / s.minutes).toBeLessThanOrEqual(1);
  });
  it('everything that is not boxing', { timeout: 60000 }, () => {
    const s = scoreIdle(CURRENT, REGRESSION_SEED, 6, false);
    console.info(reportIdle('IDLE', s));
    expect(s.falsePunches / s.minutes).toBeLessThanOrEqual(1.6);
    expect(s.falseHeads / s.minutes).toBeLessThanOrEqual(0.5);
  });
});

// Detection on the independent fight simulator (tests/fightSim.ts): bladed stance, footwork,
// overlapping combinations, mixed styles and guards, tracker failures, 12-60 fps.
// Floors sit a little under today's level: raise them when detection improves, never lower them.
// Exception, Dec 2026: naming of textbook punches gave up about 3 points (0.85 -> 0.81) because the
// old naming called most real crosses, filmed from the front, hooks. The realistic fighters below
// also became harder (elbows out, loaded hooks, no depth): the version before scores 0.64 counted
// and 0.49 typed on them with 3.4 false punches a minute, so these floors are new, not lowered.
// These are REGRESSION_SEED rounds. The held-out rounds are only run by hand for a final report.
import { afterEach, describe, expect, it } from 'vitest';
import { CURRENT, REGRESSION_SEED, quantile, reportBoxing, reportIdle, scoreBoxing, scoreIdle } from './fightScore';
import { SIM } from './fightSim';

afterEach(() => { SIM.human = false; });

describe('fight simulator', () => {
  it('shadow boxing: punches counted, typed, and reported as they land', { timeout: 60000 }, () => {
    const s = scoreBoxing(CURRENT, REGRESSION_SEED, 40, false);
    console.info(reportBoxing('FIGHT', s));
    expect(s.counted / s.truth).toBeGreaterThanOrEqual(0.87);
    expect(s.typed / s.truth).toBeGreaterThanOrEqual(0.81);
    expect(s.falsePunches / s.minutes).toBeLessThanOrEqual(0.8);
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
  // Restless hands, wind-ups, glove to the ear, hardly any depth, and a pose model that now and then
  // sees the body the wrong way round or drags the resting hand along: what real rounds look like.
  it('people who never stand still', { timeout: 60000 }, () => {
    SIM.human = true;
    const s = scoreBoxing(CURRENT, REGRESSION_SEED + 5000, 40, false);
    console.info(reportBoxing('HUMAN', s));
    expect(s.counted / s.truth).toBeGreaterThanOrEqual(0.68);
    expect(s.typed / s.truth).toBeGreaterThanOrEqual(0.59);
    expect(s.falsePunches / s.minutes).toBeLessThanOrEqual(1.8);
  });
  it('bopping around without punching', { timeout: 60000 }, () => {
    SIM.human = true;
    const s = scoreIdle(CURRENT, REGRESSION_SEED + 5000, 6, false);
    console.info(reportIdle('HUMAN IDLE', s));
    expect(s.falsePunches / s.minutes).toBeLessThanOrEqual(1.6);
  });
});

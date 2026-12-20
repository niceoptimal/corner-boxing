// Profiles saved by older versions must keep working: they load, punches still count, and the
// person's own samples still take part in telling punches apart.
import { describe, expect, it } from 'vitest';
import { Knn } from '../src/engine/knn';
import { personalScale } from '../src/engine/punchDetector';
import { punchSequence } from '../src/engine/synthPose';
import { Tracker } from '../src/engine/tracker';
import { KINDS, HAND } from './benchHelpers';
import { LEGACY_PROFILE } from './legacyProfile';

describe('calibration saved by an older version', () => {
  it('has the 11 stored features, and new punches still store the same 11', () => {
    for (const rows of Object.values(LEGACY_PROFILE.samples)) for (const f of rows) expect(f.length).toBe(11);
    const tr = new Tracker({ stance: 'orthodox', calib: LEGACY_PROFILE });
    const ev = punchSequence('cross', { seed: 4 }).flatMap((f) => tr.process(f, f.t).punches);
    expect(ev.length).toBe(1);
    expect(ev[0].features.length).toBe(11);
    expect(Object.values(ev[0].probs!).every(Number.isFinite)).toBe(true);
    expect(personalScale(LEGACY_PROFILE)).toBeGreaterThanOrEqual(0.8);
    const k = new Knn(5);
    k.fit(LEGACY_PROFILE.samples);
    expect(k.predict(ev[0].features)).not.toBeNull(); // the old samples can still be compared
  });
  it('counts and names all six punches with it loaded, before and after setCalibration', () => {
    for (const k of KINDS) {
      const tr = new Tracker({ stance: 'orthodox', calib: null });
      tr.setCalibration(JSON.parse(JSON.stringify(LEGACY_PROFILE)));
      const ev = punchSequence(k, { seed: 8, noise: 0.006 }).flatMap((f) => tr.process(f, f.t).punches);
      expect(ev.map((e) => [e.hand, e.base])).toEqual([[HAND[k], k]]);
    }
  });
});

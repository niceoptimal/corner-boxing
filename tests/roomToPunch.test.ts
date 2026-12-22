// Too close to the phone and the hands leave the picture mid-punch: say so while they walk into position.
import { describe, expect, it } from 'vitest';
import { CalibrationSession } from '../src/engine/calibration';
import { assessFrame, STEP_BACK, tooTight } from '../src/engine/frameQuality';
import { guardPose, toFrame } from '../src/engine/synthPose';
import type { PoseFrame } from '../src/engine/types';

const at = (scale: number, aspect = 0.75): PoseFrame => {
  const f = toFrame(guardPose(), 0);
  return { ...f, aspect, image: f.image.map((l) => ({ ...l, x: 0.5 + (l.x - 0.5) * scale, y: 0.55 + (l.y - 0.5) * scale })) };
};

describe('room to punch', () => {
  it('is measured against the width of the picture', () => {
    expect(tooTight(at(1).image, 0.75)).toBe(false);
    expect(tooTight(at(1.5).image, 0.75)).toBe(true);
    expect(tooTight(at(1.5).image, 1.778)).toBe(false); // on its side there's plenty of room
    expect(tooTight(null)).toBe(false);
  });
  it('calibration asks for one more step back, but a small room can still go on', () => {
    const c = new CalibrationSession('orthodox'), near = at(1.4), q = assessFrame(near.image, false);
    expect(q.torsoOk).toBe(true);
    expect(c.update(1000, near, null, q).prompt).toBe(STEP_BACK);
    let t = 1000; while (c.step === 'framing' && t < 60000) c.update(t += 33, near, null, q);
    expect(c.step).toBe('guard');
    expect(t).toBeGreaterThan(12000); expect(t).toBeLessThan(16000);
  });
  it('a good distance is not held up', () => {
    const c = new CalibrationSession('orthodox'), f = at(1), q = assessFrame(f.image, false);
    let t = 1000; while (c.step === 'framing' && t < 60000) c.update(t += 33, f, null, q);
    expect(t).toBeLessThan(3000);
  });
});

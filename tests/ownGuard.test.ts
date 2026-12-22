// Somebody who boxes with the front hand low must get through calibration, somebody with both hands down must not.
import { describe, expect, it } from 'vitest';
import { CalibrationSession } from '../src/engine/calibration';
import { boxingRound, calibrationRound, SIM, type Fighter } from './fightSim';
import { Tracker } from '../src/engine/tracker';

const NEUTRAL = { x: 0, y: 0, z: 0 };
function ask(lead: number, rear: number, wobble = 0) {
  const c = new CalibrationSession('orthodox') as unknown as { step: string; partial: { guardDistLead: number } | null; update: CalibrationSession['update'] };
  c.step = 'guard';
  const world = Array.from({ length: 33 }, (_, i) => ({ x: i % 2 ? 0.2 : -0.2, y: i / 50, z: 0 }));
  for (let t = 1; t < 16_000; t += 33) {
    const d = wobble * Math.sin(t / 300);
    const ff = { t, sw: 0.4, lead: { guardDist: lead + d }, rear: { guardDist: rear }, headRel: NEUTRAL, headHip: NEUTRAL, headPitch: 0, feetVisible: false, footRatio: 1 };
    const u = c.update(t, { world } as never, ff as never, { upperBodyOk: true, torsoOk: true, issue: 'ok', framing: 1 } as never);
    if (c.step === 'punches') return { t, say: u.say, lead: c.partial!.guardDistLead };
  }
  return null;
}

describe('your own guard', () => {
  it('hands up is taken at once', () => { expect(ask(0.5, 0.5)!.t).toBeLessThan(3200); });
  it('a low front hand is taken after a while, and said', () => {
    const r = ask(1.6, 0.6)!;
    expect(r.t).toBeGreaterThan(10_000); expect(r.t).toBeLessThan(12_500);
    expect(r.say).toContain('your guard'); expect(r.lead).toBe(1.3);
  });
  it('both hands down, a hanging arm or waving about is still not a guard', () => {
    expect(ask(1.6, 1.6)).toBeNull(); expect(ask(2.6, 0.5)).toBeNull(); expect(ask(1.5, 0.6, 0.4)).toBeNull();
  });
  it('works from a filmed body too', () => {
    SIM.human = true;
    try {
      const rd = boxingRound(41, 1000), f: Fighter = { ...rd.fighter, guard: 'lowLead', low: 0.1 }, { frames } = calibrationRound(f, { ...rd.camera, dist: 2.6 }, 3);
      const c = new CalibrationSession(f.stance), tr = new Tracker({ stance: f.stance, calib: null }); c.ownGuardAfterMs = 0;
      for (const { t, frame } of frames) { if (t > 5200) break; const o = tr.process(frame, t); c.update(t, o.frame, o.ff, o.quality); }
      expect(c.partial).not.toBeNull();
    } finally { SIM.human = false; }
  });
});

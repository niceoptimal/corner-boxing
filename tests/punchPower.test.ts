import { describe, expect, it } from 'vitest';
import { PunchPower } from '../src/engine/punchPower';

const p = (turn: number | null, ms = 300) => ({ shoulderTurnDeg: turn, tStart: 0, tPeak: ms });

describe('how much is behind a punch', () => {
  it('the body counts, not the arm', () => {
    const x = new PunchPower();
    expect(x.rate(p(21), 'cross')).toBeGreaterThan(0.85);
    expect(x.rate(p(4), 'cross')).toBeLessThan(0.4);
    expect(x.rate(p(12), 'cross')).toBeGreaterThan(x.rate(p(6), 'cross'));
  });
  it('compares you with yourself, but arm punches never become full power', () => {
    const stiff = new PunchPower(), arm = new PunchPower();
    for (let i = 0; i < 12; i++) { stiff.rate(p(14), 'cross'); arm.rate(p(4), 'cross'); }
    expect(stiff.rate(p(14), 'cross')).toBeGreaterThan(0.85);
    expect(arm.rate(p(4), 'cross')).toBeLessThan(0.5);
  });
  it('quicker than usual helps a little; nothing measured is an ordinary punch', () => {
    const x = new PunchPower();
    for (let i = 0; i < 10; i++) x.rate(p(12, 300), 'jab');
    expect(x.rate(p(8, 200), 'jab')).toBeGreaterThan(x.rate(p(8, 400), 'jab'));
    expect(x.rate(p(null), 'jab')).toBe(0.6);
  });
});

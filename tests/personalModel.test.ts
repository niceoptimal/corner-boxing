// Self-learning recognition: it must help people who punch unusually, and must not be fooled.
import { describe, expect, it } from 'vitest';
import { PERSONAL, PersonalModel } from '../src/engine/personalModel';
import { Tracker } from '../src/engine/tracker';
import type { PunchBase, PunchEvent } from '../src/engine/types';
import { calibrateInto, evaluate, PERSONAL_REGRESSION as SEED, trainSession, zero, type SessionOpts } from './personalScore';
import { persona, personaBoxing, type PersonaKind } from './personas';

const trained = (kind: PersonaKind, i: number, sessions: number, o?: SessionOpts, calibrated = true) => {
  const p = persona(kind, SEED + i * 37), m = new PersonalModel(p.fighter.stance);
  if (calibrated) calibrateInto(m, p, SEED + i * 9000 + 1);
  for (let s = 0; s < sessions; s++) trainSession(m, p, SEED + i * 9000 + 100 + s * 10, s, o);
  return { p, m };
};
/** like the app: calibration is saved first, training comes later */
const separately = (kind: PersonaKind, i: number) => {
  const p = persona(kind, SEED + i * 37), m = new PersonalModel(p.fighter.stance);
  calibrateInto(m, p, SEED + i * 9000 + 1);
  const later = PersonalModel.load(JSON.stringify(m.endSession()), p.fighter.stance);
  trainSession(later, p, SEED + i * 9000 + 100, 1);
  return later;
};
const typedGain = (kind: PersonaKind, people: number, sessions: number, o?: SessionOpts, calibrated = true) => {
  const a = zero(), b = zero();
  for (let i = 0; i < people; i++) { const { p, m } = trained(kind, i, sessions, o, calibrated); evaluate(p, null, SEED + i * 9000, a); evaluate(p, m.serialise(), SEED + i * 9000, b); }
  expect(b.counted).toBe(a.counted); // it never decides whether something was a punch
  expect(b.falseP + b.idle).toBe(a.falseP + a.idle);
  return (b.typed - a.typed) / a.n;
};

describe('personal model', () => {
  it('unusual form is read better after two sessions', { timeout: 60000 }, () => { expect(typedGain('mixedUpForm', 4, 2)).toBeGreaterThan(0.02); });
  it('also learns when calibration was saved as a session of its own', { timeout: 60000 }, () => {
    const hands = [0, 1, 2].map((i) => separately('mixedUpForm', i).status.learned.length);
    expect(hands.reduce((a, b) => a + b)).toBeGreaterThanOrEqual(4);
  });
  it('ordinary boxers lose next to nothing', { timeout: 60000 }, () => { expect(typedGain('average', 3, 2)).toBeGreaterThan(-0.015); });
  it('always throwing a hook when an uppercut is called teaches it nothing', { timeout: 60000 }, () => {
    expect(typedGain('average', 3, 2, { swap: { leadUppercut: 'leadHook', rearUppercut: 'rearHook' } }, false)).toBeGreaterThan(-0.02);
  });
  it('wrong answers on the "not a mistake" button do little harm', { timeout: 60000 }, () => { expect(typedGain('average', 3, 2, { badLabels: 0.4 })).toBeGreaterThan(-0.02); });

  it('watching somebody box without any call or label changes nothing', () => {
    const p = persona('average', SEED), m = new PersonalModel(p.fighter.stance), tr = new Tracker({ stance: p.fighter.stance, calib: null });
    tr.setPersonal(m);
    for (const { t, frame } of personaBoxing(p, SEED + 1, 0).frames) tr.process(frame, t);
    m.endSession();
    expect(m.status).toMatchObject({ examples: 0, learned: [], sessions: 0 });
  });

  it('somebody else on the phone: switched off for them, and the saved model survives', { timeout: 60000 }, () => {
    const { p, m } = trained('mixedUpForm', 0, 1), before = JSON.stringify(m.serialise());
    const other = persona('average', SEED + 900);
    other.fighter = { ...other.fighter, stance: p.fighter.stance, hs: p.fighter.hs * 1.18, torso: p.fighter.torso * 0.88 };
    const tr = new Tracker({ stance: p.fighter.stance, calib: null });
    tr.setPersonal(m);
    for (const { t, frame } of personaBoxing(other, SEED + 901, 0).frames) tr.process(frame, t);
    expect(m.status).toMatchObject({ active: false, reason: 'body' });
    m.endSession();
    expect(JSON.stringify(m.serialise())).toBe(before);
    expect(m.status.active).toBe(true); // ready for the owner next time
  });

  it('saves small, loads back the same, and starts empty from anything it cannot trust', { timeout: 60000 }, () => {
    const { p, m } = trained('average', 1, 1), text = JSON.stringify(m.serialise());
    expect(text.length).toBeLessThan(24_000);
    expect(JSON.stringify(PersonalModel.load(text, p.fighter.stance).serialise())).toBe(text);
    for (const bad of [null, undefined, '', '{', 'null', '[]', '{"v":1}', { ...m.serialise(), v: 2 }, { ...m.serialise(), now: { lead: [1], rear: null } }])
      expect(PersonalModel.load(bad, p.fighter.stance).status.examples).toBe(0);
    expect(PersonalModel.load(text, 'southpaw').status.examples).toBe(0);
    m.reset();
    expect(m.status).toMatchObject({ examples: 0, learned: [], sessions: 0, active: true });
  });

  it('every correction is bounded, whatever it was taught', { timeout: 60000 }, () => {
    const m = new PersonalModel('orthodox'), out = new Float64Array(3);
    let x = 1;
    const r = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const ks: PunchBase[] = ['jab', 'leadHook', 'leadUppercut'];
    for (let s = 0; s < 5; s++) {
      for (let i = 0; i < 60; i++) { const k = i % 3; m.label({ hand: 'lead', features: Array.from({ length: 11 }, (_, j) => (j === k ? 5 : r())), model: [0.01, 0.33, 0.33, 0.33] } as PunchEvent, ks[k], 'correction'); }
      m.endSession();
    }
    for (let i = 0; i < 200; i++) { out.fill(0); m.typeShift('lead', Array.from({ length: 11 }, () => (r() - 0.5) * 40), out); for (const v of out) expect(Math.abs(v)).toBeLessThanOrEqual(PERSONAL.maxType); }
  });

  it('does not touch grading, and costs next to nothing', { timeout: 60000 }, () => {
    const { p, m } = trained('mixedUpForm', 1, 1);
    const run = (pm: PersonalModel | null) => { const tr = new Tracker({ stance: p.fighter.stance, calib: null }); tr.setPersonal(pm); return { th: { ...tr.thresholds }, ev: personaBoxing(p, SEED + 77, 0).frames.flatMap(({ t, frame }) => tr.process(frame, t).punches) }; };
    const a = run(null), b = run(m);
    expect(b.th).toEqual(a.th);
    expect(b.ev.map((e) => [e.guardReturnMs, e.otherHandUp, e.target, e.shoulderTurnDeg])).toEqual(a.ev.map((e) => [e.guardReturnMs, e.otherHandUp, e.target, e.shoulderTurnDeg]));
    const t0 = performance.now();
    m.endRound();
    expect(performance.now() - t0).toBeLessThan(250);
  });
});

// Trains a PersonalModel on simulated sessions and scores the tracker with and without it.
//
// SEEDS. Same rule as fightScore.ts: PERSONAL_TUNE for development, PERSONAL_HELD_OUT only for the
// final report, PERSONAL_REGRESSION for the everyday test.
import { PersonalModel, type PersonalState } from '../src/engine/personalModel';
import { Tracker } from '../src/engine/tracker';
import type { CalibrationProfile, PunchEvent } from '../src/engine/types';
import { ACTIVITIES } from './fightSim';
import { padRound, personaBoxing, personaCalibration, personaIdle, type Persona } from './personas';

export const PERSONAL_TUNE = 100_000, PERSONAL_REGRESSION = 300_000, PERSONAL_HELD_OUT = 1_900_000;
// (900_000 was the first final set. It showed that learning stalled when calibration was saved as its
// own session; after that was fixed it no longer counted as unseen.)

/** Calibration: the person is told what to throw, so every punch of that hand is labelled. */
export function calibrateInto(m: PersonalModel, p: Persona, seed: number) {
  const { frames, slots } = personaCalibration(p, seed), tr = new Tracker({ stance: p.fighter.stance, calib: null });
  tr.setPersonal(m);
  for (const { t, frame } of frames) for (const ev of tr.process(frame, t).punches) { const s = slots.find((x) => ev.tPeak < x.until); if (s && ev.tPeak > 5400) m.label(ev, s.base, 'calibration'); }
}
export interface SessionOpts { rounds?: number; calls?: number; wrong?: number; skip?: number; /** 'wasn't a mistake' pressed at random on this share of punches with a random answer */ badLabels?: number; swap?: Parameters<typeof padRound>[6] }
export function trainSession(m: PersonalModel, p: Persona, seed: number, session: number, o: SessionOpts = {}): PersonalState {
  for (let k = 0; k < (o.rounds ?? 3); k++) {
    const rd = padRound(p, seed + k, session, o.calls ?? 14, o.wrong ?? 0.05, o.skip ?? 0.05, o.swap), tr = new Tracker({ stance: p.fighter.stance, calib: null });
    tr.setPersonal(m);
    for (const c of rd.calls) m.called(c.base, c.at);
    const evs: PunchEvent[] = [];
    for (const { t, frame } of rd.frames) evs.push(...tr.process(frame, t).punches);
    if (o.badLabels) evs.forEach((e, i) => { if ((i * 7919) % 100 < o.badLabels! * 100) m.label(e, e.hand === 'lead' ? (['jab', 'leadHook', 'leadUppercut'] as const)[i % 3] : (['cross', 'rearHook', 'rearUppercut'] as const)[i % 3], 'correction'); });
    m.endRound();
  }
  return m.endSession();
}
export interface PersonalScore { n: number; counted: number; typed: number; falseP: number; min: number; idle: number; idleMin: number }
export const zero = (): PersonalScore => ({ n: 0, counted: 0, typed: 0, falseP: 0, min: 0, idle: 0, idleMin: 0 });
/** Shadow boxing and idling by this person (never used for learning), with a saved model or without. */
export function evaluate(p: Persona, state: PersonalState | null, seed: number, into: PersonalScore, rounds = 3, calib: CalibrationProfile | null = null) {
  const tracker = () => { const tr = new Tracker({ stance: p.fighter.stance, calib }); if (state) tr.setPersonal(PersonalModel.load(JSON.stringify(state), p.fighter.stance)); return tr; };
  for (let j = 0; j < rounds; j++) {
    const rd = personaBoxing(p, seed + 5000 + j, 50 + j), tr = tracker(), ev: PunchEvent[] = [], used = new Set<PunchEvent>();
    for (const { t, frame } of rd.frames) ev.push(...tr.process(frame, t).punches);
    for (const q of rd.punches) {
      const e = ev.filter((x) => !used.has(x) && x.hand === q.hand && Math.abs(x.tPeak - q.t) < 221).sort((a, b) => Math.abs(a.tPeak - q.t) - Math.abs(b.tPeak - q.t))[0];
      into.n++;
      if (e) { used.add(e); into.counted++; if (e.base === q.base) into.typed++; }
    }
    into.falseP += ev.length - used.size; into.min += 1 / 3;
  }
  ACTIVITIES.forEach((a, i) => {
    if ((i + p.seed) % 4) return;
    const rd = personaIdle(p, a, seed + 6000 + i, 60), tr = tracker();
    for (const { t, frame } of rd.frames) into.idle += tr.process(frame, t).punches.length;
    into.idleMin += 0.2;
  });
}
export const show = (s: PersonalScore) => `counted ${((s.counted / s.n) * 100).toFixed(1)} typed ${((s.typed / s.n) * 100).toFixed(1)} false ${(s.falseP / s.min).toFixed(2)} idle ${(s.idle / s.idleMin).toFixed(2)}`;

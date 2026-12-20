// Simulated people who box in their own, unusual way, for tests/personalModel.test.ts.
// Each person keeps the same body, habits and phone position across sessions (with small changes).
import type { PunchBase } from '../src/engine/types';
import { boxingRound, calibrationRound, idleRound, randomCamera, randomFighter, rng, Scene, type Activity, type Camera, type Fighter, type PunchStyle } from './fightSim';

export const PERSONAS = ['average', 'shortPuncher', 'loopingHooks', 'lowHands', 'slow', 'fast', 'noisyCamera', 'southpaw', 'mixedUpForm'] as const;
export type PersonaKind = (typeof PERSONAS)[number];
export interface Persona { kind: PersonaKind; seed: number; fighter: Fighter; camera: Camera; styles: PunchStyle[] }

export function persona(kind: PersonaKind, seed: number): Persona {
  const r = rng(seed * 31 + PERSONAS.indexOf(kind) * 7919 + 5), fighter = randomFighter(r), camera = randomCamera(r);
  fighter.stance = kind === 'southpaw' ? 'southpaw' : 'orthodox';
  if (camera.fps < 24) camera.fps = 30;
  camera.failRate = Math.min(camera.failRate, 0.2);
  let styles: PunchStyle[] = ['snappy', 'snappy', 'arm'];
  if (kind === 'shortPuncher') { fighter.quirk = { reach: 0.68 }; styles = ['short', 'short', 'arm']; }
  if (kind === 'loopingHooks') { fighter.quirk = { swing: 0.16 }; styles = ['looping']; }
  if (kind === 'lowHands') { fighter.guard = 'lowLead'; fighter.quirk = { handsLow: 0.16 }; styles = ['lazy', 'snappy']; }
  if (kind === 'slow') { fighter.speed = 0.5; styles = ['lazy', 'arm']; }
  if (kind === 'fast') { fighter.speed = 1.75; styles = ['snappy', 'short']; }
  if (kind === 'noisyCamera') { camera.noise = 2.4; camera.failRate = 0.5; camera.dropRate = 0.03; }
  if (kind === 'mixedUpForm') fighter.quirk = { elbow: 0.75, swing: 0.05 };
  return { kind, seed, fighter, camera, styles };
}

/** The phone never stands in exactly the same place twice. */
export function cameraOn(p: Persona, session: number): Camera {
  const r = rng(p.seed * 977 + session * 13 + 3), c = p.camera;
  return { ...c, yaw: c.yaw + (r() - 0.5) * 16, dist: c.dist + (r() - 0.5) * 0.4, height: c.height + (r() - 0.5) * 0.2 };
}
export const personaBoxing = (p: Persona, seed: number, session: number, ms = 20000) => boxingRound(seed, ms, { fighter: p.fighter, camera: cameraOn(p, session), styles: p.styles });
export const personaIdle = (p: Persona, kind: Activity, seed: number, session: number, ms = 12000) => idleRound(kind, seed, ms, { fighter: p.fighter, camera: cameraOn(p, session) });
export const personaCalibration = (p: Persona, seed: number) => calibrationRound(p.fighter, cameraOn(p, 0), seed);

const BASES: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
export interface DrillCall { base: PunchBase; at: number; thrown: PunchBase | null }
/** A pad round: single calls on a beat. `wrong` = share of calls answered with some other punch; `swap` = always throws B when A is called. */
export function padRound(p: Persona, seed: number, session: number, calls: number, wrong = 0.05, skip = 0.05, swap?: Partial<Record<PunchBase, PunchBase>>) {
  const r = rng(seed), s = new Scene(p.fighter, r), out: DrillCall[] = [];
  let t = 1200, free = 0;
  for (let i = 0; i < calls; i++) {
    const base = BASES[Math.floor(r() * 6)], at = t + 650;
    const u = r(), other = BASES[Math.floor(r() * 6)];
    const thrown = swap?.[base] ? swap[base]! : u < wrong ? other : u < wrong + skip ? null : base;
    if (thrown) {
      const react = at - 190 / p.fighter.speed + (r() - 0.45) * 260;
      free = s.punch(thrown, Math.max(free + 60, react), p.styles[Math.floor(r() * p.styles.length)], r() < 0.1).home;
    }
    out.push({ base, at, thrown });
    t = Math.max(t + 1300, free - 200) + r() * 300;
  }
  return { calls: out, frames: s.film(cameraOn(p, session), t + 1500, r), punches: s.punches };
}

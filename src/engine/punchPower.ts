// How much of the body is behind a punch, 0..1. A camera can't weigh a punch, but it sees whether the
// shoulders turn into it: 17-23 degrees when they do, about 4 when only the arm goes (measured on
// simulated boxers). How long the arm takes says far less, so it only tips the scale. Everything is
// compared with the person's own punches: a small or stiff boxer can hit "hard" too. Pure.
import type { PunchBase, PunchEvent } from './types';

/** a well-turned punch, before we know the person (degrees) */
const TYPICAL: Record<PunchBase, number> = { jab: 14, cross: 20, leadHook: 23, rearHook: 23, leadUppercut: 13, rearUppercut: 13 };
const KEEP = 24, LEAST = 6;

export class PunchPower {
  private seen: Partial<Record<PunchBase, { turn: number; ms: number }[]>> = {};

  /** Rates this punch and remembers it. `base`: what was called, if known. */
  rate(ev: Pick<PunchEvent, 'shoulderTurnDeg' | 'tStart' | 'tPeak'>, base: PunchBase): number {
    if (ev.shoulderTurnDeg === null || !Number.isFinite(ev.shoulderTurnDeg)) return 0.6; // not measurable: an ordinary one
    const turn = Math.max(0, ev.shoulderTurnDeg), ms = ev.tPeak - ev.tStart, list = (this.seen[base] ??= []);
    const own = list.length >= LEAST ? [...list].sort((a, b) => a.turn - b.turn)[Math.floor(list.length * 0.8)].turn : TYPICAL[base];
    // someone who only ever uses the arm doesn't get to call that full power
    const full = Math.max(TYPICAL[base] * 0.6, Math.min(TYPICAL[base] * 1.6, own));
    const usual = list.length >= LEAST ? [...list].sort((a, b) => a.ms - b.ms)[list.length >> 1].ms : ms;
    const quick = Math.max(-1, Math.min(1, (usual - ms) / Math.max(80, usual)));
    list.push({ turn, ms });
    if (list.length > KEEP) list.shift();
    return Math.max(0.1, Math.min(1, 0.15 + 0.8 * Math.min(1.1, turn / full) + 0.15 * quick));
  }
}

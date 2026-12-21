// "You then and now": one typical punch of every type is kept from each session, as movement. Pure.
// Typical, not best: otherwise the comparison would show a lucky punch instead of progress.
import type { PunchBase, PunchEvent, Stance } from '../../engine/types';
import type { PoseRing } from './clip';

export interface PunchSample {
  id?: number;
  sessionId?: number;
  /** epoch ms */
  at: number;
  base: PunchBase;
  stance: Stance;
  clip: Int16Array;
  /** when it lands, ms into the clip */
  hit: number;
  /** hand back at the chin after this long; missing = it never came all the way */
  returnMs?: number;
  /** shoulder turn */
  turnDeg?: number;
  clean: boolean;
  /** how many of this punch it was picked from */
  of: number;
}

const CANDIDATES = 9, LEAST = 3, SURE = 0.7;
/** Of each punch, the first few and the latest few stay. What's in between is dropped. */
const KEEP_FIRST = 3, KEEP_LAST = 5;

/** How different two punches are: a tenth of a second on the way back counts like 8 degrees of turn. */
const apart = (a: PunchSample, b: PunchSample) =>
  Math.abs((a.returnMs ?? 1400) - (b.returnMs ?? 1400)) / 100 + Math.abs((a.turnDeg ?? 0) - (b.turnDeg ?? 0)) / 8 + (a.clean === b.clean ? 0 : 1);

export class SampleLog {
  private seen = new Map<PunchBase, { n: number; list: PunchSample[] }>();

  /** Every finished punch. The clip is only cut for the few that are kept. */
  add(ev: PunchEvent, ring: PoseRing, o: { stance: Stance; aspect: number; now: number; rand?: () => number }) {
    if (ev.base === 'unclear' || ev.verdict.status === 'unclear' || ev.confidence < SURE) return;
    const s = this.seen.get(ev.base) ?? { n: 0, list: [] };
    this.seen.set(ev.base, s);
    s.n++;
    // every punch of the session has the same chance of being among the candidates
    let slot = s.list.length;
    if (slot >= CANDIDATES) { slot = Math.floor((o.rand ?? Math.random)() * s.n); if (slot >= CANDIDATES) return; }
    const cut = ring.cut(ev.tStart - 250, Math.min(ev.tEnd + 200, ev.tPeak + 1500), o.aspect);
    if (!cut) return;
    const x: PunchSample = { at: Math.round(Date.now() - (o.now - ev.tPeak)), base: ev.base, stance: o.stance, clip: cut.clip, hit: Math.max(0, Math.round(ev.tPeak - cut.t0)), clean: ev.verdict.status === 'clean', of: 0 };
    if (ev.guardReturnMs !== null) x.returnMs = Math.round(ev.guardReturnMs);
    if (ev.shoulderTurnDeg !== null) x.turnDeg = Math.round(ev.shoulderTurnDeg);
    s.list[slot] = x;
  }

  /** One per punch type: the one the others are most like. */
  picks(): PunchSample[] {
    const out: PunchSample[] = [];
    for (const { n, list } of this.seen.values()) {
      if (list.length < LEAST) continue;
      let best = list[0], bd = Infinity;
      for (const a of list) { const d = list.reduce((q, b) => q + apart(a, b), 0); if (d < bd) { bd = d; best = a; } }
      best.of = n;
      out.push(best);
    }
    return out;
  }
}

/** Which stored ones to remove. `list` in any order. */
export function toDrop(list: Pick<PunchSample, 'id' | 'at' | 'base' | 'stance'>[]): number[] {
  const by = new Map<string, typeof list>();
  for (const x of list) { const k = `${x.stance}|${x.base}`; by.get(k)?.push(x) ?? by.set(k, [x]); }
  return [...by.values()].flatMap((g) => g.sort((a, b) => a.at - b.at).slice(KEEP_FIRST, -KEEP_LAST)).flatMap((x) => (x.id === undefined ? [] : [x.id]));
}

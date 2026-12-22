// The test round: three minutes in which the coach calls everything that is hard to read - single
// punches, fast doubles, combinations, rolling and bouncing without punching, and all of it once more
// side-on. What was called is the truth, so it scores itself. Pure.
import { PUNCH_LABELS } from './punchDetector';
import type { HandRole, PunchBase, PunchEvent } from './types';

export type Section = 'bounce' | 'singles' | 'combos' | 'rolls' | 'side';
export interface Step {
  t: number; until: number; section: Section;
  /** talk: getting ready, nothing counts. punch: these, in this order. still: moving without punching. */
  kind: 'talk' | 'punch' | 'still';
  punches: PunchBase[];
  /** on the screen / what the coach says */
  show: string; say: string;
}

const NAME: Record<PunchBase, string> = { jab: 'Jab', cross: 'Cross', leadHook: 'Lead hook', rearHook: 'Rear hook', leadUppercut: 'Lead uppercut', rearUppercut: 'Rear uppercut' };
const HAND: Record<PunchBase, HandRole> = { jab: 'lead', cross: 'rear', leadHook: 'lead', rearHook: 'rear', leadUppercut: 'lead', rearUppercut: 'rear' };
const SINGLE_MS = 2600, COMBO_MS = 3400;
const COMBOS: { p: PunchBase[]; show: string; say: string; n: number }[] = [
  { p: ['jab', 'jab'], show: 'Double jab', say: 'Double jab', n: 4 },
  { p: ['jab', 'cross'], show: '1 - 2', say: 'One two', n: 3 },
  { p: ['jab', 'jab', 'cross'], show: '1 - 1 - 2', say: 'One one two', n: 3 },
  { p: ['jab', 'cross', 'leadHook'], show: '1 - 2 - 3', say: 'One two three', n: 3 },
];

/** No two the same in a row, as far as that's possible. */
function shuffled<T>(bag: T[], rand: () => number): T[] {
  const left = [...bag], out: T[] = [];
  while (left.length) {
    const ok = left.map((_, i) => i).filter((i) => left[i] !== out[out.length - 1]);
    // whatever is left most often has to go first, or it ends up in a row at the end
    const count = (x: T) => left.filter((y) => y === x).length, from = ok.length ? ok : [0], most = Math.max(...from.map((i) => count(left[i])));
    const pick = from.filter((i) => count(left[i]) === most);
    out.push(left.splice(pick[Math.floor(rand() * pick.length)], 1)[0]);
  }
  return out;
}

export function makeRound(start: number, rand: () => number): Step[] {
  const out: Step[] = [];
  let t = start;
  const add = (section: Section, kind: Step['kind'], ms: number, show: string, say: string, punches: PunchBase[] = []) => { out.push({ t, until: t + ms, section, kind, punches, show, say }); t += ms; };
  const singles = (section: Section, each: number) => { for (const p of shuffled(PUNCH_LABELS.flatMap((b) => Array<PunchBase>(each).fill(b)), rand)) add(section, 'punch', SINGLE_MS, NAME[p], NAME[p], [p]); };
  add('bounce', 'talk', 5500, 'Bounce, no punches', 'Hands up and bounce around, like between punches. Don’t throw anything.');
  add('bounce', 'still', 12_000, 'Bounce, no punches', '');
  add('singles', 'talk', 5500, 'One punch per call', 'Now one punch per call. Throw it, then back to guard.');
  singles('singles', 4);
  add('combos', 'talk', 5000, 'Combinations', 'Now combinations. As fast as you really throw them.');
  for (const c of shuffled(COMBOS.flatMap((x) => Array<typeof x>(x.n).fill(x)), rand)) add('combos', 'punch', COMBO_MS, c.show, c.say, c.p);
  add('rolls', 'talk', 5500, 'Slip and roll, no punches', 'Slip and roll now. Hands stay at your chin. No punches.');
  add('rolls', 'still', 14_000, 'Slip and roll, no punches', '');
  add('side', 'talk', 7000, 'Turn side-on', 'Turn side on, like you’re facing someone next to the phone. One punch per call.');
  singles('side', 2);
  return out;
}

/** They were gone from `last` for `gap` ms: everything that wasn't over yet moves back by that. */
export function wait(steps: Step[], last: number, gap: number) {
  for (const s of steps) { if (s.t > last) s.t += gap; if (s.until > last) s.until += gap; }
}

export interface Tally { called: number; found: number; named: number; extra: number; ms: number }
export interface RoundScore {
  total: Tally;
  bySection: Record<Section, Tally>;
  byPunch: Record<PunchBase, Tally>;
  /** punches counted while bouncing or rolling, per minute */
  falsePerMin: number;
  /** what each called punch was taken for: `jab>leadHook` → how often */
  mixups: Record<string, number>;
}
const tally = (): Tally => ({ called: 0, found: 0, named: 0, extra: 0, ms: 0 });

/** From the call to the first moment a punch can be the answer to it. */
const REACT_MS = 150;

/** Puts what was seen next to what was called, in order. Only the same hand can be the same punch. */
export function align(called: PunchBase[], seen: Pick<PunchEvent, 'base' | 'hand'>[]): (number | null)[] {
  const n = called.length, m = seen.length;
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const gain = (i: number, j: number) => (seen[j].hand !== HAND[called[i]] ? -1 : seen[j].base === called[i] ? 1.1 : 1);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], gain(i, j) + best[i + 1][j + 1]);
  const out: (number | null)[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    while (j < m && best[i][j] === best[i][j + 1] && best[i][j] > 0) j++;
    if (j < m && gain(i, j) > 0 && Math.abs(best[i][j] - (gain(i, j) + best[i + 1][j + 1])) < 1e-9) out.push(j++); else out.push(null);
  }
  return out;
}

/** Punches that were surely the called ones, whatever the app took them for: exactly as many of that hand
 * as were called, and nothing else. They teach the phone how this person punches. */
export function sureAnswers(steps: Step[], events: PunchEvent[]): { ev: PunchEvent; base: PunchBase }[] {
  return steps.flatMap((s) => {
    if (s.kind !== 'punch') return [];
    const seen = events.filter((e) => e.tPeak >= s.t + REACT_MS && e.tPeak < s.until + REACT_MS).sort((a, b) => a.tPeak - b.tPeak);
    return seen.length === s.punches.length && s.punches.every((p, i) => HAND[p] === seen[i].hand) ? s.punches.map((base, i) => ({ ev: seen[i], base })) : [];
  });
}

export function scoreRound(steps: Step[], events: PunchEvent[]): RoundScore {
  const total = tally(), mixups: RoundScore['mixups'] = {};
  const bySection = Object.fromEntries((['bounce', 'singles', 'combos', 'rolls', 'side'] as const).map((s) => [s, tally()])) as RoundScore['bySection'];
  const byPunch = Object.fromEntries(PUNCH_LABELS.map((p) => [p, tally()])) as RoundScore['byPunch'];
  let falses = 0, stillMs = 0;
  for (const s of steps) {
    if (s.kind === 'talk') continue;
    const sec = bySection[s.section], shift = s.kind === 'punch' ? REACT_MS : 0;
    const seen = events.filter((e) => e.tPeak >= s.t + shift && e.tPeak < s.until + shift).sort((a, b) => a.tPeak - b.tPeak);
    sec.ms += s.until - s.t; total.ms += s.until - s.t;
    if (s.kind === 'still') { falses += seen.length; stillMs += s.until - s.t; sec.extra += seen.length; total.extra += seen.length; continue; }
    const at = align(s.punches, seen);
    s.punches.forEach((p, i) => {
      const e = at[i] === null ? null : seen[at[i]!], named = e?.base === p;
      for (const x of [total, sec, byPunch[p]]) { x.called++; if (e) x.found++; if (named) x.named++; }
      if (e && !named) { const k = `${p}>${e.base}`; mixups[k] = (mixups[k] ?? 0) + 1; }
    });
    const extra = seen.length - at.filter((x) => x !== null).length;
    sec.extra += extra; total.extra += extra;
  }
  return { total, bySection, byPunch, falsePerMin: stillMs ? falses / (stillMs / 60_000) : 0, mixups };
}

// Combo notation, spoken calls and generators.
// Tokens as written here and as stored: 1..6 = jab, cross, lead hook, rear hook, lead uppercut, rear
// uppercut. What people hear and read is 1 jab, 2 cross, 3 hook, 4 uppercut (callNumber). Which hand
// follows from the combo; where it doesn't, the call names it: "left hook" (handUnclear).
// Suffix "b" = to the body (e.g. "3b"). Defense tokens: "slipL", "slipR", "roll", "duck", "pull".
import type { HeadMoveType, PunchBase, Target } from './types';

export type PunchToken = { kind: 'punch'; base: PunchBase; target: Target; num: number };
export type DefenseToken = { kind: 'defense'; move: HeadMoveType };
export type ComboToken = PunchToken | DefenseToken;

const BASES: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
const DEF: Record<string, HeadMoveType> = { slipL: 'slipLeft', slipR: 'slipRight', roll: 'roll', duck: 'duck', pull: 'pullBack' };

export function parseCombo(s: string): ComboToken[] {
  return s.trim().split(/[\s,-]+/).filter(Boolean).map((t) => {
    if (t in DEF) return { kind: 'defense', move: DEF[t] } as DefenseToken;
    const m = /^([1-6])(b?)$/.exec(t);
    if (!m) throw new Error(`Bad combo token: ${t}`);
    const num = Number(m[1]);
    return { kind: 'punch', base: BASES[num - 1], target: m[2] ? 'body' : 'head', num } as PunchToken;
  });
}

export function comboToString(c: ComboToken[]): string {
  return c.map((t) => (t.kind === 'punch' ? `${t.num}${t.target === 'body' ? 'b' : ''}` : Object.keys(DEF).find((k) => DEF[k] === t.move))).join('-');
}

const SPOKEN_NAME: Record<PunchBase, string> = {
  jab: 'jab', cross: 'right hand', leadHook: 'hook', rearHook: 'right hook', leadUppercut: 'uppercut', rearUppercut: 'right uppercut',
};
const DEF_SPOKEN: Record<HeadMoveType, string> = { slipLeft: 'slip', slipRight: 'slip right', roll: 'roll', duck: 'duck', pullBack: 'pull back' };
const DEF_SHORT: Record<HeadMoveType, string> = { slipLeft: 'SLIP L', slipRight: 'SLIP R', roll: 'ROLL', duck: 'DUCK', pullBack: 'PULL' };

const NUM_WORD = ['', 'one', 'two', 'three', 'four'];
const isLead = (t: PunchToken) => t.num % 2 === 1;
/** 1 jab, 2 cross, 3 hook, 4 uppercut */
export const callNumber = (t: PunchToken): number => (t.num <= 2 ? t.num : t.num <= 4 ? 3 : 4);
const sideOf = (t: PunchToken, stance: 'orthodox' | 'southpaw') => (isLead(t) === (stance === 'orthodox') ? 'left' : 'right');

/** A hook or uppercut whose hand doesn't follow from the combo. After a punch with the other hand it
 * does (1-2-3: the left hook), unless the same number comes twice. */
function handUnclear(c: readonly ComboToken[], i: number): boolean {
  const t = c[i], prev = c[i - 1];
  if (t.kind !== 'punch' || callNumber(t) < 3) return false;
  return !(prev?.kind === 'punch' && isLead(prev) !== isLead(t) && callNumber(prev) !== callNumber(t));
}

/** What a punch is called in a sentence: "the 3". */
export const punchCall = (t: PunchToken): string => String(callNumber(t));

/** The call as the coach actually says it: number words (never "1-2" read as "one to two"),
 * both slip directions named, and "body" attached to its punch. */
export function callText(c: ComboToken[], style: 'numbers' | 'names', stance: 'orthodox' | 'southpaw' = 'orthodox'): string {
  const parts = c.map((t, i) => {
    if (t.kind === 'defense') return t.move === 'slipLeft' ? 'slip left' : DEF_SPOKEN[t.move];
    if (style === 'numbers') return `${handUnclear(c, i) ? `${sideOf(t, stance)} ${callNumber(t) === 3 ? 'hook' : 'uppercut'}` : NUM_WORD[callNumber(t)]}${t.target === 'body' ? ' body' : ''}`;
    let n = SPOKEN_NAME[t.base];
    if (stance === 'southpaw') n = n.replace('right', 'left');
    return t.target === 'body' ? `${n} body` : n;
  });
  return parts.join(', ') + '!';
}

/** Library combos are written for an orthodox boxer (slip right loads the right hand). */
export function mirrorSlips(c: ComboToken[]): ComboToken[] {
  return c.map((t) => (t.kind === 'defense' && t.move === 'slipLeft' ? { ...t, move: 'slipRight' }
    : t.kind === 'defense' && t.move === 'slipRight' ? { ...t, move: 'slipLeft' } : t));
}

/** A written combination for this boxer: the slips change sides for a southpaw. */
export const comboFor = (s: string, stance: 'orthodox' | 'southpaw'): ComboToken[] => (stance === 'southpaw' ? mirrorSlips(parseCombo(s)) : parseCombo(s));

/** A whole combo on screen: the plain numbers, with L or R where the call names the hand. */
export const comboLabels = (c: readonly ComboToken[], stance: 'orthodox' | 'southpaw'): string[] =>
  c.map((t, i) => (t.kind === 'punch' && handUnclear(c, i) ? sideOf(t, stance)[0].toUpperCase() : '') + displayToken(t));

/** One move by itself (on a mitt, where the side is plain to see). */
export function displayToken(t: ComboToken): string {
  return t.kind === 'punch' ? `${callNumber(t)}${t.target === 'body' ? 'B' : ''}` : DEF_SHORT[t.move];
}

// Seeded PRNG so plans/combos are reproducible in tests.
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1_000_000) / 1_000_000; };
}

const LIBRARY: Record<number, string[]> = {
  1: ['1', '1-1', '1-2', '2', '1-1-2', '1-2-1', '1-1-1', '1b-1'],
  2: ['1-2-3', '1-2-3-2', '3-2', '1-6-3', '2-3-2', '1-2-5-2', '1b-2', '1-2b', '2-3', '1-3-2', '1-1-2b', '1-2-1-2', '1b-1-2'],
  3: ['1-2-3-2', '1-1-2-3', '1-2-3b-3', '5-2-3', '3b-3-2', '6-3-2', '1-2-slipR-2', '1-2-slipL-3', '1-2-roll-2', '1-2b-3', '1-6-3-2', '3-2-3', '2-5-2', '1b-2-3', '1-2-3-6', '1-slipR-2', 'slipL-3-2', '1-2-pull-2'],
  4: ['1-2-3-2-slipR-2', '1-1-2-roll-3-2', '2b-3-2-slipL-3', '1-6-3-2-roll-2', '3-4-3-2', '1-2-5-2-3', 'slipR-2-3-2', '1-2-3b-3-2', '1-1-2b-3-2', '1-2-3-2-1', '1-2-slipR-6-3', '1-2-slipL-3b-3', '1-2-pull-2-3', '2-3-6-3'],
  5: ['1-2-3-2-roll-2-3-2', '1-1-2-3b-3-2', 'slipL-3-2-3-roll-3', '1-2-3-4', '2-3-2-pull-2-3', '5-6-3-2-slipR-2-3', '1b-2b-3-2-roll-3-2', '1-2-3b-6-3-2', '1-1-2-slipR-2-3-2', '1-6-3-slipR-2-3-2', '1-2-pull-2-3-2', '1-2-5-2-roll-3-2'],
};

/** Pick a combo for a difficulty level (1..10). Weight list nudges toward weak punches. */
export function pickCombo(level: number, rand: () => number, weights: Partial<Record<PunchBase, number>> = {}, allowDefense = true,
  opts: { recent?: readonly string[]; stance?: 'orthodox' | 'southpaw' } = {}): ComboToken[] {
  const tier = Math.max(1, Math.min(5, Math.round(level / 2)));
  const pool: string[] = [];
  for (let t = Math.max(1, tier - 1); t <= tier; t++) pool.push(...(LIBRARY[t] ?? []));
  // Recently called combos drop out, as long as a few others are left.
  const fresh = opts.recent?.length ? pool.filter((s) => !opts.recent!.includes(s)) : pool;
  const usable = fresh.filter((s) => allowDefense || !/[a-z]{3}/i.test(s));
  const out = weightedPick(usable.length >= 2 ? fresh : pool, rand, weights, allowDefense);
  return opts.stance === 'southpaw' ? mirrorSlips(out) : out;
}

function weightedPick(pool: string[], rand: () => number, weights: Partial<Record<PunchBase, number>>, allowDefense: boolean): ComboToken[] {
  const scored = pool
    .map((s) => parseCombo(s))
    .filter((c) => allowDefense || c.every((x) => x.kind === 'punch'))
    // Mean weight per punch, so long combos aren't favoured just for being long.
    .map((c) => ({ c, w: 1 + (2 * c.reduce((a, x) => a + (x.kind === 'punch' ? weights[x.base] ?? 0 : 0), 0)) / c.length }));
  const total = scored.reduce((a, b) => a + b.w, 0);
  let r = rand() * total;
  for (const s of scored) { r -= s.w; if (r <= 0) return s.c; }
  return scored[scored.length - 1].c;
}

/** The placement test: the same twelve for everybody, from easy to hard, so that two people (or the
 * same one a month later) can be compared. */
export const PLACEMENT_COMBOS = ['1', '1-2', '1-1-2', '1-2-3', '2-3-2', '1-2-slipR-2', '1-6-3', '1-2b-3', '1-2-5-2', '1-2-slipL-3', '1-2-3-2-roll-2', '1-1-2-roll-3-2'];
export const placementCombo = (i: number, stance: 'orthodox' | 'southpaw') => comboFor(PLACEMENT_COMBOS[i % PLACEMENT_COMBOS.length], stance);

/** Bursts for the last ten seconds of a round. There's no time to show them, so only jabs and crosses. */
const FINISHERS = ['1-2-1-2', '1-1-2-1-2', '1-2-1-2-1-2'];
const DEFENSE_CALLS = ['slipL', 'slipR', 'roll', 'duck'];

/** Picks calls for a whole session without repeating itself. */
export class ComboPicker {
  private recent: string[] = [];
  constructor(private rand: () => number, private stance: 'orthodox' | 'southpaw' = 'orthodox') {}
  /** Library combos are remembered the way the library writes them, single dodges as they are called. */
  private remember(c: ComboToken[], keep = 5, mirrored = false) {
    const key = comboToString(mirrored ? mirrorSlips(c) : c);
    this.recent = [...this.recent.filter((k) => k !== key), key].slice(-keep);
    return c;
  }
  next(level: number, weights: Partial<Record<PunchBase, number>> = {}, allowDefense = true): ComboToken[] {
    return this.remember(pickCombo(level, this.rand, weights, allowDefense, { recent: this.recent, stance: this.stance }), 8, this.stance === 'southpaw');
  }
  defense(): ComboToken[] { return this.from(DEFENSE_CALLS); }
  finisher(level: number): ComboToken[] { return this.from(level < 3 ? FINISHERS.slice(0, 2) : FINISHERS); }
  private from(list: string[]) {
    const fresh = list.filter((s) => !this.recent.includes(s));
    const pool = fresh.length ? fresh : list.filter((s) => s !== this.recent[this.recent.length - 1]);
    return this.remember(parseCombo(pool[Math.floor(this.rand() * pool.length)]));
  }
}

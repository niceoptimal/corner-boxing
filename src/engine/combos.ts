// Combo notation, spoken calls and generators.
// Tokens: 1..6 = jab, cross, lead hook, rear hook, lead uppercut, rear uppercut.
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

/** Spoken call. style 'numbers' = "1, 2, 3!", 'names' = "jab, right hand, hook!" */
export function speakCombo(c: ComboToken[], style: 'numbers' | 'names', stance: 'orthodox' | 'southpaw' = 'orthodox'): string {
  const parts = c.map((t) => {
    if (t.kind === 'defense') return DEF_SPOKEN[t.move];
    if (style === 'numbers') return `${t.num}${t.target === 'body' ? ' body' : ''}`;
    let n = SPOKEN_NAME[t.base];
    if (stance === 'southpaw') n = n.replace('right', 'left');
    return t.target === 'body' ? `${n} to the body` : n;
  });
  return parts.join(', ') + '!';
}

export function displayToken(t: ComboToken): string {
  return t.kind === 'punch' ? `${t.num}${t.target === 'body' ? 'B' : ''}` : DEF_SHORT[t.move];
}

// Seeded PRNG so plans/combos are reproducible in tests.
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1_000_000) / 1_000_000; };
}

const LIBRARY: Record<number, string[]> = {
  1: ['1', '1-1', '1-2', '2', '1-1-2'],
  2: ['1-2-3', '1-2-3-2', '3-2', '1-6-3', '2-3-2', '1-2-5-2', '1b-2', '1-2b'],
  3: ['1-2-3-2', '1-1-2-3', '1-2-3b-3', '5-2-3', '3b-3-2', '6-3-2', '1-2-slipL-2', '1-2-roll-2'],
  4: ['1-2-3-2-slipR-2', '1-1-2-roll-3-2', '2b-3-2-slipL-3', '1-6-3-2-roll-2', '3-4-3-2', '1-2-5-2-3', 'slipR-2-3-2'],
  5: ['1-2-3-2-roll-2-3-2', '1-1-2-3b-3-2', 'slipL-3-2-3-roll-3', '1-2-3-4-5-6', '2-3-2-pull-2-3', '5-6-3-2-slipR-2-3', '1b-2b-3-2-roll-3-2'],
};

/** Pick a combo for a difficulty level (1..10). Weight list nudges toward weak punches. */
export function pickCombo(level: number, rand: () => number, weights: Partial<Record<PunchBase, number>> = {}, allowDefense = true): ComboToken[] {
  const tier = Math.max(1, Math.min(5, Math.round(level / 2)));
  const pool: string[] = [];
  for (let t = Math.max(1, tier - 1); t <= tier; t++) pool.push(...(LIBRARY[t] ?? []));
  const scored = pool
    .map((s) => parseCombo(s))
    .filter((c) => allowDefense || c.every((x) => x.kind === 'punch'))
    .map((c) => ({ c, w: 1 + c.reduce((a, x) => a + (x.kind === 'punch' ? weights[x.base] ?? 0 : 0), 0) }));
  const total = scored.reduce((a, b) => a + b.w, 0);
  let r = rand() * total;
  for (const s of scored) { r -= s.w; if (r <= 0) return s.c; }
  return scored[scored.length - 1].c;
}

export const NUMBER_SYSTEM: { num: string; name: string; desc: string }[] = [
  { num: '1', name: 'Jab', desc: 'Lead straight' },
  { num: '2', name: 'Cross', desc: 'Rear straight' },
  { num: '3', name: 'Lead hook', desc: 'Lead hand, elbow at 90°' },
  { num: '4', name: 'Rear hook', desc: 'Rear hand hook' },
  { num: '5', name: 'Lead uppercut', desc: 'Lead hand, from below' },
  { num: '6', name: 'Rear uppercut', desc: 'Rear hand, from below' },
  { num: 'B', name: 'Body', desc: 'Add "body" (e.g. 3 body) to go downstairs' },
  { num: 'Slip / Roll / Duck', name: 'Defense', desc: 'Move your head off the line' },
];

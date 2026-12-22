// A pad holder follows the boxer: throwing a combo faster than his beat is not "late".
import { describe, expect, it } from 'vitest';
import { comboFor } from '../src/engine/combos';
import { BotCombo, botConfig, type AttackCue, type MittCue } from '../src/engine/padBot';
import type { PunchBase, PunchEvent } from '../src/engine/types';

const punch = (base: PunchBase, tPeak: number, id: number) => ({
  kind: 'punch', id, base, hand: base === 'jab' || base.startsWith('lead') ? 'lead' : 'rear', target: 'head', tPeak, confidence: 0.95, features: Array(11).fill(0), verdict: { status: 'clean' },
}) as unknown as PunchEvent;

/** Throws the combo with `gap` ms between punches, starting on his first beat. */
function throwAt(call: string, level: number, gap: number) {
  const b = new BotCombo(comboFor(call, 'orthodox'), 0, botConfig(level), () => 0.5), t0 = b.cues[0].at;
  const bases = b.combo.map((x) => (x as { base: PunchBase }).base);
  let next = 0;
  for (let t = 0; t < t0 + 6000 && !b.done; t += 33) {
    while (next < bases.length && t >= t0 + next * gap) { b.onImpact(punch(bases[next], t0 + next * gap, next + 1)); next++; }
    b.tick(t, null);
  }
  return b.result!.verdict;
}

describe('the pads follow your pace', () => {
  for (const level of [1, 3, 5, 10]) for (const gap of [230, 300, 420])
    it(`level ${level}, a punch every ${gap} ms`, () => {
      for (const call of ['1-2', '1-1-2', '1-2-3', '1-2-3-2', '1-6-3-2']) expect(throwAt(call, level, gap), call).toEqual({ status: 'clean' });
    });
  it('one of two jabs unseen: the rest still counts, and nobody says "wrong hand"', () => {
    for (const level of [1, 5, 10]) for (const call of ['1-1-2', '1-1-2-3']) for (const gap of [260, 400]) for (const lost of [0, 1]) {
      const b = new BotCombo(comboFor(call, 'orthodox'), 0, botConfig(level), () => 0.5), t0 = b.cues[0].at;
      const ev = b.combo.map((x, i) => punch((x as { base: PunchBase }).base, t0 + i * gap, i + 1)).filter((_, i) => i !== lost);
      for (let t = 0; t < t0 + 6000 && !b.done; t += 33) { while (ev.length && t >= ev[0].tPeak) b.onImpact(ev.shift()!); b.tick(t, null); }
      expect(b.result!.verdict.status, `${call} level ${level} every ${gap} ms, jab ${lost + 1} unseen`).toBe('unclear');
    }
  });
  it('still says so when a punch really is late', () => { expect(throwAt('1-2-3', 5, 1900).status).toBe('flawed'); });
  it('a punch coming at you keeps its full warning', () => {
    const b = new BotCombo(comboFor('1-2-slipR-2', 'orthodox'), 0, botConfig(3), () => 0.5), c = b.cues as MittCue[], a = b.cues[2] as AttackCue;
    const warn = a.at - a.tellAt, from = c[0].at, gap = a.at - c[1].at;
    b.onImpact(punch('jab', from, 1)); b.onImpact(punch('cross', from + 260, 2));
    expect(Math.round(a.at - a.tellAt)).toBe(Math.round(warn));
    expect(Math.round(a.at - (from + 260))).toBe(Math.round(gap));
  });
});

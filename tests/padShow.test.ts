// The pad holder shows a new combination before it's worked.
import { describe, expect, it } from 'vitest';
import { callText, ComboPicker, displayToken, parseCombo, rng } from '../src/engine/combos';
import { ComboShow, repsFor } from '../src/engine/padBot';

describe('showing a combination', () => {
  it('shows every move once, in order, and ends after the last one', () => {
    const show = new ComboShow(parseCombo('1-2-slipR-3'), 1000, 500);
    expect(show.at).toHaveLength(4);
    expect([...show.at].sort((a, b) => a - b)).toEqual(show.at);
    expect(show.end).toBeGreaterThan(show.at[3]);
    const seen: number[] = [];
    for (let t = 1000; t <= show.end; t += 16) { const i = show.index(t); if (seen[seen.length - 1] !== i) seen.push(i); }
    expect(seen).toEqual([-1, 0, 1, 2, 3]);
  });
  it('stays slow enough to follow and quick enough not to bore, whatever the beat', () => {
    for (const beat of [150, 400, 700, 2000]) {
      const { at } = new ComboShow(parseCombo('1-1-2'), 0, beat);
      for (let i = 1; i < at.length; i++) { expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(500); expect(at[i] - at[i - 1]).toBeLessThanOrEqual(800); }
    }
  });
  it('lands each move exactly on its time', () => {
    const show = new ComboShow(parseCombo('1-2'), 0, 600);
    show.at.forEach((t, i) => { expect(show.progress(t, i)).toBeCloseTo(1); expect(show.progress(t - 100, i)).toBeLessThan(1); expect(show.progress(t + 5000, i)).toBe(2); });
  });
  it('works each combination more than once', () => {
    expect(repsFor(parseCombo('1-2-3'), 3)).toBe(3);
    expect(repsFor(parseCombo('1'), 3)).toBe(2);
    expect(repsFor(parseCombo('1-2-3'), 9)).toBe(2);
  });
});

describe('what he calls', () => {
  it('never says or shows a five or a six, at any level', () => {
    const r = rng(4);
    for (let level = 1; level <= 10; level++) {
      const picker = new ComboPicker(r);
      for (let i = 0; i < 120; i++) {
        const c = picker.next(level);
        expect(callText(c, 'numbers')).not.toMatch(/\b(5|6|five|six)\b/);
        for (const t of c) expect(displayToken(t)).not.toMatch(/[56]/);
      }
    }
  });
});

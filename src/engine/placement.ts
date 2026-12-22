import { START_LEVEL } from '../data/normalize';

// Placement assessment scoring -> starting level + curriculum skips.
export interface PlacementResult {
  punchClean: number | null; // 0..1
  comboClean: number | null;
  headSuccess: number | null;
  guardReturnMs: number | null;
  /** combos actually attempted (a short assessment says less, so it moves the level less) */
  combos?: number;
}

export interface Placement { level: number; skipTracks: string[]; summary: string }

export function scorePlacement(r: PlacementResult): Placement {
  // Throwing what was called counts most: clean form on the wrong punches isn't a level.
  const parts = [[r.comboClean, 0.55], [r.punchClean, 0.3], [r.headSuccess, 0.15]].filter((x): x is [number, number] => x[0] !== null);
  // Nothing could be judged (poor light, quit at once): start easy and say so.
  if (!parts.length) return { level: START_LEVEL, skipTracks: [], summary: 'I couldn’t see enough to place you, so you start easy. It adapts after every session.' };
  const trust = r.combos === undefined ? 1 : Math.min(1, r.combos / 8);
  const seen = parts.reduce((a, [v, w]) => a + v * w, 0) / parts.reduce((a, [, w]) => a + w, 0);
  const perf = 0.3 + trust * (seen - 0.3);
  const retBonus = r.guardReturnMs !== null ? (r.guardReturnMs < 450 ? 0.5 : r.guardReturnMs > 750 ? -0.5 : 0) : 0;
  // Hardly any combo right: the basics first, however nice the single punches look.
  const cap = r.comboClean === null ? 9 : r.comboClean < 0.2 ? 3 : r.comboClean < 0.35 ? 4.5 : 9;
  const level = Math.round(Math.max(2, Math.min(cap, 1.5 + perf * 7.5 + retBonus)) * 10) / 10;
  const skipTracks: string[] = [];
  if (perf >= 0.6) skipTracks.push('fundamentals');
  if (perf >= 0.75 && (r.comboClean ?? 0) >= 0.7) skipTracks.push('combos-basic');
  const summary =
    level >= 7 ? 'Sharp. You start at an advanced level.' :
    level >= 5 ? 'Solid. You start with proper combinations.' :
    level >= 3.5 ? 'A good base. You start with short combinations, and it gets harder as you go clean.' :
    'You start with the basics: jabs, crosses and short combinations. It rises quickly once they’re clean.';
  return { level, skipTracks, summary };
}

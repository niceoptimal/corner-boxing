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
  const parts: number[] = [];
  if (r.punchClean !== null) parts.push(r.punchClean);
  if (r.comboClean !== null) parts.push(r.comboClean);
  if (r.headSuccess !== null) parts.push(r.headSuccess);
  // Nothing could be judged (poor light, quit at once): start in the middle and say so.
  if (!parts.length) return { level: 4, skipTracks: [], summary: 'I couldn’t see enough to place you, so you start in the middle. It adapts after every session.' };
  const trust = r.combos === undefined ? 1 : Math.min(1, r.combos / 8);
  const perf = 0.5 + trust * (parts.reduce((a, b) => a + b, 0) / parts.length - 0.5);
  const retBonus = r.guardReturnMs !== null ? (r.guardReturnMs < 450 ? 0.5 : r.guardReturnMs > 750 ? -0.5 : 0) : 0;
  // Experienced amateur floor: never start below 3.
  const level = Math.round(Math.max(3, Math.min(9, 2 + perf * 7 + retBonus)) * 10) / 10;
  const skipTracks: string[] = [];
  if (perf >= 0.6) skipTracks.push('fundamentals');
  if (perf >= 0.75 && (r.comboClean ?? 0) >= 0.7) skipTracks.push('combos-basic');
  const summary =
    level >= 7 ? 'Sharp. Starting you at an advanced level.' :
    level >= 5 ? 'Solid. Starting you at an intermediate-advanced level.' :
    'Starting at a moderate level — it rises quickly as you go clean.';
  return { level, skipTracks, summary };
}

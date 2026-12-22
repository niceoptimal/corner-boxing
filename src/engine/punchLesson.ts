// What real test rounds taught the punch decision, on top of the simulated fighters it was trained on.
// Written by tests/tools/teach.ts: do not edit by hand. null = nothing yet.
export interface Lesson { mean: number[]; std: number[]; w: number[]; bias: number }
export const LESSON: { now: Lesson | null } = { now: null };

/** How much more (or less) a stroke looks like a punch than the general model thinks, in log-odds. */
export function lessonShift(l: Lesson, f: ArrayLike<number>): number {
  let s = l.bias;
  for (let i = 0; i < l.w.length; i++) if (l.w[i]) s += l.w[i] * Math.max(-3, Math.min(3, ((f[i] ?? 0) - l.mean[i]) / l.std[i]));
  return Math.max(-2.5, Math.min(2.5, s)); // a nudge, never a verdict of its own
}

// Fight camp: a date to train for. Today's workout follows the phase you're in. Pure.
//   build   - technique and fitness, about half of the camp
//   sharpen - more pad work, faster
//   peak    - rounds exactly as long as in your fight
//   taper   - the last week: less of everything, so you arrive fresh
//   night   - the fight itself: your full number of rounds with the pad holder
import { blockMinutes, type Block, type WorkoutPlan } from './adaptive';

export interface Camp {
  /** local midnights, epoch ms */
  start: number; fight: number;
  rounds: number; roundSec: number; restSec: number;
}
export type Phase = 'build' | 'sharpen' | 'peak' | 'taper' | 'eve' | 'night' | 'over';

export const FORMATS = [
  { l: 'Beginner · 3 × 2 min', rounds: 3, roundSec: 120, restSec: 60 },
  { l: 'Amateur · 3 × 3 min', rounds: 3, roundSec: 180, restSec: 60 },
  { l: 'Pro · 4 × 3 min', rounds: 4, roundSec: 180, restSec: 60 },
  { l: 'Pro · 6 × 3 min', rounds: 6, roundSec: 180, restSec: 60 },
] as const;
export const MIN_DAYS = 14, MAX_DAYS = 84;

export const midnight = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Whole days, also across a change to summer time. */
export const daysBetween = (a: number, b: number) => Math.round((midnight(b) - midnight(a)) / 86_400_000);
export const plusDays = (t: number, n: number) => { const d = new Date(midnight(t)); d.setDate(d.getDate() + n); return d.getTime(); };

/** Anything read from storage; null if it isn't a camp. */
export function normalizeCamp(x: unknown): Camp | null {
  const o = (typeof x === 'object' && x ? x : {}) as Record<string, unknown>;
  const n = (k: string, lo: number, hi: number) => { const v = o[k]; return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null; };
  const start = n('start', 1, 8e15), fight = n('fight', 1, 8e15), rounds = n('rounds', 1, 12), roundSec = n('roundSec', 60, 300), restSec = n('restSec', 20, 120);
  if (start === null || fight === null || rounds === null || roundSec === null || restSec === null || fight <= start) return null;
  return { start: midnight(start), fight: midnight(fight), rounds: Math.round(rounds), roundSec, restSec };
}

/** The first day of each phase. */
export function phaseStarts(c: Camp): { phase: Phase; from: number }[] {
  const work = Math.max(3, daysBetween(c.start, c.fight) - 7);
  const sharpen = Math.max(1, Math.round(work * 0.45)), peak = Math.max(sharpen + 1, Math.round(work * 0.75));
  return [{ phase: 'build', from: c.start }, { phase: 'sharpen', from: plusDays(c.start, sharpen) }, { phase: 'peak', from: plusDays(c.start, peak) },
    { phase: 'taper', from: plusDays(c.fight, -7) }, { phase: 'eve', from: plusDays(c.fight, -1) }, { phase: 'night', from: c.fight }, { phase: 'over', from: plusDays(c.fight, 1) }];
}

export interface CampDay { phase: Phase; /** 1 = first */ week: number; weeks: number; daysLeft: number; /** 0..1 of the camp */ done: number }
export function campDay(c: Camp, now: number): CampDay {
  const today = midnight(now), total = Math.max(1, daysBetween(c.start, c.fight)), at = Math.max(0, daysBetween(c.start, now));
  let phase: Phase = 'build';
  for (const p of phaseStarts(c)) if (today >= p.from) phase = p.phase;
  const weeks = Math.ceil(total / 7);
  return { phase, week: Math.min(weeks, Math.floor(at / 7) + 1), weeks, daysLeft: daysBetween(now, c.fight), done: Math.min(1, at / total) };
}

export const PHASE: Record<Phase, { name: string; text: string }> = {
  build: { name: 'Build', text: 'Technique and fitness first. Your weak points get the most time.' },
  sharpen: { name: 'Sharpen', text: 'More rounds with the pad holder, less time on basics.' },
  peak: { name: 'Peak', text: 'Rounds as long as in your fight, with the same rest.' },
  taper: { name: 'Final week', text: 'Less of everything. You’re fit now, so arrive fresh.' },
  eve: { name: 'The day before', text: 'Just loosen up. Nothing you do today makes you better tomorrow.' },
  night: { name: 'Fight night', text: 'Every round, start to finish. This is what the camp was for.' },
  over: { name: 'Camp over', text: 'Take a few easy days.' },
};

/** Today's workout, bent towards the fight. */
export function campWorkout(plan: WorkoutPlan, c: Camp, now: number): WorkoutPlan {
  const { phase } = campDay(c, now);
  if (phase === 'over') return plan;
  const fight = { roundSec: c.roundSec, restSec: c.restSec };
  let drills = 0;
  const blocks = plan.blocks.flatMap((b): Block[] => {
    switch (b.kind) {
      case 'rope': return [phase === 'build' ? { ...b, intervals: b.intervals + 1 } : phase === 'eve' || phase === 'night' ? { ...b, intervals: 2 } : b];
      case 'drill': return phase === 'eve' || phase === 'night' || (++drills > 1 && phase !== 'build') ? [] : [b];
      case 'pads':
        if (phase === 'eve') return [];
        if (phase === 'night') return [{ ...b, ...fight, title: 'Fight night', rounds: c.rounds }];
        if (phase === 'peak') return [{ ...b, ...fight, title: 'Fight rounds', rounds: c.rounds }];
        if (phase === 'taper') return [{ ...b, ...fight, title: 'Fight rounds', rounds: Math.max(1, Math.min(2, c.rounds - 1)) }];
        return [phase === 'sharpen' ? { ...b, rounds: b.rounds + 1 } : b];
      case 'shadow': return [{ ...b, rounds: phase === 'eve' ? 2 : phase === 'night' || phase === 'taper' ? 1 : phase === 'build' ? b.rounds : Math.min(2, b.rounds), ...(phase === 'eve' ? { roundSec: 120, restSec: 60 } : {}) }];
      case 'conditioning': {
        const k = phase === 'build' ? 1.15 : phase === 'sharpen' ? 1 : phase === 'peak' ? 0.8 : 0;
        return k ? [{ ...b, items: b.items.map((i) => ({ ...i, target: Math.max(1, Math.round(i.target * k)) })) }] : [];
      }
      default: return [b];
    }
  });
  // a last loosening round before the bell, not after it
  if (phase === 'night') { const s = blocks.findIndex((b) => b.kind === 'shadow'), p = blocks.findIndex((b) => b.kind === 'pads'); if (s > p && p >= 0) blocks.splice(p, 0, blocks.splice(s, 1)[0]); }
  const sum = () => blocks.reduce((a, b) => a + blockMinutes(b), 0);
  // the camp must not make a 30-minute day a 40-minute one: shadowboxing gives way first, then pads, but never the fight rounds
  for (const kind of ['shadow', 'pads'] as const) {
    const i = blocks.findIndex((b) => b.kind === kind);
    if (i < 0 || (kind === 'pads' && phase !== 'build' && phase !== 'sharpen')) continue;
    while (sum() > plan.minutes + 3) { const b = blocks[i] as Extract<Block, { kind: 'pads' | 'shadow' }>; if (b.rounds <= 1) break; blocks[i] = { ...b, rounds: b.rounds - 1 }; }
  }
  // long fight rounds fill the day by themselves: the extras go before the rounds do
  if (phase === 'peak') for (const kind of ['conditioning', 'drill', 'shadow'] as const) {
    const i = blocks.findIndex((b) => b.kind === kind);
    if (i >= 0 && sum() > plan.minutes + 3) blocks.splice(i, 1);
  }
  return { ...plan, blocks, estMinutes: Math.round(sum()) };
}

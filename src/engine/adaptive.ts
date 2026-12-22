// Adaptive difficulty, correction drills and the Today's Workout generator.
import { parseCombo, pickCombo, rng, type ComboToken } from './combos';
import { overallCleanPct, type SessionMetrics } from './metrics';
import { PUNCH_NAME } from './punchDetector';
import type { ExerciseId } from './repCounters';
import { SKILL_KEYS, type SkillKey, type SkillModel, type WeakPoint } from './skillModel';
import type { PunchBase } from './types';

export interface Difficulty { level: number } // 1..10

export interface DifficultyParams {
  comboLevel: number;
  callIntervalMs: number; // time between pad calls
  startWindowMs: number; // time to start the combo after the call
  gapMs: number; // max time between combo tokens
  guardReturnMs: number; // clean if hand returns within this
  padRounds: number;
  roundSec: number;
  restSec: number;
  drillReps: number;
  incomingRate: number; // 0..1 chance a call is a defensive one
}

export function params(level: number, intensity = 1): DifficultyParams {
  const L = Math.max(1, Math.min(10, level));
  const i = Math.max(0.5, Math.min(1, intensity));
  return {
    comboLevel: L * (0.6 + 0.4 * i),
    callIntervalMs: Math.round(Math.max(1700, 4300 - L * 250) / i),
    startWindowMs: Math.round(Math.max(900, 2000 - L * 100) / i),
    gapMs: Math.round(Math.max(500, 1100 - L * 55) / i),
    guardReturnMs: Math.round(Math.max(380, 760 - L * 32)),
    padRounds: Math.round((3 + Math.floor(L / 4)) * (i < 1 ? 0.75 : 1)),
    roundSec: L >= 6 ? 180 : 120,
    restSec: Math.round(Math.max(30, 75 - L * 4) / i / 5) * 5, // what a coach would say, not 62
    drillReps: 6 + Math.round(L * 0.8),
    incomingRate: Math.min(0.4, 0.08 + L * 0.03),
  };
}

/** After a session: raise when clean and not gassed, lower when struggling or gassed. */
export function adaptLevel(d: Difficulty, m: SessionMetrics): Difficulty {
  // Only trust sessions with enough judged work; tiny samples shouldn't move difficulty.
  const judged = Object.values(m.punches).reduce((a, s) => a + s.clean + s.flawed, 0);
  const clean = judged >= 20 ? overallCleanPct(m) : null;
  const combo = m.combos.total >= 5 ? m.combos.clean / m.combos.total : null;
  const perf = combo !== null && clean !== null ? 0.5 * combo + 0.5 * clean : combo ?? clean;
  let level = d.level;
  // Gassed while still landing clean is a fitness limit, not a skill one: ease off less.
  if (m.gassed.length) level -= (perf !== null && perf >= 0.8 ? 0.2 : 0.35) * Math.min(2, m.gassed.length);
  // Free punches alone show form, not whether you can throw what's called: that only takes you to the middle.
  else if (combo === null && perf !== null && perf >= 0.7) level = Math.max(level, Math.min(5, level + 0.1));
  else if (perf !== null && perf >= 0.8) level += 0.3;
  else if (perf !== null && perf >= 0.7) level += 0.1;
  else if (perf !== null && perf < 0.55) level -= 0.3;
  return { level: Math.round(Math.max(1, Math.min(10, level)) * 100) / 100 };
}

// ---------- Correction drills ----------

export interface DrillSpec {
  id: string;
  title: string;
  why: string;
  combo: ComboToken[];
  targetClean: number;
  criteria: string;
  guardReturnMs: number;
  /** body area emphasis for the overlay */
  focus?: string;
  weakPointId?: string;
}

const DRILL_COMBO: Partial<Record<PunchBase, string>> = {
  jab: '1', cross: '2', leadHook: '3', rearHook: '4', leadUppercut: '5', rearUppercut: '6',
};

const plural = (name: string) => (name.endsWith('s') ? `${name}es` : `${name}s`);

export function drillFor(w: WeakPoint, level: number): DrillSpec {
  const p = params(level);
  const strictReturn = Math.max(350, p.guardReturnMs - 120);
  const n = p.drillReps + 2;
  if (w.base) {
    const name = PUNCH_NAME[w.base], names = plural(name);
    const combo = parseCombo(DRILL_COMBO[w.base] ?? '1');
    const crit: Record<string, string> = {
      otherHandDropped: `${n} clean ${names} with the other hand glued to the chin the whole time`,
      noReturn: `${n} clean ${names}, back to the chin within ${(strictReturn / 1000).toFixed(1)} s`,
      slowReturn: `${n} clean ${names}, back to the chin within ${(strictReturn / 1000).toFixed(1)} s`,
      noRotation: `${n} clean ${names} with a visible shoulder turn`,
      chinUp: `${n} clean ${names} with the chin tucked`,
    };
    return {
      id: `drill:${w.id}`,
      title: `${name[0].toUpperCase()}${name.slice(1)} ${w.code ? 'fix' : 'sharpening'}`,
      why: w.label,
      combo,
      targetClean: n,
      criteria: crit[w.code ?? ''] ?? `${n} clean ${names}`,
      guardReturnMs: strictReturn,
      weakPointId: w.id,
    };
  }
  if (w.skill === 'headMovement') {
    return { id: 'drill:head', title: 'Slip & roll', why: w.label, combo: parseCombo('slipL-slipR-roll'), targetClean: Math.round(n / 2),
      criteria: `${Math.round(n / 2)} clean slip-slip-roll sequences, hands up`, guardReturnMs: p.guardReturnMs, weakPointId: w.id };
  }
  if (w.skill === 'guard') {
    return { id: 'drill:guard', title: 'Guard discipline 1-2', why: w.label, combo: parseCombo('1-2'), targetClean: n,
      criteria: `${n} clean 1-2s, both hands home within ${(strictReturn / 1000).toFixed(1)} s`, guardReturnMs: strictReturn, weakPointId: w.id };
  }
  if (w.skill === 'body') {
    return { id: 'drill:body', title: 'Change levels', why: w.label, combo: parseCombo('1-2b'), targetClean: n,
      criteria: `${n} clean jab, cross-to-body`, guardReturnMs: p.guardReturnMs, weakPointId: w.id };
  }
  return { id: `drill:${w.id}`, title: 'Stance 1-2', why: w.label, combo: parseCombo('1-2'), targetClean: n,
    criteria: `${n} clean 1-2s staying in your stance`, guardReturnMs: p.guardReturnMs, weakPointId: w.id };
}

// ---------- Workout generator ----------

export type Block =
  | { kind: 'rope'; title: string; intervals: number; workSec: number; restSec: number }
  | { kind: 'drill'; title: string; drill: DrillSpec }
  | { kind: 'pads'; title: string; rounds: number; roundSec: number; restSec: number; weights: Partial<Record<PunchBase, number>> }
  | { kind: 'shadow'; title: string; rounds: number; roundSec: number; restSec: number }
  | { kind: 'conditioning'; title: string; items: { id: ExerciseId; target: number }[] }
  | { kind: 'cooldown'; title: string; stretches: { name: string; seconds: number; cue: string }[] };

export interface WorkoutPlan { minutes: number; level: number; blocks: Block[]; estMinutes: number; focus: string[] }

export const STRETCHES = [
  { name: 'Shoulder cross-body', seconds: 30, cue: 'Pull your arm across your chest. Switch halfway.' },
  { name: 'Chest opener', seconds: 30, cue: 'Arms wide and back, chest up. Breathe into it.' },
  { name: 'Hip flexor lunge', seconds: 40, cue: 'Low lunge, squeeze the back glute. Switch halfway.' },
  { name: 'Hamstring fold', seconds: 30, cue: 'Soft knees, let your head hang.' },
  { name: 'Calf stretch', seconds: 30, cue: 'Hands on the wall, back heel down. Switch halfway.' },
  { name: 'Neck release', seconds: 30, cue: 'Ear to shoulder, slow. Both sides.' },
  { name: 'Box breathing', seconds: 40, cue: 'In for four, hold four, out four, hold four.' },
];

export function blockMinutes(b: Block): number {
  switch (b.kind) {
    case 'rope': return (b.intervals * (b.workSec + b.restSec)) / 60;
    case 'drill': return 2 + b.drill.targetClean * 0.1;
    case 'pads': case 'shadow': return (b.rounds * b.roundSec + (b.rounds - 1) * b.restSec) / 60 + 0.5;
    case 'conditioning': return b.items.reduce((a, i) => a + (i.id === 'plank' ? i.target / 60 + 0.5 : i.target / 15 + 0.5), 0) + 1;
    case 'cooldown': return b.stretches.reduce((a, s) => a + s.seconds, 0) / 60;
  }
}

function shuffled<T>(a: readonly T[], r: () => number): T[] {
  const o = [...a];
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}

export function generateWorkout(opts: {
  minutes: number; level: number; skills: SkillModel; weakPoints: WeakPoint[]; seed?: number;
}): WorkoutPlan {
  const { minutes, level, skills, weakPoints } = opts;
  const r = rng(opts.seed ?? Date.now());
  const p = params(level);
  const long = minutes >= 40, short = minutes < 25;
  const blocks: Block[] = [];

  blocks.push({ kind: 'rope', title: 'Rope warm-up', intervals: long ? 4 : short ? 2 : 3, workSec: 60, restSec: 20 });

  // Correction drills for the top weak points (2 for short sessions, 3 for long).
  // One drill per technique (two jab fixes back to back is dull), and nothing for conditioning: that has its own block.
  const seen = new Set<string>();
  const drillable = weakPoints.filter((w) => {
    const key = w.base ?? w.skill;
    if (key === 'conditioning' || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // The worst one every time, the others take turns.
  const [worst, ...others] = drillable.slice(0, 5);
  const drills = [...(worst ? [worst] : []), ...shuffled(others, r)].slice(0, long ? 3 : 2).map((w) => drillFor(w, level));
  if (drills.length < 2) {
    // Nothing in particular to fix: something different every day, weaker punches more often.
    const basics = ['jab', 'cross', 'leadHook'];
    const weakest = [...SKILL_KEYS].filter((k) => k in DRILL_COMBO && !seen.has(k) && (level >= 4 || basics.includes(k)))
      .map((k) => ({ k, o: skills[k].rating + r() * 30 })).sort((a, b) => a.o - b.o).map((x) => x.k);
    for (const k of weakest.slice(0, 2 - drills.length))
      drills.push(drillFor({ id: `${k}:general`, label: `${PUNCH_NAME[k as PunchBase]} sharpening`, rate: 0, attempts: 0, skill: k, base: k as PunchBase }, level));
  }
  for (const d of drills) blocks.push({ kind: 'drill', title: d.title, drill: d });

  // Pad work weighted toward weak punches (but covers everything via the library).
  const weights: Partial<Record<PunchBase, number>> = {};
  for (const w of weakPoints) if (w.base) weights[w.base] = (weights[w.base] ?? 0) + 1.5 * w.rate + 0.3;
  for (const k of ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'] as PunchBase[])
    weights[k] = (weights[k] ?? 0) + Math.max(0, (65 - skills[k].rating) / 40);
  blocks.push({ kind: 'pads', title: 'Virtual pads', rounds: long ? p.padRounds : Math.max(2, p.padRounds - 1), roundSec: p.roundSec, restSec: p.restSec, weights });
  blocks.push({ kind: 'shadow', title: 'Shadowboxing', rounds: long ? 3 : 2, roundSec: p.roundSec, restSec: p.restSec });

  const cond: ExerciseId[] = ['pushup', 'squat', 'burpee', 'jumpingJack', 'plank'];
  const pick = shuffled(cond, r).slice(0, long ? 4 : 3);
  const scale = 0.7 + 0.06 * level;
  const base: Record<ExerciseId, number> = { pushup: 15, squat: 20, burpee: 10, jumpingJack: 30, plank: 45, jumpRope: 100 };
  blocks.push({ kind: 'conditioning', title: 'Conditioning', items: pick.map((id) => ({ id, target: Math.round(base[id] * scale) })) });

  // On a short day two stretches sit out, different ones each time. Breathing always comes last.
  const breathing = STRETCHES[STRETCHES.length - 1], rest = STRETCHES.slice(0, -1);
  const keep = new Set(long ? rest : shuffled(rest, r).slice(0, 4));
  const stretches = [...rest.filter((x) => keep.has(x)).slice(0, short ? 3 : 7), breathing];
  blocks.push({ kind: 'cooldown', title: 'Cool-down & stretch', stretches });

  // Little time: warm up, the one thing you need most, then the pads. Better than skipping the day.
  if (short) {
    const use = [blocks[0], blocks.find((b) => b.kind === 'drill'), blocks.find((b) => b.kind === 'pads'), blocks[blocks.length - 1]].filter((b): b is Block => !!b);
    const pads = use.find((b) => b.kind === 'pads') as Extract<Block, { kind: 'pads' }>;
    pads.rounds = 2; pads.roundSec = 120;
    const est = use.reduce((a, b) => a + blockMinutes(b), 0) + (use.length - 1) * 0.2;
    return { minutes, level, blocks: use, estMinutes: Math.round(est), focus: weakPoints.slice(0, 1).map((w) => w.label) };
  }

  // Fit it to the time there is, walks between the parts included. Shadowboxing gives way first, then
  // pads and an exercise. At high levels that isn't enough for a short day: then the rounds get shorter.
  const total = () => blocks.reduce((a, b) => a + blockMinutes(b), 0) + (blocks.length - 1) * 0.2;
  const get = <K extends Block['kind']>(k: K) => blocks.find((b) => b.kind === k) as Extract<Block, { kind: K }>;
  const shadow = get('shadow'), pads = get('pads'), fitness = get('conditioning'), over = () => total() > minutes + 2;
  while (over() && shadow.rounds > 1) shadow.rounds--;
  while (over() && pads.rounds > 2) pads.rounds--;
  if (over() && fitness.items.length > 2) fitness.items.pop();
  if (over() && p.roundSec > 120) pads.roundSec = shadow.roundSec = 120;
  while (total() < minutes - 3 && shadow.rounds < 5) shadow.rounds++;
  const est = total();

  return {
    minutes, level, blocks, estMinutes: Math.round(est),
    focus: weakPoints.slice(0, 3).map((w) => w.label),
  };
}

export { pickCombo };
export type { SkillKey };

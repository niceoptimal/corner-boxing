// Curriculum. Written for an experienced amateur: short, technical, honest about what the
// camera can and can't verify.
import { params, type DrillSpec } from '../engine/adaptive';
import { parseCombo } from '../engine/combos';
import type { DemoMove } from '../ui/StickFigure';
import type { TellKind } from '../engine/padBot';
import type { HeadMoveType } from '../engine/types';

export interface QuizQ { q: string; options: string[]; answer: number; why: string }

export type Practice =
  | { type: 'drill'; combo: string; reps: number; criteria: string; strictReturn?: boolean }
  | { type: 'guard'; seconds: number; label: string }
  | { type: 'shadow'; rounds: number; roundSec: number; passClean: number; maxGuardDrops: number }
  | { type: 'pads'; combos: number; passClean: number; list?: string[] }
  | { type: 'read'; reps: number; feintRate: number; tells?: TellKind[]; moves?: HeadMoveType[]; tellAmp: number; label: boolean; slow?: number; pass: number }
  | { type: 'quiz'; questions: QuizQ[]; pass: number }
  | { type: 'none' };

export interface Lesson {
  id: string;
  title: string;
  explain: string[];
  /** extra structured content: "Why it happens", "The fix", ... */
  sections?: { h: string; items: string[] }[];
  demo: DemoMove[];
  practice: Practice;
  pass: string;
  honesty?: string;
}

export interface Track { id: string; title: string; blurb: string; requires?: string; lessons: Lesson[] }

const D = (combo: string, reps: number, criteria: string, strictReturn = false): Practice => ({ type: 'drill', combo, reps, criteria, strictReturn });

import { EXTRA_TRACKS } from './lessonsExtra';

const BASE_TRACKS: Track[] = [
  {
    id: 'fundamentals', title: 'Fundamentals refresh', blurb: 'Stance, guard and each punch — checked strictly.',
    lessons: [
      { id: 'f-stance', title: 'Stance & guard', demo: ['guard'],
        explain: ['Feet a bit wider than shoulders, lead foot forward and slightly turned in, rear heel light.', 'Hands at the cheekbones, elbows in front of the ribs, chin down behind the lead shoulder.', 'Weight centred: you should be able to move in any direction without a step-shift first.'],
        practice: { type: 'guard', seconds: 30, label: 'Hold your stance and guard' }, pass: 'Guard and stance held for 80% of 30 s.',
        honesty: 'The camera checks hand height, chin, foot width and that the lead foot is forward. It cannot see heel lift or weight on the balls of the feet.' },
      { id: 'f-jab', title: 'The jab (1)', demo: ['jab'],
        explain: ['Straight from the guard, turn the fist over at the end, shoulder up to cover the chin.', 'It comes back on the same line, faster than it went out.', 'Rear hand never leaves the chin.'],
        practice: D('1', 10, '10 clean jabs, back to the chin fast, rear hand glued', true), pass: '10 clean jabs.' },
      { id: 'f-cross', title: 'The cross (2)', demo: ['cross'],
        explain: ['Drive off the rear foot, turn the hip and shoulder through, chin stays behind the shoulder.', 'Lead hand stays home at the cheekbone.', 'Return along the same line — don’t drop it on the way back.'],
        practice: D('2', 10, '10 clean crosses with visible shoulder turn'), pass: '10 clean crosses.',
        honesty: 'Hip/shoulder turn is estimated from 3D landmarks and is rough. Power can’t be judged.' },
      { id: 'f-hooks', title: 'Hooks (3 & 4)', demo: ['leadHook', 'rearHook'],
        explain: ['Elbow up near 90°, the turn comes from the feet and hips, not the arm.', 'Keep it tight — the fist ends in front of your own centre line, not past it.', 'The other hand stays on the chin.'],
        practice: D('3-4', 8, '8 clean 3-4s'), pass: '8 clean lead-rear hook pairs.' },
      { id: 'f-uppers', title: 'Uppercuts (5 & 6)', demo: ['leadUppercut', 'rearUppercut'],
        explain: ['Short dip with the legs, not by dropping the hand.', 'Drive up through the target, elbow stays in front of the body.', 'Back to guard immediately — an uppercut that hangs gets countered.'],
        practice: D('5-6', 8, '8 clean 5-6s'), pass: '8 clean uppercut pairs.' },
      { id: 'f-body', title: 'Going to the body', demo: ['jab', 'cross'],
        explain: ['Change levels with the legs, not by bending at the waist.', 'Head stays off the centre line while you’re low.', 'Come back up with your hands home.'],
        practice: D('1b-2b', 8, '8 clean jab–cross to the body'), pass: '8 clean body 1-2s.',
        honesty: 'Body vs head is judged from wrist height at full extension.' },
    ],
  },
  {
    id: 'combos-basic', title: 'Combinations: core', blurb: 'The bread-and-butter strings, clean and in rhythm.',
    lessons: [
      { id: 'c-12', title: '1-2', demo: ['jab', 'cross'], explain: ['The jab sets the range; the cross lands where the jab was.', 'Jab comes home as the cross goes out.'], practice: D('1-2', 10, '10 clean 1-2s'), pass: '10 clean 1-2s.' },
      { id: 'c-123', title: '1-2-3', demo: ['jab', 'cross', 'leadHook'], explain: ['The cross turns you onto the lead side — the hook is already loaded.', 'Don’t wind up the hook; just turn back.'], practice: D('1-2-3', 8, '8 clean 1-2-3s'), pass: '8 clean.' },
      { id: 'c-112', title: '1-1-2', demo: ['jab', 'jab', 'cross'], explain: ['First jab measures, second jab steps in, cross finishes.', 'Rear hand stays glued through both jabs.'], practice: D('1-1-2', 8, '8 clean double-jab crosses'), pass: '8 clean.' },
      { id: 'c-232', title: '2-3-2', demo: ['cross', 'leadHook', 'cross'], explain: ['Rhythm: turn, turn back, turn.', 'Each punch sets the hips for the next one.'], practice: D('2-3-2', 8, '8 clean 2-3-2s'), pass: '8 clean.' },
    ],
  },
  {
    id: 'combos-advanced', title: 'Combinations: advanced', blurb: 'Level changes, uppercuts and defence inside combos.', requires: 'combos-basic',
    lessons: [
      { id: 'a-1232', title: '1-2-3-2', demo: ['jab', 'cross', 'leadHook', 'cross'], explain: ['Four-punch string with no pause — the last cross is the one that lands.'], practice: { type: 'pads', combos: 12, passClean: 0.7, list: ['1-2-3-2'] }, pass: '70% of pad combos clean.' },
      { id: 'a-163', title: '1-6-3 and 5-2-3', demo: ['jab', 'rearUppercut', 'leadHook'], explain: ['Uppercuts in the middle of combos split the guard.', 'Short, tight, back to the chin.'], practice: D('1-6-3', 8, '8 clean 1-6-3s'), pass: '8 clean.' },
      { id: 'a-3b32', title: '3 body - 3 - 2', demo: ['leadHook', 'leadHook', 'cross'], explain: ['Double up the hook: body then head, without resetting.', 'Change levels with the knees.'], practice: D('3b-3-2', 8, '8 clean'), pass: '8 clean.' },
      { id: 'a-def', title: 'Punch – move – punch', demo: ['jab', 'cross', 'slipLeft', 'cross'], explain: ['Finish a combo, move the head, punch again.', 'Never stand still on the centre line after you throw.'], practice: D('1-2-slipL-2', 8, '8 clean 1-2, slip, 2'), pass: '8 clean.' },
    ],
  },
  {
    id: 'defense', title: 'Defence & counters', blurb: 'Slips, rolls, pull-backs, parries and blocks — plus counters off each.',
    lessons: [
      { id: 'd-slip', title: 'Slips', demo: ['slipLeft', 'slipRight'], explain: ['Small rotation and bend at the knees — move the head just off the line.', 'Eyes stay on the target, hands stay home.'], practice: D('slipL-slipR', 8, '8 clean slip-slip pairs'), pass: '8 clean.',
        honesty: 'Head movement is measured from how far your head moves in the picture (about a hand’s width counts). Tiny slips may not register.' },
      { id: 'd-roll', title: 'Rolls (bob & weave)', demo: ['roll'], explain: ['Under the hook in a U-shape — knees, not waist.', 'Come up on the other side with hands up and a punch ready.'], practice: D('roll', 8, '8 clean rolls'), pass: '8 clean.' },
      { id: 'd-pull', title: 'Pull-back & counter', demo: ['pullBack', 'cross'], explain: ['Shift weight to the rear foot, chin stays down.', 'Fire the cross as the weight comes forward.'], practice: D('pull-2', 8, '8 clean pull-back counters'), pass: '8 clean.',
        honesty: 'Pull-backs are judged from depth change, which is the least reliable axis. Treat the verdicts as rough.' },
      { id: 'd-slip-counter', title: 'Slip & counter', demo: ['slipLeft', 'cross', 'slipRight', 'leadHook'], explain: ['Slip left loads the rear hand: answer with 2.', 'Slip right loads the lead side: answer with 3.'], practice: D('slipL-2', 8, '8 clean slip-left cross counters'), pass: '8 clean.' },
      { id: 'd-roll-counter', title: 'Roll & counter', demo: ['roll', 'leadHook', 'cross'], explain: ['Roll under, come up with the hook, finish with 2.'], practice: D('roll-3-2', 8, '8 clean'), pass: '8 clean.' },
      { id: 'd-parry-block', title: 'Parries & blocks', demo: ['guard'], explain: ['Parry the jab with the rear hand: small catch-and-redirect, back to the cheek.', 'Block hooks with the elbow tight to the head, absorb by turning.', 'Shell up, then answer immediately.'],
        practice: { type: 'guard', seconds: 45, label: 'Active guard: small parries, keep both hands home' }, pass: 'Guard held for 80% of 45 s.',
        honesty: 'Without a partner the camera can’t tell a parry from a twitch — this practice only checks that your guard stays home while you work.' },
    ],
  },
  {
    id: 'footwork', title: 'Footwork', blurb: 'Angles, pivots and cutting off space — only what the camera can roughly check.',
    lessons: [
      { id: 'w-base', title: 'Moving in stance', demo: ['guard', 'stepBack'], explain: ['Step-drag: the foot nearest the direction moves first.', 'Never cross the feet, never let them close together.'], practice: { type: 'guard', seconds: 60, label: 'Move around in stance — stay framed' }, pass: 'Stance held for 80% of 60 s.',
        honesty: 'The camera checks foot width and that the lead foot stays forward. It can’t measure step length or balance.' },
      { id: 'w-pivot', title: 'Pivots & angles', demo: ['leadHook', 'pivot'], explain: ['Pivot on the lead foot, swing the rear foot round ~45–90°.', 'Throw the 3, pivot out, reset facing the new line.'], practice: D('3', 8, '8 clean hooks — pivot out after each one'), pass: '8 clean.',
        honesty: 'Exact pivot angles can’t be measured from one front camera. Only the hook itself is judged.' },
      { id: 'w-cutoff', title: 'Cutting off space', demo: ['jab', 'cross'], explain: ['Step to cut the angle, not straight at the opponent.', 'Jab to freeze them, then trap.'], practice: { type: 'shadow', rounds: 1, roundSec: 120, passClean: 0.65, maxGuardDrops: 4 }, pass: '65% clean, ≤ 4 guard drops in one round.',
        honesty: 'Ring position can’t be tracked. This round checks your technique while you move.' },
    ],
  },
  {
    id: 'fight-prep', title: 'Fight preparation', blurb: 'Round management, pace and punching under fatigue.', requires: 'combos-basic',
    lessons: [
      { id: 'p-pace', title: 'Pace & round management', demo: ['jab', 'cross'], explain: ['Win the first 30 s and the last 30 s of every round.', 'Spend the middle working behind the jab, breathing.', 'Your punch rate is tracked — aim for a steady 40–60/min with spikes.'], practice: { type: 'shadow', rounds: 1, roundSec: 180, passClean: 0.65, maxGuardDrops: 5 }, pass: '65% clean over a 3-minute round.' },
      { id: 'p-fatigue', title: 'Combinations under fatigue', demo: ['jab', 'cross', 'leadHook', 'cross'], explain: ['When tired, technique leaks first in the guard. Keep it strict.', 'Short pad round straight after hard work.'], practice: { type: 'pads', combos: 15, passClean: 0.6 }, pass: '60% clean combos (do 20 burpees first, honestly).' },
    ],
  },
  {
    id: 'self-defense', title: 'Boxing for self-defence', blurb: 'De-escalation first. Guard, distance, defend, get out.', requires: 'defense',
    lessons: [
      { id: 's-deesc', title: 'Awareness & de-escalation', demo: ['guard'], explain: ['The best outcome is the fight that never happens: notice early, keep distance, leave.', 'Talk calmly, hands up and open at chest height (“the fence”) — non-threatening, but already a guard.', 'Your goal is always to get out safely, not to win.'],
        practice: { type: 'none' }, pass: 'Read and mark as done.' },
      { id: 's-fence', title: 'The fence & distance', demo: ['guard'], explain: ['Open hands between you and them, elbows soft, chin down.', 'Keep an arm’s length; step back and off-line if they close.'], practice: { type: 'guard', seconds: 30, label: 'Hold the fence: hands up and forward, chin down' }, pass: 'Hands up for 80% of 30 s.' },
      { id: 's-swing', title: 'Wild swing: defend & counter', demo: ['roll', 'jab', 'cross'], explain: ['Untrained attackers loop big right hands. Roll under or cover tight.', 'Answer with a straight 1-2 — straight beats wide — then create distance and leave.'], practice: D('roll-1-2', 8, '8 clean roll, 1-2'), pass: '8 clean.' },
      { id: 's-exit', title: 'Getting out', demo: ['cross', 'stepBack'], explain: ['After the counter: step back and off the line, hands up, scan, go.', 'Don’t chase. Distance is safety.'], practice: { type: 'none' }, pass: 'Read and mark as done.',
        honesty: 'This is boxing-based technique practice, not a complete self-defence system. Weapons, multiple attackers and the ground are out of scope.' },
    ],
  },
];

// Reading punches and the problem fixer come right after the fundamentals.
export const TRACKS: Track[] = [BASE_TRACKS[0], ...EXTRA_TRACKS, ...BASE_TRACKS.slice(1)];

export function findLesson(id: string): { track: Track; lesson: Lesson } | null {
  for (const t of TRACKS) for (const l of t.lessons) if (l.id === id) return { track: t, lesson: l };
  return null;
}

export function lessonDrill(l: Lesson, level: number): DrillSpec | null {
  if (l.practice.type !== 'drill') return null;
  const p = params(level);
  return {
    id: `lesson:${l.id}`, title: l.title, why: l.explain[0], combo: parseCombo(l.practice.combo),
    targetClean: l.practice.reps, criteria: l.practice.criteria,
    guardReturnMs: l.practice.strictReturn ? Math.max(350, p.guardReturnMs - 100) : p.guardReturnMs,
  };
}

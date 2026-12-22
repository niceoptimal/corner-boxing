// Curriculum. Written for an experienced amateur: short, technical, honest about what the
// camera can and can't verify.
import { params, type DrillSpec } from '../engine/adaptive';
import { comboFor } from '../engine/combos';
import type { DemoMove } from '../ui/StickFigure';
import type { TellKind } from '../engine/padBot';
import type { HeadMoveType } from '../engine/types';
import { cite as c, type Cite } from './sources';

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
  /** where the coaching points come from */
  sources?: Cite[];
}

export interface Track { id: string; title: string; blurb: string; requires?: string; lessons: Lesson[] }

const D = (combo: string, reps: number, criteria: string, strictReturn = false): Practice => ({ type: 'drill', combo, reps, criteria, strictReturn });

import { EXTRA_TRACKS } from './lessonsExtra';

const BASE_TRACKS: Track[] = [
  {
    id: 'fundamentals', title: 'Fundamentals refresh', blurb: 'Stance, guard and each punch, done the way federation coaches teach them.',
    lessons: [
      { id: 'f-stance', title: 'Stance & guard', demo: ['guard'],
        explain: [
          'Your stance is the base everything else sits on. If you lose balance even for a moment, you can neither attack nor defend.',
          'Feet a little wider than shoulder width, knees slightly bent. Both feet point about 45°, rear foot offset from the front, rear heel slightly raised. Weight on the balls of the feet, split evenly.',
          'Guard: let the arms hang, then bend at the elbows so the thumbs come up level with the cheekbones. Forearms vertical, elbows in to cover the ribs. Lead hand level with the lead shoulder and slightly forward. Hands closed but not clenched.',
          'Chin down, look at the opponent through your eyebrows.',
        ],
        sections: [
          { h: 'Common errors', items: [
            'Feet too wide: you can’t move quickly. Too narrow: no base to punch from.',
            'Rear heel flat on the floor: slow feet.',
            'Standing square-on: a bigger target.',
            'Clenched fists: tight shoulders. Elbows out: exposed body.',
            'Hands too far in front of the face: room for a hook to come round.',
          ] },
        ],
        practice: { type: 'guard', seconds: 30, label: 'Hold your stance and guard' }, pass: 'Guard and stance held for 80% of 30 s.',
        honesty: 'The camera checks hand height, chin, foot width and that the lead foot is forward. It can’t see heel lift or where your weight is.',
        sources: [c('eb', 'pp. 66–67'), c('bc', 'pp. 64–66')] },
      { id: 'f-jab', title: 'The jab (1)', demo: ['jab'],
        explain: [
          'The most important punch in boxing. It finds the range, sets up the rear hand, and stops an opponent from getting set.',
          'From a solid base, give the hips a quick quarter turn and fire a relaxed arm, speeding up all the way to full extension. Throw it as fast as you can.',
          'Turn the wrist over in the last part of the punch so the palm faces the floor and you land with the knuckles.',
          'Chin tucked behind the lead shoulder, rear hand at the side of the chin. Bring the jab back along the same line, fast.',
        ],
        sections: [
          { h: 'Common errors', items: [
            'Pushing or flicking with the arm and shoulder instead of turning the hips.',
            'Pulling the hand back first (“cocking”), which signals the punch.',
            'Not turning the wrist over before contact.',
            'Rear hand drifting off the chin, or used as a counterweight.',
            'Leaving the jab out there instead of snapping it home.',
          ] },
        ],
        practice: D('1', 10, '10 clean jabs, back to the chin fast, rear hand glued', true), pass: '10 clean jabs.',
        sources: [c('eb', 'pp. 72–73'), c('bc', 'pp. 71–74')] },
      { id: 'f-cross', title: 'The cross (2)', demo: ['cross'],
        explain: [
          'The classic power shot, usually set up by the jab. It has further to travel and the opponent can see it coming, so set it up.',
          'Turn the rear foot a quarter turn on the ball of the foot. The hips rotate fast and the power travels through the body and out through the fist. The front side of the body acts as the hinge.',
          'Extend the arm fully and turn the wrist so the palm faces the floor at impact. The shoulders stay level.',
          'Lead hand stays home. Return the rear hand to the chin with the elbow tucked in.',
        ],
        sections: [
          { h: 'Common errors', items: [
            'Rear heel staying planted, so the turn is lost.',
            'No hip rotation: an arm punch.',
            'Turning too far and punching across the centre line, so you finish off balance.',
            'Leaning in and lifting the rear foot off the floor.',
          ] },
          { h: 'What the research shows', items: [
            'Elite boxers produce more force at higher speed than juniors, and rely less on the shoulder and more on the whole body. Of the three power punches, the cross is the one driven by forward movement; hooks and uppercuts rely on rotation.',
          ] },
        ],
        practice: D('2', 10, '10 clean crosses with visible shoulder turn'), pass: '10 clean crosses.',
        honesty: 'Hip and shoulder turn are estimated from 3D landmarks and are rough. Power can’t be judged.',
        sources: [c('eb', 'p. 75'), c('bc', 'p. 77'), c('dinu')] },
      { id: 'f-hooks', title: 'Hooks (3)', demo: ['leadHook', 'rearHook'],
        explain: [
          'The lead hook comes from outside the opponent’s field of view, which is why it lands. It is also technically hard, so build it slowly.',
          'Drive off the front foot, lifting the heel, and raise the lead arm so the elbow is level with the shoulder.',
          'An explosive turn of the hips does the work. The rear side of the body is a firm hinge, and the turn pulls a relaxed arm through. The punch travels on an arc through the target.',
          'Palm faces the floor when it lands. Chin behind the shoulder. Straight back to guard.',
        ],
        sections: [
          { h: 'Common errors', items: [
            'Drawing the hand back before throwing it (telegraphing). Throw from where the hand is.',
            'Stiff shoulders and still hips fighting the turn.',
            'Arm straightening before the arc is finished.',
            'Over-throwing and losing your base.',
            'Landing with the inside of the glove.',
          ] },
        ],
        practice: D('3-4', 8, '8 clean hook pairs'), pass: '8 clean lead-rear hook pairs.',
        sources: [c('eb', 'pp. 72, 77'), c('dinu')] },
      { id: 'f-uppers', title: 'Uppercuts (4)', demo: ['leadUppercut', 'rearUppercut'],
        explain: [
          'A close-range punch, best against an opponent rushing in with too much weight on the front leg. It also comes from outside their field of view.',
          'Shift weight onto the punching side and turn the palm to face you. With the knee slightly bent, lift the heel and drive up with the legs and hips.',
          'A short punch on a vertical path: the forearm stays upright. The power comes from an upward surge, not from the arm.',
          'Eyes on the target, chin behind the shoulder, back to guard at once.',
        ],
        sections: [
          { h: 'Common errors', items: [
            'Winding up (dropping the hand) before throwing: telegraphing.',
            'No leg and hip drive: an arm punch.',
            'Driving across instead of up.',
            'Throwing the head back for extra momentum, which exposes the chin.',
          ] },
        ],
        practice: D('5-6', 8, '8 clean uppercut pairs'), pass: '8 clean uppercut pairs.',
        sources: [c('eb', 'pp. 72, 78')] },
      { id: 'f-body', title: 'Going to the body', demo: ['jabBody', 'crossBody'],
        explain: [
          'The body jab is effective and often neglected. It brings the opponent’s hands down and opens the head.',
          'Bend the knees until your shoulder is level with the target, back straight. Don’t bend at the waist.',
          'Extend fully. The full extension gives you time to defend against the counter.',
          'Chin behind the lead shoulder, rear hand high. Then straighten the knees and stand back up into your guard.',
        ],
        sections: [
          { h: 'Common errors', items: [
            'Bending at the waist and leaning into the opponent’s range.',
            'Not lowering your level, so you punch downwards and expose your chin.',
            'Over-committing forward, which makes the lean-back defence impossible.',
          ] },
        ],
        practice: D('1b-2b', 8, '8 clean jab–cross to the body'), pass: '8 clean body 1-2s.',
        honesty: 'Body vs head is judged from wrist height at full extension and from how far you dropped your level.',
        sources: [c('eb', 'pp. 74, 76'), c('bc', 'p. 76')] },
    ],
  },
  {
    id: 'combos-basic', title: 'Combinations: core', blurb: 'Short strings that finish on balance. Coaches start with 2–3 punches.',
    lessons: [
      { id: 'c-12', title: '1-2', demo: ['jab', 'cross'],
        explain: ['The jab finds the range and the cross follows it in. One punch sets the body position for the next.', 'Finish on balance, ready to move or punch again.'],
        practice: D('1-2', 10, '10 clean 1-2s'), pass: '10 clean 1-2s.', sources: [c('eb', 'pp. 73, 89')] },
      { id: 'c-123', title: '1-2-3', demo: ['jab', 'cross', 'leadHook'],
        explain: ['The cross turns your hips toward the lead side, so the hook is already loaded.', 'Don’t pull the hook back to load it. Throw it from where the hand is.'],
        practice: D('1-2-3', 8, '8 clean 1-2-3s'), pass: '8 clean.', sources: [c('eb', 'pp. 77, 89')] },
      { id: 'c-112', title: '1-1-2', demo: ['jab', 'jab', 'cross'],
        explain: ['The first jab finds the range, the second closes it, and the cross finishes.', 'The rear hand stays at the chin through both jabs.'],
        practice: D('1-1-2', 8, '8 clean double-jab crosses'), pass: '8 clean.', sources: [c('eb', 'p. 73')] },
      { id: 'c-232', title: '2-3-2', demo: ['cross', 'leadHook', 'cross'],
        explain: ['Turn, turn back, turn. Each punch sets the hips for the next.', 'Throwing it as three separate shots is the classic error. Let the body flow.'],
        practice: D('2-3-2', 8, '8 clean 2-3-2s'), pass: '8 clean.', sources: [c('eb', 'p. 89')] },
    ],
  },
  {
    id: 'combos-advanced', title: 'Combinations: advanced', blurb: 'Level changes, uppercuts and defence inside combinations.', requires: 'combos-basic',
    lessons: [
      { id: 'a-1232', title: '1-2-3-2', demo: ['jab', 'cross', 'leadHook', 'cross'],
        explain: ['Four punches only work if you finish balanced. If you fall off balance mid-string, stay at three.', 'Adjust your feet during the combination as the target moves.'],
        practice: { type: 'pads', combos: 12, passClean: 0.7, list: ['1-2-3-2'] }, pass: '70% of pad combos clean.', sources: [c('eb', 'p. 89')] },
      { id: 'a-163', title: '1-4-3', demo: ['jab', 'rearUppercut', 'leadHook'],
        explain: ['Uppercuts come from below the opponent’s line of sight and split a high guard.', 'Short, vertical, legs and hips. Back to the chin.'],
        practice: D('1-6-3', 8, '8 clean combos'), pass: '8 clean.', sources: [c('eb', 'p. 78')] },
      { id: 'a-3b32', title: '3 body - 3 - 2', demo: ['leadHookBody', 'leadHook', 'cross'],
        explain: ['Switching the attack between body and head keeps you unpredictable.', 'Change level with the knees, not the waist.'],
        practice: D('3b-3-2', 8, '8 clean'), pass: '8 clean.', sources: [c('eb', 'pp. 74, 88')] },
      { id: 'a-def', title: 'Punch – move – punch', demo: ['jab', 'cross', 'slipRight', 'cross'],
        explain: ['Defence and attack should flow together. The best defences move your weight so a counter fires straight out of them.', 'Never stay still on the centre line after you throw.'],
        practice: D('1-2-slipR-2', 8, '8 clean 1-2, slip, 2'), pass: '8 clean.', sources: [c('eb', 'pp. 79, 88'), c('bc', 'p. 70')] },
    ],
  },
  {
    id: 'defense', title: 'Defence & counters', blurb: 'Blocks, parries, slips, ducks and lay-backs, each with its counter.',
    lessons: [
      { id: 'd-slip', title: 'Slips', demo: ['slipLeft', 'slipRight'],
        explain: [
          'With a slight bend of the knee, rotate at the waist to move the head and shoulders just outside the punch.',
          'Keep it small. Big slips break your base and leave you nothing to counter from.',
          'Learn the outside slip first: it takes you outside the punching arm and away from the other hand. The inside slip is more advanced and must come with a counter.',
          'Hands stay home, eyes stay on the opponent.',
        ],
        sections: [{ h: 'Common errors', items: ['Slipping too far.', 'Leaning square instead of in or back.', 'Letting the hands wander.'] }],
        practice: D('slipL-slipR', 8, '8 clean slip-slip pairs'), pass: '8 clean.',
        honesty: 'Head movement is measured from how far your head moves in the picture (about a hand’s width counts). Tiny slips may not register.',
        sources: [c('eb', 'p. 85')] },
      { id: 'd-roll', title: 'Ducks & rolls', demo: ['roll'],
        explain: [
          'Bend the knees so the head goes under the punch. A duck without a knee bend, bending forward at the waist, “is an invitation to be hit”.',
          'Against hooks, roll: go down with the knees, under the arc, and come up on the other side.',
          'Hands in guard and eyes on the opponent the whole time. Come back up into your stance.',
        ],
        sections: [{ h: 'Common errors', items: ['Bending at the waist.', 'Ducking into an uppercut.', 'Ducking too low (below the belt is a foul).', 'Weight falling onto the front leg.', 'Eyes dropping to the floor.'] }],
        practice: D('roll', 8, '8 clean rolls'), pass: '8 clean.',
        sources: [c('eb', 'p. 84')] },
      { id: 'd-pull', title: 'Lay-back & counter', demo: ['pullBack', 'cross'],
        explain: [
          'Straighten the front leg, bend the rear leg and lean back just out of range. Chin stays down.',
          'Your weight is now on the back leg, so the cross is loaded. Fire it as you come forward.',
          'It needs only a small move, but it takes timing, courage and a good sense of distance.',
        ],
        sections: [{ h: 'Common errors', items: ['Moving too slowly.', 'Leaning too far so the chin comes up.', 'Dropping the lead hand.', 'Squaring up.'] }],
        practice: D('pull-2', 8, '8 clean pull-back counters'), pass: '8 clean.',
        honesty: 'Lay-backs are judged from depth change, the least reliable direction for a phone camera. Treat the verdicts as rough.',
        sources: [c('eb', 'pp. 83, 88')] },
      { id: 'd-slip-counter', title: 'Slip & counter', demo: ['slipRight', 'cross', 'slipLeft', 'leadHook'],
        explain: ['The outside slip lets you stay inside the opponent’s range and punish their loss of balance.', 'Your weight shifts as you slip, and the counter comes from that shift: slip right loads the right hand, slip left loads the left hook. In orthodox that makes it slip right then 2, slip left then 3. Southpaws mirror it.'],
        practice: D('slipR-2', 8, '8 clean slips with the rear hand straight after'), pass: '8 clean.', sources: [c('eb', 'pp. 85, 88')] },
      { id: 'd-roll-counter', title: 'Roll & counter', demo: ['roll', 'leadHook', 'cross'],
        explain: ['Defences using the trunk leave both hands free to counter, as long as you stay balanced.', 'Roll under, come up with the hook, finish with 2.'],
        practice: D('roll-3-2', 8, '8 clean'), pass: '8 clean.', sources: [c('eb', 'pp. 84, 88')] },
      { id: 'd-parry-block', title: 'Parries & blocks', demo: ['guard'],
        explain: [
          'Block the jab: put the rear hand in front of the punch, palm turned and arm firm. A small move, not too close to the face.',
          'Outside parry: let the jab come close, then a short inward turn of the rear glove deflects it at the wrist. Your lead hand is free to counter.',
          'Body shots: keep the hands by the face, elbows in, and turn the torso to catch them on the elbows.',
          'Don’t reach for the punch. Reaching lets them feint and hook you.',
        ],
        practice: { type: 'guard', seconds: 45, label: 'Active guard: small parries, keep both hands home' }, pass: 'Guard held for 80% of 45 s.',
        honesty: 'Without a partner the camera can’t tell a parry from a twitch. This practice only checks that your guard stays home while you work.',
        sources: [c('eb', 'pp. 80–82'), c('bc', 'pp. 75–78')] },
    ],
  },
  {
    id: 'footwork', title: 'Footwork', blurb: 'Balance first, then angles. Only what the camera can roughly check.',
    lessons: [
      { id: 'w-base', title: 'Moving in stance', demo: ['guard', 'stepBack'],
        explain: [
          'Short, sliding steps on the balls of the feet. Push off the rear foot to go forward, the front foot to go back. One foot is always on the floor.',
          'Moving sideways, the foot nearest the direction moves first.',
          'Keep the same distance between your feet: never cross them, never let them come together.',
          'Don’t stand still. A static boxer is easy to hit and slow to defend.',
        ],
        sections: [{ h: 'Common errors', items: ['Rear heel “rooted” to the floor.', 'Narrowing the stance when moving back.', 'Feet coming together when moving to the rear-hand side.', 'Leaning in to reach instead of stepping.'] }],
        practice: { type: 'guard', seconds: 60, label: 'Move around in stance — stay framed' }, pass: 'Stance held for 80% of 60 s.',
        honesty: 'The camera checks foot width and that the lead foot stays forward. It can’t measure step length or balance.',
        sources: [c('eb', 'p. 68'), c('bc', 'pp. 67–70')] },
      { id: 'w-pivot', title: 'Side steps & angles', demo: ['leadHook', 'pivot'],
        explain: [
          'Nobody outruns an oncoming train; you step out of its way. Moving out of the line of attack beats backing up in a straight line.',
          'Side step: push off the far foot, step with the near one, and let the other follow to rebuild your base.',
          'Attackers hate a target that shifts sideways, especially when the counter comes from outside their view. Throw the 3, step off the line, and reset facing them.',
        ],
        practice: D('3', 8, '8 clean hooks — step off the line after each one'), pass: '8 clean.',
        honesty: 'Step angles can’t be measured from one front camera. Only the hook itself is judged.',
        sources: [c('eb', 'pp. 79, 87')] },
      { id: 'w-cutoff', title: 'Cutting off space', demo: ['jab', 'cross'],
        explain: ['Use your feet to get into range, not a lean.', 'Change the angle by circling both ways and side-stepping. Predictable straight lines are easy to counter.', 'The jab keeps the opponent from getting set while you close the space.'],
        practice: { type: 'shadow', rounds: 1, roundSec: 120, passClean: 0.65, maxGuardDrops: 4 }, pass: '65% clean, ≤ 4 guard drops in one round.',
        honesty: 'Ring position can’t be tracked. This round checks your technique while you move.',
        sources: [c('eb', 'pp. 68, 73, 88')] },
    ],
  },
  {
    id: 'fight-prep', title: 'Fight preparation', blurb: 'Round structure, pace and punching while tired.', requires: 'combos-basic',
    lessons: [
      { id: 'p-pace', title: 'Pace & round management', demo: ['jab', 'cross'],
        explain: [
          'Amateur boxing is short, very dynamic, high-intensity work with brief pauses. It needs both aerobic fitness and explosive power.',
          'Train to competition timing: senior open-class rounds are 3 minutes with 1 minute rest.',
          'Change tempo within a round: steady, faster, then maximum. Being unpredictable is part of winning.',
        ],
        practice: { type: 'shadow', rounds: 1, roundSec: 180, passClean: 0.65, maxGuardDrops: 5 }, pass: '65% clean over a 3-minute round.',
        sources: [c('chaabene'), c('eb', 'pp. 88, 91')] },
      { id: 'p-fatigue', title: 'Combinations under fatigue', demo: ['jab', 'cross', 'leadHook', 'cross'],
        explain: ['As boxers tire, technique declines, and the guard usually goes first. Keep it strict when it’s hardest.', 'Short pad round straight after hard work.'],
        practice: { type: 'pads', combos: 15, passClean: 0.6 }, pass: '60% clean combos (do 20 burpees first, honestly).',
        sources: [c('eb', 'p. 93')] },
    ],
  },
  {
    id: 'self-defense', title: 'Boxing for self-defence', blurb: 'Avoid, keep distance, defend, get out.', requires: 'defense',
    lessons: [
      { id: 's-deesc', title: 'Awareness & de-escalation', demo: ['guard'],
        explain: ['The best outcome is the fight that never happens: notice early, keep your distance, leave.', 'Talk calmly with open hands up at chest height. It looks non-threatening and is already close to a guard.', 'Your goal is always to get away safely, not to win.'],
        practice: { type: 'none' }, pass: 'Read and mark as done.',
        honesty: 'This is general safety advice, not taken from a boxing source. For real self-defence, train in person with a qualified instructor.' },
      { id: 's-fence', title: 'Hands up & distance', demo: ['guard'],
        explain: ['Open hands between you and them, elbows soft, chin down.', 'Keep out of arm’s reach. If they close the distance, step back and off the line, not straight back.'],
        practice: { type: 'guard', seconds: 30, label: 'Hands up and forward, chin down' }, pass: 'Hands up for 80% of 30 s.',
        sources: [c('eb', 'pp. 67, 79')] },
      { id: 's-swing', title: 'Wide swing: defend & counter', demo: ['roll', 'jab', 'cross'],
        explain: ['A wide swing travels further than a straight punch. Roll under it (knees, not waist) or cover tight.', 'Answer straight, then create distance and leave.'],
        practice: D('roll-1-2', 8, '8 clean roll, 1-2'), pass: '8 clean.', sources: [c('eb', 'pp. 82, 84')] },
      { id: 's-exit', title: 'Getting out', demo: ['cross', 'stepBack'],
        explain: ['After the counter: step back and off the line, hands up, look around, go.', 'Don’t chase. Distance is safety.'],
        practice: { type: 'none' }, pass: 'Read and mark as done.',
        honesty: 'This is boxing-based technique practice, not a complete self-defence system. Weapons, several attackers and fighting on the ground are out of scope.' },
    ],
  },
];

// Reading punches and the problem fixer come right after the fundamentals.
export const TRACKS: Track[] = [BASE_TRACKS[0], ...EXTRA_TRACKS, ...BASE_TRACKS.slice(1)];

export function findLesson(id: string): { track: Track; lesson: Lesson } | null {
  for (const t of TRACKS) for (const l of t.lessons) if (l.id === id) return { track: t, lesson: l };
  return null;
}

export function lessonDrill(l: Lesson, level: number, stance: 'orthodox' | 'southpaw'): DrillSpec | null {
  if (l.practice.type !== 'drill') return null;
  const p = params(level);
  return {
    id: `lesson:${l.id}`, title: l.title, why: l.explain[0], combo: comboFor(l.practice.combo, stance),
    targetClean: l.practice.reps, criteria: l.practice.criteria,
    guardReturnMs: l.practice.strictReturn ? Math.max(350, p.guardReturnMs - 100) : p.guardReturnMs,
  };
}

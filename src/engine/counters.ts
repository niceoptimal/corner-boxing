// How an opponent would punish a mistake. Pure logic: takes what was measured and picks a counter
// that makes sense in boxing, for either stance.
//
// The opponent is orthodox and stands opposite, so his left hand (jab, lead hook) reaches the
// user's RIGHT side and his right hand (cross, rear hook) the user's LEFT side. Everything follows
// from which of the user's hands is away from the chin, so it works for southpaws without extra rules.
//
// Where the boxing comes from (see content/sources.ts):
// - slip outside a straight, and the weight shift loads the hand on that side (England Boxing, pp. 85, 88)
// - parry or block with the near hand, and the other one is free to counter (pp. 80-82)
// - roll under a hook and come up punching (pp. 84, 88); lean or step out of range, then come back in (pp. 83, 88)
//
// He is a person, not a machine: he needs time to see it, his hand needs time to get there, he
// learns your habits, and sometimes he only notices. The user's own timing is never changed to
// make a counter work. If he's too slow for the opening, he's late, and the review says so.
import type { ClipFrame, CounterMove, CounterPhase, CounterPunch, CounterScript } from '../three/counterTypes';
import { rng } from './combos';
import { handName } from './punchDetector';
import type { HandRole, HeadMoveType, PunchBase, Stance } from './types';

export type Fault = 'handLate' | 'otherHandDown' | 'guardDown' | 'chinUp' | 'headDown' | 'hit' | 'feint';
export type Style = 'patient' | 'pressure' | 'counterpuncher';
export type Result = 'clean' | 'partial' | 'late' | 'noticed';

export interface CounterInput {
  fault: Fault;
  stance: Stance;
  /** the user's punch, if there was one */
  base?: PunchBase;
  /** the hand that was away from the chin; missing = both */
  hand?: HandRole;
  /** when the user's punch landed */
  hitAt?: number;
  /** the opening, as measured (same clock as hitAt) */
  openFrom: number; openTo: number;
  /** the punch that came, or that the user dodged into */
  attack?: 'jab' | 'cross' | 'leadHook' | 'rearHook';
  move?: HeadMoveType;
  /** decides everything that varies; the same seed always tells the same story */
  seed: number;
  style: Style;
  /** how often he has already seen this exact mistake today */
  seenBefore: number;
  /** what he answered last time, so he doesn't do the same thing twice running */
  last?: string;
}

export interface CounterStory {
  /** the clip itself is added by whoever has it */
  script: CounterScript;
  /** for the fixed version: there he always tries, and hits your glove */
  fixedScript: CounterScript;
  result: Result;
  /** too short to react to, but he knows the habit and punched along with you */
  read: boolean;
  /** how long the opening was there (ms), as measured */
  openMs: number;
  /** names this answer, for `last` */
  key: string;
  /** what happens, one short line per phase, the way a corner man would say it */
  lines: Record<CounterPhase, string>;
  fixedLines: Record<CounterPhase, string>;
  /** written under the replay: the measured window, and what the result does and doesn't mean */
  note: string;
  /** training his punch from the other side: hooks or straights */
  defend: 'hook' | 'straight';
}

type Plan = { defence: CounterMove; punches: CounterPunch[] };
type Side = 'left' | 'right';

const STRAIGHT: PunchBase[] = ['jab', 'cross'];
const HOOK: PunchBase[] = ['leadHook', 'rearHook'];

/** The punching hand is late: he avoids the punch and comes back on the side it left open. */
function lateHand(open: Side, base: PunchBase): Plan[] {
  const right = open === 'right';
  const first: CounterPunch = right ? 'leadHook' : 'cross';
  if (STRAIGHT.includes(base)) return [
    { defence: 'stepBack', punches: [first] },
    // outside the punching arm: that side's hand is loaded
    { defence: 'slipOutside', punches: [first] },
    { defence: 'slipOutside', punches: [right ? 'leadUppercut' : 'rearUppercut'] },
    { defence: 'stepBack', punches: right ? ['leadHook', 'cross'] : ['rearHook'] },
  ];
  if (HOOK.includes(base)) return [
    { defence: 'roll', punches: [first] },
    // coming up from under the hook
    { defence: 'roll', punches: [right ? 'leadUppercut' : 'rearUppercut'] },
    { defence: 'stepBack', punches: [first] },
    { defence: 'roll', punches: right ? ['leadHook', 'cross'] : ['rearHook'] },
  ];
  return [
    { defence: 'stepBack', punches: [first] },
    right ? { defence: 'pivot', punches: ['leadHook'] } : { defence: 'stepBack', punches: ['rearHook'] },
  ];
}

/** The resting hand dropped: he stops the punch with his near hand and throws the free one. */
function restingHand(open: Side, base: PunchBase): Plan[] {
  const free: CounterPunch = open === 'right' ? 'leadHook' : 'cross';
  if (STRAIGHT.includes(base)) return [
    { defence: 'parry', punches: [free] },
    { defence: 'slipInside', punches: [free] },
    { defence: 'parry', punches: open === 'right' ? ['leadHook', 'cross'] : ['cross', 'leadHook'] },
  ];
  return [{ defence: 'block', punches: [free] }, { defence: 'stepBack', punches: [free] }];
}

/** No punch on its way: he simply goes first. */
function idle(open: Side | null): Plan[] {
  if (open === 'right') return [{ defence: 'none', punches: ['leadHook'] }, { defence: 'none', punches: ['jab', 'leadHook'] }];
  if (open === 'left') return [{ defence: 'none', punches: ['cross'] }, { defence: 'none', punches: ['jab', 'cross'] }, { defence: 'none', punches: ['rearHook'] }];
  return [{ defence: 'none', punches: ['jab', 'cross'] }, { defence: 'none', punches: ['cross'] }];
}

function afterFeint(move?: HeadMoveType): Plan[] {
  switch (move) {
    // your head is now on his right-hand side
    case 'slipLeft': return [{ defence: 'none', punches: ['rearHook'] }, { defence: 'none', punches: ['cross'] }];
    case 'slipRight': return [{ defence: 'none', punches: ['leadHook'] }, { defence: 'none', punches: ['leadHook', 'cross'] }];
    case 'duck': case 'roll': return [{ defence: 'none', punches: ['rearUppercut'] }, { defence: 'none', punches: ['leadUppercut'] }];
    default: return [{ defence: 'none', punches: ['cross'] }, { defence: 'none', punches: ['jab', 'cross'] }];
  }
}

/** The counters that make sense here. Empty = this isn't something he'd punish with a punch. */
export function plansFor(x: Pick<CounterInput, 'fault' | 'stance' | 'base' | 'hand' | 'attack' | 'move'>): Plan[] {
  const open = x.hand ? handName(x.hand, x.stance) : null;
  switch (x.fault) {
    case 'handLate': return open && x.base ? lateHand(open, x.base) : [];
    case 'otherHandDown': return open && x.base ? restingHand(open, x.base) : [];
    case 'guardDown': return idle(open);
    case 'chinUp': {
      // a lifted chin is open to what comes straight down the middle
      const away: CounterMove = !x.base ? 'none' : STRAIGHT.includes(x.base) ? 'slipOutside' : HOOK.includes(x.base) ? 'roll' : 'stepBack';
      return [{ defence: away, punches: ['cross'] }, { defence: away === 'none' ? 'none' : 'stepBack', punches: ['jab', 'cross'] }];
    }
    case 'headDown': return [{ defence: 'none', punches: ['rearUppercut'] }, { defence: 'none', punches: ['leadUppercut'] }];
    case 'hit': return x.attack ? [{ defence: 'none', punches: [x.attack] }] : [];
    case 'feint': return afterFeint(x.move);
  }
}

const keyOf = (p: Plan) => `${p.defence}:${p.punches.join('+')}`;

/** What each kind of boxer likes to do. */
function taste(p: Plan, s: Style): number {
  const combo = p.punches.length > 1;
  if (s === 'patient') return (p.defence === 'stepBack' ? 1.8 : 1) * (combo ? 0.5 : 1.2);
  if (s === 'pressure') return (combo ? 2.4 : 1) * (p.defence === 'stepBack' ? (combo ? 1 : 0.5) : p.defence === 'block' || p.defence === 'parry' || p.defence === 'roll' ? 1.4 : 1);
  return (p.defence === 'slipOutside' || p.defence === 'slipInside' || p.defence === 'roll' ? 1.8 : 1) * (combo ? 0.8 : 1);
}

// Plausible human timing. These shape the opponent; they are not measurements and are never shown as facts.
/** nobody answers something he sees faster than this (ms) */
export const MIN_REACTION = 150;
/** from the start of the punch to landing (ms): typical, fastest */
export const TRAVEL: Record<CounterPunch, [number, number]> = {
  jab: [210, 160], cross: [270, 210], leadHook: [270, 210], rearHook: [320, 250], leadUppercut: [290, 220], rearUppercut: [310, 240],
};
const REACTION: Record<Style, number> = { patient: 290, pressure: 265, counterpuncher: 235 };
/** how often he leaves a first chance alone */
const HOLDS: Record<Style, number> = { patient: 0.3, pressure: 0.12, counterpuncher: 0.15 };

/** One opponent per session, so he feels like one person. */
export function styleFor(sessionSeed: number): Style {
  return (['patient', 'pressure', 'counterpuncher'] as const)[Math.floor(rng((sessionSeed >>> 0) % 2147483647 || 7)() * 3) % 3];
}

/** A seed from anything that stays the same for a moment (its time, its place in the list). */
export function seedOf(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) for (const k of [v >>> 0, Math.floor(v / 4294967296) >>> 0]) { h ^= k; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  return (h >>> 0) % 2147483646 + 1;
}

const HIS: Record<CounterPunch, string> = { jab: 'jab', cross: 'right hand', leadHook: 'left hook', rearHook: 'right hook', leadUppercut: 'left uppercut', rearUppercut: 'right uppercut' };
const MINE: Record<PunchBase, string> = { jab: 'jab', cross: 'cross', leadHook: 'lead hook', rearHook: 'rear hook', leadUppercut: 'lead uppercut', rearUppercut: 'rear uppercut' };
const DOES: Record<CounterMove, string[]> = {
  stepBack: ['He steps back.', 'He’s out of range.', 'Half a step back, you miss.'], slipOutside: ['He slips outside.', 'He lets it go past his head.'], slipInside: ['He slips inside.', 'He moves his head in.'],
  roll: ['He rolls under it.', 'He goes under.'], duck: ['He ducks.'], parry: ['He parries it.', 'He slaps it away.'], catch: ['He catches it.'], block: ['He blocks it.', 'He takes it on the glove.'],
  pivot: ['He turns off to the side.'], none: ['He’s watching your hands.', 'He waits.', 'He’s looking for something.'],
};
const MOVED: Record<HeadMoveType, string> = { slipLeft: 'You slip left.', slipRight: 'You slip right.', duck: 'You duck.', roll: 'You roll.', pullBack: 'You lean back.' };
const NTH = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function spotOf(p: CounterPunch, x: CounterInput): CounterScript['openSpot'] {
  if (p === 'leadHook') return x.fault === 'hit' || x.fault === 'feint' ? 'templeRight' : 'chinRight';
  if (p === 'rearHook') return 'templeLeft';
  // down the middle, unless it goes over a hand that's down on that side
  if (p === 'cross' && x.hand && handName(x.hand, x.stance) === 'left' && x.fault !== 'chinUp') return 'chinLeft';
  return 'chinFront';
}

/** The whole story for one mistake, or null if there's no honest one. */
export function counterStory(x: CounterInput): CounterStory | null {
  const plans = plansFor(x);
  const openMs = Math.round(x.openTo - x.openFrom);
  if (!plans.length || openMs <= 0) return null;
  const rand = rng(x.seed);
  for (let i = 0; i < 4; i++) rand();
  const bell = () => (rand() + rand() + rand()) / 1.5 - 1; // -1..1, mostly near 0
  const one = (a: string[]) => a[Math.min(a.length - 1, Math.floor(rand() * a.length))];

  // --- what he does ---
  const pool = plans.length > 1 ? plans.filter((p) => keyOf(p) !== x.last) : plans;
  const w = pool.map((p) => taste(p, x.style));
  let r = rand() * w.reduce((a, b) => a + b, 0), plan = pool[pool.length - 1];
  for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) { plan = pool[i]; break; } }
  const main = plan.punches[0] === 'jab' && plan.punches.length > 1 ? plan.punches[1] : plan.punches[0];

  // --- is he in time? He sees it, decides, and his hand has to get there ---
  const knows = Math.min(4, Math.max(0, x.seenBefore));
  // Having seen it before, he waits for it: he decides sooner, but still not before it's there.
  let reactionMs = Math.round(Math.max(MIN_REACTION, REACTION[x.style] * (1 - 0.07 * knows) + bell() * 90));
  const travel = (p: CounterPunch) => { const [typical, fastest] = TRAVEL[p]; return Math.max(fastest, typical * (1 + bell() * 0.22)); };
  const landMs = reactionMs + travel(plan.punches[0]);
  const spare = openMs - landMs;
  let result: Result = spare >= 40 ? 'clean' : spare >= -60 ? 'partial' : spare >= -220 ? 'late' : 'noticed';
  if (x.fault === 'hit') { result = 'clean'; reactionMs = 0; } // this one wasn't a counter: it landed
  else if (result !== 'noticed' && rand() < HOLDS[x.style] * (1 - knows / 4)) result = 'noticed';
  // A habit that comes with every punch can be timed: after a few of them he goes on your punch, not on the gap.
  const read = (x.fault === 'otherHandDown' || x.fault === 'handLate') && x.seenBefore >= 3 && (result === 'late' || (result === 'noticed' && spare < -220)) && rand() < 0.3 + 0.1 * knows;
  if (read) result = openMs >= 120 ? 'clean' : 'partial';

  // --- how it's told ---
  const open = x.hand ? handName(x.hand, x.stance) : null;
  const hands = open ? `${open} hand` : 'hands', are = open ? 'is' : 'are';
  const said = cap(plan.punches.map((p) => HIS[p]).join(', '));
  const start = x.base ? one([`You throw the ${MINE[x.base]}.`, `There’s your ${MINE[x.base]}.`, `${cap(MINE[x.base])}.`])
    : x.fault === 'feint' ? one(['He fakes.', 'He only shows it.']) : x.fault === 'hit' ? 'He gets ready.' : one(['Nothing going on.', 'A quiet moment.', 'You’re taking a breath.']);
  const defence = x.fault === 'feint' ? (x.move ? MOVED[x.move] : 'You move.') : x.fault === 'hit' ? one(['Look at his body.', 'His body moves first.']) : one(DOES[plan.defence]);
  const n = x.seenBefore + 1;
  const again = x.seenBefore >= 2 && n < NTH.length && x.fault !== 'hit' && x.fault !== 'feint' && result !== 'noticed';
  const fell = { handLate: `your ${hands} came back late`, otherHandDown: `your ${hands} dropped`, guardDown: `your ${hands} dropped`, chinUp: 'your chin came up', headDown: 'you looked down', hit: '', feint: '' }[x.fault];
  const opening = again ? `${NTH[n]} time ${fell}. ${one(['He was waiting for it.', 'He knows it by now.'])}` : {
    handLate: one([`Your ${hands} ${are} still out there.`, `Your ${hands} ${are} taking the long way home.`, `Where’s your ${hands}?`]),
    otherHandDown: one([`Your ${hands} drops.`, `Look at your ${hands}.`, `Your ${hands} went for a walk.`]),
    guardDown: open ? one([`Your ${hands} sinks.`, `Your ${hands} gets heavy.`]) : one(['Your hands sink.', 'Both hands down.']),
    chinUp: one(['Your chin is up.', 'There’s your chin.']), headDown: one(['You look down.', 'Eyes on the floor.']),
    hit: one(['Your head is still there.', 'You haven’t moved.']), feint: one(['And now he knows where you are.', 'That’s what he wanted.']),
  }[x.fault];
  const counter = result === 'noticed' ? one(['He saw it.', 'He lets it go. This time.', 'He nods. He’s seen it.']) : `${said}.`;
  const freeze = x.fault === 'hit' ? 'That’s the one that got you.' : {
    clean: one(['Right through the gap.', 'That’s the gap.', 'You never saw it.']),
    partial: one(['Half of it got through.', 'You were lucky. Only a graze.']),
    late: one(['A touch late. You got away with it.', 'Just missed.']),
    noticed: one(['He’ll try it next time.', 'He’ll remember that.']),
  }[result];
  const fixed = {
    handLate: one([`Your ${hands} ${are} already home.`, `Touch and back.`]), otherHandDown: one([`Your ${hands} stays on your chin.`, 'Glove stays on the cheek.']),
    guardDown: `Your ${hands} stay${open ? 's' : ''} up.`, chinUp: 'Your chin stays down.', headDown: 'Your eyes stay on him.', hit: 'Your glove is there first.', feint: 'You don’t bite.',
  }[x.fault];

  const side = { handLate: `Your ${open} side was open for`, otherHandDown: `Your ${open} side was open for`, guardDown: open ? `Your ${open} side was open for` : 'Your chin was open for',
    chinUp: 'Your chin was up for', headDown: 'Your head was down for', feint: 'Your head was out of position for', hit: '' }[x.fault];
  const note = x.fault === 'hit' ? `You had ${secs(openMs)} from the first sign to the punch.`
    : read ? `${side} ${secs(openMs)}. That’s too short to react to. But he had seen it ${x.seenBefore} times by then, so he punched along with you and didn’t wait for the gap.`
    : `${side} ${secs(openMs)}. ${{
      clean: 'That was enough for him.',
      partial: 'That was just enough to touch you. A little longer and it lands clean.',
      late: 'That was a bit short for him this time. The opening was still there, and a faster man gets in.',
      noticed: openMs < 350 ? 'That’s a small opening, hard to punish. Still worth closing.' : 'He let it go this time, but the opening was there. He won’t always.',
    }[result]}`;

  const guilty: CounterScript['guiltyPart'] = x.fault === 'chinUp' || x.fault === 'headDown' || x.fault === 'hit' || x.fault === 'feint' ? 'head' : open === 'left' ? 'leftArm' : open === 'right' ? 'rightArm' : 'torso';
  const script: CounterScript = {
    userStance: x.stance, clip: [] as ClipFrame[],
    openFromMs: 0, openToMs: openMs,
    defence: plan.defence, defenceAtMs: Math.round((x.hitAt ?? x.openFrom) - x.openFrom),
    counter: result === 'noticed' ? [] : plan.punches.map((punch) => ({ punch, target: 'head' as const })),
    openSpot: spotOf(main, x), guiltyPart: guilty,
    seed: x.seed, style: x.style, seenBefore: x.seenBefore,
  };
  if (x.fault !== 'hit' && !read) script.reactionMs = reactionMs;
  if (result !== 'noticed') script.result = result;
  return {
    // a feint you don't fall for gives him nothing to punch at
    script, fixedScript: { ...script, counter: x.fault === 'feint' ? [] : plan.punches.map((punch) => ({ punch, target: 'head' as const })), result: undefined }, result, read, openMs, key: keyOf(plan),
    lines: { punch: start, defence, opening, counter, freeze },
    fixedLines: {
      punch: start, defence: x.fault === 'feint' ? 'You stay where you are.' : defence, opening: fixed,
      counter: x.fault === 'feint' ? 'He has to start again.' : `${said}.`,
      freeze: x.fault === 'feint' ? 'And you’re still in position.' : one(['All he hits is your glove.', 'Only leather for him.']),
    },
    note, defend: main === 'leadHook' || main === 'rearHook' ? 'hook' : 'straight',
  };
}

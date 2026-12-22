// Turns a recorded mistake into an explanation: what happened (only what was measured), why it
// matters in a fight, how to fix it, one drill, and where to practise. Pure, so it can be tested.
import type { Route } from '../../app/store';
import { EXERCISES } from '../../engine/repCounters';
import { handName, PUNCH_NAME, PUNCH_NUMBER } from '../../engine/punchDetector';
import { ANSWERS, TELL_TEXT, type AttackKind } from '../../engine/padBot';
import type { HandRole, HeadMoveType, PunchBase } from '../../engine/types';
import type { DemoMove } from '../../ui/StickFigure';
import { groupKey, isSure, type MistakeKind, type Moment } from './moments';

export interface Analysis {
  title: string;
  what: string;
  why: string;
  fix: string;
  drill: { name: string; how: string };
  /** the one number that matters here, if there is one */
  measure: { label: string; value: string; target: string } | null;
  /** what to watch at the red moment */
  look: string;
  /** correct technique for the 3D demo; null where there is no demo for this */
  demo: DemoMove | null;
  /** landmarks to mark red */
  parts: number[];
  practise: { label: string; to: Route };
  /** shown when the camera can't be certain */
  doubt: string | null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sec = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const otherHand = (h: HandRole): HandRole => (h === 'lead' ? 'rear' : 'lead');
const side = (m: Moment, h: HandRole) => handName(h, m.stance);
const plural = (s: string) => (s === 'cross' ? 'crosses' : `${s}s`);

const ARM = { left: [11, 13, 15], right: [12, 14, 16] };
const LEGS = [25, 26, 27, 28];
const LESSON: Record<PunchBase, [string, string]> = {
  jab: ['f-jab', 'The jab'], cross: ['f-cross', 'The cross'], leadHook: ['f-hooks', 'Hooks'], rearHook: ['f-hooks', 'Hooks'],
  leadUppercut: ['f-uppers', 'Uppercuts'], rearUppercut: ['f-uppers', 'Uppercuts'],
};
const lesson = ([id, name]: [string, string]) => ({ label: `Lesson: ${name}`, to: { name: 'lesson', id } as Route });
const NUMBERS = { label: 'See the punch numbers', to: { name: 'numbers' } as Route };
const MOVE: Record<HeadMoveType, string> = { slipLeft: 'slipped left', slipRight: 'slipped right', duck: 'ducked', roll: 'rolled', pullBack: 'leaned back' };
const isHook = (a?: AttackKind) => a === 'leadHook' || a === 'rearHook';

/** Names for the list, short enough for a phone. */
export function titleOf(m: Moment): string {
  const h = m.hand ? cap(side(m, m.hand)) : '';
  switch (m.kind) {
    case 'otherHandDropped': return `${h} hand drops while you punch`;
    case 'slowReturn': return `${h} hand comes back too slowly`;
    case 'noReturn': return `${h} hand doesn’t come back`;
    case 'noRotation': return 'Punching with the arm only';
    case 'chinUp': return 'Chin comes up';
    case 'wrongPunch': return 'Looked like a different punch';
    case 'wrongLevel': return 'Body shot thrown too high';
    case 'wrongHand': return 'Wrong hand';
    case 'missed': return 'Called punches not seen';
    case 'tagged': return 'Hit because your head stayed still';
    case 'wrongDodge': return 'Dodged the wrong way';
    case 'feint': return 'Fell for the feint';
    case 'guardDrop': return m.hand ? `${h} hand drops between punches` : 'Both hands drop between punches';
    case 'stanceNarrow': return 'Feet too close together';
    case 'stanceWide': return 'Feet too far apart';
    case 'leadFoot': return 'Wrong foot in front';
    case 'headDown': return 'Head dropped forward';
    case 'shallow': return `${m.exercise ? EXERCISES[m.exercise].name : 'Reps'} not deep enough`;
    case 'hipsSag': return 'Hips sagging';
    case 'hipsHigh': return 'Hips too high';
    case 'leanForward': return 'Chest falls forward in the squat';
    case 'kneesIn': return 'Knees caving in';
    case 'armsNotOverhead': return 'Arms not all the way up';
    case 'feetNotWide': return 'Feet not wide enough';
    case 'noJump': return 'No jump at the top';
  }
}

/** How much a mistake matters in a fight, 1..10. What gets you hit comes first. */
const WEIGHT: Record<MistakeKind, number> = {
  otherHandDropped: 10, guardDrop: 9, noReturn: 9, chinUp: 8, tagged: 8, slowReturn: 7, wrongDodge: 7, headDown: 6,
  leadFoot: 6, stanceNarrow: 5, stanceWide: 4, noRotation: 5, wrongHand: 4, wrongPunch: 3, wrongLevel: 4, feint: 4, missed: 2,
  hipsSag: 6, kneesIn: 7, leanForward: 6, shallow: 4, hipsHigh: 4, armsNotOverhead: 2, feetNotWide: 2, noJump: 2,
};

/** The order of everything: how much it matters, how often it happened, how sure the camera was. */
export const mistakeScore = (kind: MistakeKind, count: number, certainShare: number) =>
  // twice as often counts for less than twice as bad: one habit seen 20 times isn't five other problems
  WEIGHT[kind] * Math.sqrt(count) * (0.35 + 0.65 * certainShare);

export interface Group {
  key: string;
  title: string;
  /** how often it happened in all */
  count: number;
  moments: Moment[];
  /** [label, how often], in order */
  rounds: [string, number][];
  /** nothing in here is certain */
  unsure: boolean;
  score: number;
}

/** The review list: the same mistake together, the one worth fixing first on top. */
export function groupMoments(all: Moment[]): Group[] {
  const by = new Map<string, Moment[]>();
  for (const m of all) { const k = groupKey(m), g = by.get(k); if (g) g.push(m); else by.set(k, [m]); }
  const out: Group[] = [];
  for (const [key, every] of by) {
    const moments = every.filter((m) => !m.dismissed).sort((a, b) => a.at - b.at);
    if (!moments.length) continue;
    const count = Math.max(moments.length, (every[0].total ?? every.length) - (every.length - moments.length));
    const rounds = Object.entries(every[0].rounds ?? {});
    const blocks = new Set(rounds.map(([k]) => k.split('|')[0]));
    const certain = moments.filter(isSure).length / moments.length;
    out.push({
      key, title: titleOf(moments[0]), count, moments,
      rounds: rounds.map(([k, n]) => { const [b, r] = k.split('|'); return [blocks.size > 1 ? `${b}, round ${r}` : `Round ${r}`, n] as [string, number]; }),
      unsure: certain === 0,
      score: mistakeScore(moments[0].kind, count, certain),
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** "Mostly in round 3", "In 2 rounds": the pattern, if there is one. */
export function spreadText(g: Group): string | null {
  const r = g.rounds;
  if (r.length < 2 || g.count < 3) return null;
  const total = r.reduce((n, [, c]) => n + c, 0);
  const [topName, top] = r.reduce((a, b) => (b[1] > a[1] ? b : a));
  if (top / total >= 0.6) return `Mostly in ${topName.replace(/^Round/, 'round')}`;
  const first = r[0], last = r[r.length - 1];
  if (last[1] >= first[1] * 2 && last[1] >= 3) return 'More often towards the end';
  return `In ${r.length} rounds`;
}

const DOUBT_MISS = 'This isn’t proof of a mistake. The app only knows that it saw no matching punch in time: it may have come late, stayed home, or been missed by the camera.';
const DOUBT_NAME = 'It was the right hand, so this may just be the app misreading your punch. Watch it. If you threw what was called, tell it below and it learns from that.';
const DOUBT = 'The camera didn’t see this one well, so it may be wrong. Watch it and judge for yourself.';

const ALSO: Partial<Record<MistakeKind, string>> = {
  otherHandDropped: 'the other hand left your chin', slowReturn: 'the hand came back slowly', noReturn: 'the hand didn’t come back',
  noRotation: 'the shoulders didn’t turn', chinUp: 'your chin came up', wrongLevel: 'it was too high for a body shot', wrongPunch: 'it wasn’t the punch that was called',
};
const BODY: Record<PunchBase, DemoMove> = { jab: 'jabBody', cross: 'crossBody', leadHook: 'leadHookBody', rearHook: 'rearHookBody', leadUppercut: 'leadHookBody', rearUppercut: 'rearHookBody' };
const NUM: Record<string, PunchBase> = { 1: 'jab', 2: 'cross', 3: 'leadHook', 4: 'rearHook', 5: 'leadUppercut', 6: 'rearUppercut' };
/** "3B" → lead hook */
export const baseOf = (called?: string): PunchBase | null => (called ? NUM[called.charAt(0)] ?? null : null);
/** "a 3 (lead hook)". Stored as written in combos.ts: 3 and 4 are hooks, 5 and 6 uppercuts. */
function calledText(m: Moment): string { const b = baseOf(m.called); return b ? `a ${PUNCH_NUMBER[b]} (${PUNCH_NAME[b]})` : 'a punch'; }
const attackName = (m: Moment) => (m.attack ? PUNCH_NAME[m.attack] : 'punch');

type Text = Pick<Analysis, 'what' | 'why' | 'fix' | 'drill' | 'look'> & Partial<Analysis>;

/** The full explanation for one moment. Every number in it was measured. */
export function analyse(m: Moment): Analysis {
  const M = m.m;
  const h = m.hand ? side(m, m.hand) : 'right';
  const p = m.base ? PUNCH_NAME[m.base] : 'punch';
  const called = baseOf(m.called);
  const out = (x: Text): Analysis => ({
    title: titleOf(m), measure: null, demo: m.base ?? 'guard', parts: m.hand ? ARM[h] : [],
    practise: lesson(m.base ? LESSON[m.base] : ['pb-hands', 'Dropping your hands']),
    doubt: m.kind === 'missed' ? DOUBT_MISS : m.kind === 'wrongPunch' ? DOUBT_NAME : isSure(m) ? null : DOUBT,
    ...x,
  });
  const also = m.also?.length ? ` On the same punch, ${m.also.map((k) => ALSO[k]).filter(Boolean).join(' and ')}.` : '';
  const away = M.handCm !== undefined ? `${M.handCm} cm away${M.handMax ? ` (up to ${M.handMax} cm still counts as your guard)` : ''}` : null;
  const far = M.handCm !== undefined ? { label: `${cap(h)} hand to chin`, value: `${M.handCm} cm`, target: M.handMax ? `within ${M.handMax} cm` : 'at your chin' } : null;

  switch (m.kind) {
    case 'otherHandDropped': {
      const punching = m.hand ? side(m, otherHand(m.hand)) : 'other';
      return out({
        measure: far, practise: lesson(['pb-hands', 'Dropping your hands']),
        what: `You threw a ${p} with your ${punching} hand, and your ${h} hand left your chin.${away ? ` It was ${away}.` : ''}${also}`,
        look: `Your ${h} hand at the moment the ${p} lands.`,
        why: 'While one hand is out, the other is all that covers your chin. A good opponent throws at exactly that moment, and you’re busy punching, so you see it late.',
        fix: `Touch your ${h} glove to your cheek before you punch, and keep it there until the ${punching} hand is home again.`,
        drill: { name: 'Glued glove', how: `Hold a folded towel or a tennis ball between your ${h} glove and your cheek. Throw 10 slow ${plural(p)}. If it falls, start again from zero.` },
      });
    }
    case 'slowReturn': return out({
      measure: M.returnMs !== undefined ? { label: 'Back at your chin after', value: sec(M.returnMs), target: M.returnMax ? `under ${sec(M.returnMax)}` : 'faster' } : null,
      what: `Your ${h} hand took ${M.returnMs !== undefined ? sec(M.returnMs) : 'too long'} to get back to your chin after the ${p}.${M.returnMax ? ` Aim for under ${sec(M.returnMax)}.` : ''}${also}`,
      look: `How long the ${h} hand stays away after the punch lands.`,
      why: 'The counter comes while your hand is on its way home. The slower it returns, the longer that side of your face is open.',
      fix: 'Think “touch and pull”. Pull the hand back along the same line, as fast as you sent it out. Don’t push through, and don’t let it drop on the way.',
      drill: { name: 'Hot stove', how: `10 single ${plural(p)} at half power. All that counts is the way back: as if you’d touched a hot stove. Then 10 at full speed.` },
    });
    case 'noReturn': return out({
      measure: far,
      what: `After the ${p} your ${h} hand didn’t get back to your chin.${M.returnMax ? ` At your level it should be home in ${sec(M.returnMax)}.` : ''}${away ? ` It was still ${away}.` : ''}${also}`,
      look: `Where your ${h} hand ends up after the punch.`,
      why: 'A hand that stays low or out in front leaves that side open, and your next punch has to start from the wrong place.',
      fix: `A punch is finished when the glove is back on your cheek, not when it lands. Say “home” in your head after every ${p}.`,
      drill: { name: 'Punch, touch, freeze', how: `Throw one ${p}, bring the glove back until it touches your cheek, hold for one second. 10 times each hand. Then drop the pause.` },
    });
    case 'noRotation': return out({
      parts: [11, 12, 23, 24],
      measure: M.turnDeg !== undefined ? { label: 'Shoulder turn', value: `${M.turnDeg}°`, target: `over ${M.turnMin ?? 12}°` } : null,
      what: `${M.turnDeg !== undefined ? `Your shoulders turned only ${M.turnDeg}° during the ${p}.` : `Your shoulders hardly turned during the ${p}.`} Under ${M.turnMin ?? 12}° the app counts it as an arm punch.${also}`,
      look: 'Your chest and hips. They should turn with the punch.',
      why: 'The power comes from the floor, through the hips and shoulders. An arm punch is weak and short, and your chin stays uncovered because the shoulder doesn’t come up in front of it.',
      fix: m.base === 'leadHook' ? 'Turn the front foot, knee and hip together, and let them carry the arm across. The elbow stays at shoulder height.' : 'Push off the ball of the back foot and turn that heel out. Let the hip pull the shoulder through until it touches your chin.',
      drill: { name: 'Hands on chest', how: `Cross your arms on your chest and turn as if you were throwing the ${p}, 10 times. Then throw it with the same turn.` },
    });
    case 'chinUp': return out({
      parts: [0, 7, 8], practise: lesson(['pb-chin', 'Chin up / eyes on the floor']),
      what: `Your chin came up ${m.base ? `during the ${p}` : 'while you stood in your guard'}, higher than when you calibrated.${also}`,
      look: 'Your head: the chin lifts away from the chest.',
      why: 'A raised chin is the easiest target there is, and a punch there turns the head the most.',
      fix: 'Look at your opponent through your eyebrows. Bring the shoulder of the punching arm up to your chin, so there’s no gap.',
      drill: { name: 'Tennis ball', how: 'Hold a tennis ball or a rolled-up sock under your chin and shadowbox for one minute. If it drops, your chin came up.' },
    });
    case 'wrongPunch': return out({
      demo: called ?? m.base ?? 'guard', practise: NUMBERS,
      what: `The call was ${calledText(m)}. The camera read ${m.base ? `a ${p}` : 'something else'}.${also}`,
      look: 'The path of the fist: straight, around, or from below?',
      why: 'Pad work is about throwing the right punch without thinking. If you have to translate the number first, the opening is gone.',
      fix: 'Slow down and say the number out loud as you throw. If the punch was right but the camera read another one, make the shape clearer: straight punches all the way out, hooks with the elbow up, uppercuts from below.',
      drill: { name: 'Say it, throw it', how: 'Call the numbers 1 to 4 out loud in any order and throw each one slowly. Two minutes without a mistake, then faster.' },
    });
    case 'wrongLevel': return out({
      demo: called ? BODY[called] : 'crossBody', practise: lesson(['f-body', 'Going to the body']), parts: [...(m.hand ? ARM[h] : []), ...LEGS],
      what: `The call was ${calledText(m)} to the body, but your fist stayed too high.${also}`,
      look: 'Your knees. They should bend before the punch goes.',
      why: 'Reaching down with the arm leaves your head up there unprotected. Going down with the legs takes your head off the line and puts your weight behind the shot.',
      fix: 'Bend both knees first, back straight, until your shoulder is level with the target. Then punch straight ahead. The other hand stays high.',
      drill: { name: 'Belt line', how: 'Put a strip of tape on the wall at belly height. Drop, touch it with a slow punch at shoulder level, come back up. 10 each hand.' },
    });
    case 'wrongHand': return out({
      demo: called ?? 'guard', practise: NUMBERS,
      what: `The call was ${calledText(m)}, and you answered with your ${h} hand.`,
      look: 'Which hand goes.',
      why: 'The order of the hands isn’t random: each punch loads the next one. With the wrong hand you’re off balance for everything that follows.',
      fix: 'The jab is always your front hand, the cross your back hand. A hook or uppercut usually comes from the hand that didn’t just punch: 1-2-3 ends with the front hand.',
      drill: { name: 'Hands take turns', how: 'Say 1-2-3 and 1-4-3 to yourself and only lift the hand that goes, without punching. One minute.' },
    });
    case 'missed': return out({
      demo: called ?? 'jab', parts: [], practise: lesson(['c-12', '1-2']),
      what: `The call was ${calledText(m)}, and the app saw no matching punch in time.`,
      look: 'Did you throw it? If so, could the camera see the fist?',
      why: 'If you were late: an opening only lasts a moment, so the combination has to come without thinking.',
      fix: 'Start on the call. If you did throw it, stand so the phone sees both hands, and punch all the way out.',
      drill: { name: 'Echo', how: 'Say a combination out loud and throw it straight after the last number. Short ones first: 1-2, 1-1-2, 1-2-3.' },
    });
    case 'tagged': return out({
      ...defence(m),
      measure: M.offLine !== undefined ? { label: 'Head off the line', value: `${M.offLine}%`, target: '100%' } : null,
      what: `A ${attackName(m)} came and your head was still in its way.${M.offLine !== undefined ? ` It had moved ${M.offLine}% as far as it needed to.` : ''}${m.tell ? ` The sign to look for: ${TELL_TEXT[m.tell].name.toLowerCase()}.` : ''}`,
      look: m.tell ? 'The time between the sign and the punch. That’s when you should already be moving.' : 'Your head as the punch arrives.',
      why: 'You can’t block everything. With your head off the line he misses, and you’re in position to hit back.',
    });
    case 'wrongDodge': return out({
      ...defence(m),
      what: `A ${attackName(m)} came and you ${m.move ? MOVE[m.move] : 'moved'}. ${isHook(m.attack) ? 'That doesn’t get you away from a hook.' : 'That didn’t take you off its line.'}`,
      look: 'Which way your head goes compared with the punch.',
      why: isHook(m.attack) ? 'A hook travels sideways. Slip sideways and you can move right into it, which makes it land harder.' : 'Moving into a straight punch adds your speed to his.',
    });
    case 'feint': return out({
      parts: [0], demo: 'guard', practise: lesson(['r-feints', 'Feints vs real punches']),
      what: `He only pretended${m.tell ? ` (${TELL_TEXT[m.tell].name.toLowerCase()})` : ''}, and you ${m.move ? MOVE[m.move] : 'moved'} anyway.`,
      look: 'You move although no punch is on its way.',
      why: 'Someone who can make you move with a feint knows where your head will be, and the real punch goes there.',
      fix: 'Watch his chest. The shoulder can lie, the hips can’t. Keep your movements small, so a feint costs you little.',
      drill: { name: 'Read only', how: 'Do the “Feints vs real punches” lesson. Stay still until the hips turn.' },
    });
    case 'guardDrop': return out({
      parts: m.hand ? ARM[h] : [...ARM.left, ...ARM.right], practise: lesson(['pb-hands', 'Dropping your hands']),
      measure: far && m.hand ? far : M.downMs ? { label: 'Guard down for', value: sec(M.downMs), target: 'never' } : null,
      what: `Between punches your ${m.hand ? `${h} hand` : 'hands'} sank away from your chin${M.downMs ? ` for ${sec(M.downMs)}` : ''}.${away ? ` At its lowest it was ${away}.` : ''}`,
      look: 'Your hands when nothing is happening.',
      why: 'Many punches land in the breaks, not in the exchanges. Dropped hands are the first thing an opponent waits for, and they get heavier as you tire.',
      fix: 'Gloves at your cheekbones, elbows on your ribs. If your shoulders burn, step out of range first and shake them out there.',
      drill: { name: 'Guard only', how: 'One minute of moving around without punching, both gloves touching your face. Three rounds. Boring, but it works.' },
    });
    case 'stanceNarrow': case 'stanceWide': {
      const n = m.kind === 'stanceNarrow';
      return out({
        demo: 'guard', parts: LEGS, practise: lesson(['pb-stance', 'Feet: square, crossed or narrow']),
        measure: M.ratio !== undefined ? { label: 'Feet apart', value: `${M.ratio.toFixed(1)}× shoulders`, target: M.ratioLimit !== undefined ? `${n ? 'over' : 'under'} ${M.ratioLimit.toFixed(1)}×` : 'shoulder width' } : null,
        what: `Your feet were ${M.ratio !== undefined ? `${M.ratio.toFixed(1)} shoulder widths apart, which is too ${n ? 'narrow' : 'wide'}` : `too ${n ? 'close together' : 'far apart'}`}. The camera only sees the width, not how far one foot is in front.`,
        look: 'Your feet.',
        why: n ? 'On a narrow base even a blocked punch pushes you over, and your own punches have nothing to push from.' : 'With your feet far apart you can’t step quickly in or out, and your front leg is stuck.',
        fix: n ? 'Feet a little wider than your shoulders, knees soft. Step first with the foot nearest to where you’re going, then bring the other one the same distance.' : 'Bring the back foot in until you can lift either foot without leaning first.',
        drill: { name: 'Tape on the floor', how: 'Mark your stance with tape. Step in, out, left and right, and land in the same width each time. Two minutes without punches.' },
      });
    }
    case 'leadFoot': return out({
      demo: 'guard', parts: LEGS, practise: lesson(['f-stance', 'Stance & guard']),
      what: `Your ${side(m, 'rear')} foot was in front. You box ${m.stance}, so the ${side(m, 'lead')} foot leads.`,
      look: 'Which foot is closer to the camera.',
      why: 'Square or switched feet take the power out of your cross and turn your whole chest towards the punch.',
      fix: `${cap(side(m, 'lead'))} foot forward, ${side(m, 'rear')} foot half a step back and out, heel off the floor.`,
      drill: { name: 'Reset step', how: 'Walk normally, and on every fifth step land in your stance. Check your feet. 20 times.' },
    });
    case 'headDown': return out({
      demo: 'guard', parts: [0, 7, 8], practise: lesson(['pb-chin', 'Chin up / eyes on the floor']),
      what: 'Your head dropped forward, lower than when you calibrated.',
      look: 'Your head, and where you’re looking.',
      why: 'You can’t defend what you can’t see. With your eyes on the floor, the uppercut finds you.',
      fix: 'Keep the chin tucked, but look up at his chest from under your eyebrows.',
      drill: { name: 'Point on the wall', how: 'Stick a mark on the wall at chest height and don’t take your eyes off it for a whole round.' },
    });
    default: return out({ demo: null, practise: { label: 'Go to conditioning', to: { name: 'conditioning' } }, ...rep(m) });
  }
}

function defence(m: Moment): Pick<Analysis, 'fix' | 'drill' | 'parts' | 'demo' | 'practise'> {
  if (isHook(m.attack)) return {
    parts: [0, 11, 12], demo: 'roll', practise: lesson(['d-roll', 'Ducks & rolls']),
    fix: 'Bend your knees and let the punch pass over you, then come up on the other side. Hands stay up the whole time.',
    drill: { name: 'Rope roll', how: 'Stretch a string at chin height and roll under it, left and right, for two minutes. Knees bend, back stays straight.' },
  };
  const best = ANSWERS[m.attack ?? 'jab'][0];
  return {
    parts: [0, 11, 12], demo: best === 'slipLeft' ? 'slipLeft' : 'slipRight', practise: lesson(['d-slip', 'Slips']),
    fix: `Turn your shoulders as if you were punching, and your head goes off the line by itself. Against ${m.attack === 'cross' ? 'his cross, slip left' : 'his jab, slip right'}. A few centimetres are enough.`,
    drill: { name: 'Slip line', how: 'Hang a string at head height and slip left and right of it, just missing it with your ears. Two minutes, slowly.' },
  };
}

function rep(m: Moment): Text {
  const M = m.m, squat = m.exercise === 'squat', joint = squat ? 'knees' : 'elbows';
  switch (m.kind) {
    case 'shallow': return {
      parts: squat ? [23, 24, ...LEGS] : [...ARM.left, ...ARM.right],
      measure: M.angleDeg !== undefined ? { label: `${cap(joint)} at the bottom`, value: `${M.angleDeg}°`, target: `under ${M.angleMax ?? 100}°` } : null,
      what: `${M.angleDeg !== undefined ? `At the lowest point your ${joint} were still at ${M.angleDeg}°.` : 'You didn’t go low enough.'} Under ${M.angleMax ?? 100}° counts (straight is 180°).`,
      look: 'The lowest point of the rep.',
      why: squat ? 'Half reps only train half the movement. The strength at the bottom is what brings you up out of a duck.' : 'Half reps only train half the movement, and the bottom half is where your chest and shoulders work hardest.',
      fix: squat ? 'Sit back and down between your heels, chest up, until your thighs are nearly level. Better five deep ones than fifteen halves.' : 'Lower your chest until it’s a fist above the floor. If that’s too hard, put your knees down and keep the depth.',
      drill: { name: 'Slow way down', how: squat ? 'Three seconds down to a chair, touch it, stand up. 3 × 8.' : 'Three seconds down, one second hold, push up. 3 × 5.' },
    };
    case 'hipsSag': case 'hipsHigh': {
      const sag = m.kind === 'hipsSag';
      return {
        parts: [11, 12, 23, 24],
        measure: M.hipPct !== undefined ? { label: 'Hips off the line', value: `${M.hipPct}%`, target: `under ${M.hipMax}%` } : null,
        what: `Your hips were ${sag ? 'below' : 'above'} the straight line from shoulders to ankles${M.hipPct !== undefined ? `, by ${M.hipPct}% of its length. Up to ${M.hipMax}% is fine` : ''}.`,
        look: 'The line from shoulders through hips to ankles.',
        why: sag ? 'The load goes into your lower back instead of your stomach, and it’s your stomach that has to take body shots.' : 'With your hips up, your shoulders and stomach hardly work, so the rep does very little.',
        fix: sag ? 'Squeeze your glutes and pull your belly button in before you start. Hold that for the whole set.' : 'Lower your hips until heels, hips and shoulders are in one line. Look at the floor in front of your hands.',
        drill: { name: 'Hard plank', how: 'Hold a plank as tight as you can for 10 seconds, rest 10. Six times.' },
      };
    }
    case 'leanForward': return {
      parts: [11, 12, 23, 24],
      measure: M.angleDeg !== undefined ? { label: 'Lean of your back', value: `${M.angleDeg}°`, target: `under ${M.angleMax}°` } : null,
      what: `Your upper body tipped ${M.angleDeg !== undefined ? `${M.angleDeg}° forward. Up to ${M.angleMax}° is fine` : 'too far forward'}.`,
      look: 'Your chest at the bottom.', why: 'Your back does the work your legs should do. In the ring, bending at the waist puts your head right in front of an uppercut.',
      fix: 'Hold your arms straight out in front and keep your chest facing the phone.',
      drill: { name: 'Wall squat', how: 'Stand facing a wall, toes a foot’s length away, and squat without touching it. 3 × 8.' },
    };
    case 'kneesIn': return {
      parts: [25, 26],
      measure: M.ratio !== undefined ? { label: 'Knees compared with feet', value: `${Math.round(M.ratio * 100)}%`, target: `over ${Math.round((M.ratioLimit ?? 0.7) * 100)}%` } : null,
      what: `Your knees came together${M.ratio !== undefined ? `, to ${Math.round(M.ratio * 100)}% of the width of your feet` : ''}.`,
      look: 'Your knees compared with your feet.', why: 'That twists the knee under load, and you lose the push when you punch off the back leg.',
      fix: 'Push your knees out in the direction of your toes the whole way, as if you wanted to spread the floor.',
      drill: { name: 'Band squat', how: 'Put a band or a belt around your knees and keep it tight. 3 × 10.' },
    };
    case 'armsNotOverhead': return {
      parts: [...ARM.left, ...ARM.right], what: 'Your hands didn’t go all the way up over your head.', look: 'Your hands at the top.',
      why: 'Lifting your arms drives your heart rate here, and it trains the shoulders that hold your guard up.', fix: 'Let your hands touch above your head on every jump.',
      drill: { name: 'Clap jacks', how: '3 × 20, clap above your head every time. Slower is fine.' },
    };
    case 'feetNotWide': return {
      parts: LEGS, what: 'Your feet didn’t go much wider than your shoulders.', look: 'Your feet when your arms are up.',
      why: 'Small jumps hardly train the hips, and those move you sideways in the ring.', fix: 'Land clearly wider than your shoulders, knees soft, on the balls of your feet.',
      drill: { name: 'Line jacks', how: 'Lay two strips of tape a big step apart and land on them. 3 × 20.' },
    };
    default: return {
      parts: [23, 24, ...LEGS], what: 'You came up from the floor, but the app saw no jump at the end.', look: 'The end of the rep.',
      why: 'The jump is the explosive part. Without it, it’s just getting up.', fix: 'Come up with your feet under your hips, then jump with your hands above your head. Low is fine, but leave the floor.',
      drill: { name: 'Up and jump', how: 'Start in a squat, hands on the floor, and jump up with your arms high. 3 × 8.' },
    };
  }
}

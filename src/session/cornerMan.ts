// The corner man: in the break he gives you one thing to work on, and after the next round he tells
// you honestly whether it got better. Pure: counts in, words out.
//
// The counts are the same ones the mistake review uses, with the same ranking.
import { avgGuardReturn, overallCleanPct, totalPunches, type SessionMetrics, handDrops } from '../engine/metrics';
import { handName } from '../engine/punchDetector';
import type { HandRole, Stance } from '../engine/types';
import { mistakeScore } from './review/analyse';
import type { MistakeKind, RoundCount } from './review/moments';

export type Verdict = 'first' | 'better' | 'same' | 'worse' | 'unclear';
export interface CornerNote {
  /** which part of the session, and the round that had just ended */
  block: string; round: number;
  title: string;
  /** how often it happened in that round */
  n: number;
  verdict: Verdict;
}
export interface CornerTalk {
  say: string;
  /** the one thing, in a few words, for the very large text. null = nothing to fix */
  show: string | null;
  /** under it: how the last focus went */
  status: string | null;
}

interface Words { show: string; say: [string, string]; simple: [string, string]; did: (times: string) => string; title: string }
interface Focus { key: string; kind: MistakeKind; hand?: HandRole; n: number; exposure: number; tries: number }

const NUM = ['zero', 'once', 'twice', 'three times', 'four times', 'five times', 'six times', 'seven times', 'eight times', 'nine times', 'ten times'];
export const times = (n: number) => NUM[n] ?? `${n} times`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function words(kind: MistakeKind, hand: HandRole | undefined, stance: Stance): Words | null {
  const h = hand ? handName(hand, stance) : null, o = hand ? handName(hand === 'lead' ? 'rear' : 'lead', stance) : null;
  switch (kind) {
    case 'otherHandDropped': return { title: `${cap(h!)} hand up while the ${o} punches`, show: `${h} hand up`,
      say: [`Your ${h} hand drops when the ${o} one goes. Keep it on your cheek.`, `Try it like this: glue the ${h} glove to your face, then punch with the ${o}.`],
      simple: ['One punch at a time', `Forget combinations. Single punches, and the ${h} hand stays home.`], did: (t) => `Dropped ${t}` };
    case 'guardDrop': return { title: h ? `${cap(h)} hand up between punches` : 'Hands up between punches', show: h ? `${h} hand up` : 'Hands up',
      say: [h ? `Your ${h} hand sinks between punches. Keep it up there.` : 'Your hands sink when you’re not punching. Keep them up.', 'After every punch, touch your cheek. That’s all I want to see.'],
      simple: ['Step out, then rest', 'If your arms are tired, step out first. Rest them out there, not in front of him.'], did: (t) => `Dropped ${t}` };
    case 'slowReturn': return { title: `${cap(h!)} hand back faster`, show: `${h} hand home fast`,
      say: [`Your ${h} hand comes home too slowly. Pull it back as fast as you throw it.`, `Think of a hot stove with that ${h} hand. Touch it, and away.`],
      simple: ['Half power', 'Throw at half power. Only the way back has to be fast.'], did: (t) => `Slow ${t}` };
    case 'noReturn': return { title: `${cap(h!)} hand back to the chin`, show: `${h} hand home`,
      say: [`Your ${h} hand stays out there after you punch. Bring it all the way home.`, `The punch isn’t over until that ${h} glove is back on your cheek.`],
      simple: ['Punch, touch, stop', 'One punch, glove to your cheek, stop. Then the next one.'], did: (t) => `Left out there ${t}` };
    case 'noRotation': return { title: 'Turn the shoulders', show: 'Turn your shoulders',
      say: ['You’re punching with your arm only. Turn your shoulders into it.', 'Let the hip go first. The arm just comes along.'],
      simple: ['Slow and big', 'Slow it down and make the turn big. Speed comes later.'], did: (t) => `Arm only ${t}` };
    case 'chinUp': return { title: 'Chin down', show: 'Chin down',
      say: ['Your chin comes up. Tuck it in.', 'Look at him through your eyebrows. Then the chin stays down by itself.'],
      simple: ['Shoulder to chin', 'Just touch your chin with your shoulder when you punch.'], did: (t) => `Up ${t}` };
    case 'headDown': return { title: 'Eyes up', show: 'Eyes up',
      say: ['You’re looking at the floor. Look at his chest.', 'Pick a spot in front of you at chest height and don’t let go of it.'],
      simple: ['Eyes up', 'Box slower if you have to, but keep looking at him.'], did: (t) => `Down ${t}` };
    case 'tagged': return { title: 'Head off the line', show: 'Move your head',
      say: ['Your head stays where it is when he punches. Move it a little earlier.', 'Don’t wait for the glove. Move when his shoulder moves.'],
      simple: ['Keep moving', 'Keep your head moving the whole time, even when nothing comes.'], did: (t) => `Caught ${t}` };
    case 'wrongDodge': return { title: 'Dodge the right way', show: 'Under the hooks',
      say: ['Straight ones, you slip. Hooks, you go under.', 'If his elbow comes up, bend your knees.'],
      simple: ['Just bend your knees', 'When you’re not sure, bend your knees and go down.'], did: (t) => `Wrong way ${t}` };
    case 'feint': return { title: 'Don’t bite on feints', show: 'Wait for the hips',
      say: ['You’re biting on his fakes. Wait until his hips turn.', 'Look at his belt. If that doesn’t move, nothing’s coming.'],
      simple: ['Small moves', 'Keep your moves small, then a fake costs you nothing.'], did: (t) => `Bit ${t}` };
    case 'stanceNarrow': return { title: 'Feet wider', show: 'Feet wider',
      say: ['Your feet come together. Keep them a bit wider than your shoulders.', 'Step with the near foot first, then the other one follows.'],
      simple: ['Stand still first', 'Less moving around. Get the stance right, then punch.'], did: (t) => `Narrow ${t}` };
    case 'stanceWide': return { title: 'Feet closer', show: 'Feet closer',
      say: ['You’re standing too wide. Bring the back foot in a little.', 'You should be able to lift either foot without leaning.'],
      simple: ['Small steps', 'Only small steps. Your feet stay under you.'], did: (t) => `Too wide ${t}` };
    case 'wrongPunch': case 'wrongHand': return { title: 'The punch that’s called', show: 'Listen, then throw',
      say: ['You’re mixing up the punches. Hear the number, then throw it.', 'Say the number yourself while you throw it.'],
      simple: ['Odd is front, even is back', 'Odd numbers, front hand. Even numbers, back hand. That’s all.'], did: (t) => `Mixed up ${t}` };
    case 'wrongLevel': return { title: 'Bend for body shots', show: 'Bend your knees',
      say: ['Your body shots go too high. Bend your knees first.', 'Get your shoulder down to his belt, then punch straight.'],
      simple: ['Down, then punch', 'Down first. Then punch. Two separate things.'], did: (t) => `Too high ${t}` };
    default: return null; // missed calls, the front foot (too uncertain for a break) and conditioning
  }
}

/** How much chance there was to make this mistake, and how much there has to be before we judge it. */
function exposure(kind: MistakeKind, d: SessionMetrics): { v: number; min: number; unit: 'punches' | null } {
  if (kind === 'tagged' || kind === 'wrongDodge') return { v: d.head.called, min: 3, unit: null };
  if (kind === 'guardDrop' || kind === 'headDown' || kind === 'stanceNarrow' || kind === 'stanceWide' || kind === 'feint') return { v: d.activeMs / 1000, min: 40, unit: null };
  return { v: judged(d), min: 10, unit: 'punches' };
}
const judged = (d: SessionMetrics) => Object.values(d.punches).reduce((n, p) => n + p.clean + p.flawed, 0);

/** Better or not, compared with what the same pace would have given. */
export function compare(was: { n: number; exposure: number }, now: { n: number; exposure: number }, min: number): Verdict {
  if (now.exposure < min || now.exposure < was.exposure * 0.4) return 'unclear';
  const expected = was.n * (now.exposure / Math.max(1, was.exposure));
  if (now.n <= expected * 0.6 && expected - now.n >= 1.2) return 'better';
  if (now.n >= expected * 1.5 && now.n - expected >= 1.5) return 'worse';
  return 'same';
}

/** One true good thing about the round, or nothing. */
function positive(d: SessionMetrics, before: SessionMetrics | null): string | null {
  const c = overallCleanPct(d), b = before && overallCleanPct(before), n = judged(d), r = avgGuardReturn(d);
  if (c !== null && b !== null && n >= 15 && before && judged(before) >= 15 && c - b >= 0.12) return 'Your punches were cleaner than last round.';
  if (d.head.called >= 4 && d.head.success / d.head.called >= 0.8) return 'Your head movement was good.';
  if (d.combos.total >= 6 && d.combos.clean / d.combos.total >= 0.75) return 'The combinations are sitting.';
  if (c !== null && n >= 15 && c >= 0.8) return 'Punches look clean.';
  if (handDrops(d) === 0 && totalPunches(d) >= 25 && d.activeMs >= 60_000) return 'Your hands stayed up.';
  if (r !== null && d.guardReturnN >= 15 && r < 380) return 'Your hands come home fast.';
  return null;
}

/** Below this there's only time for one line. */
export const SHORT_REST = 20;

export class CornerMan {
  private focus: Focus | null = null;
  private before: SessionMetrics | null = null;
  private block = '';
  /** what he has already had you work on, so a new thing is really new */
  private had = new Set<string>();
  private turn = 0;
  readonly notes: CornerNote[] = [];
  constructor(private stance: Stance) {}

  private one(a: string[]) { return a[this.turn++ % a.length]; }

  /** A round is over. `counts`: the mistakes seen in it, `d`: its numbers, `restSec`: how long the break is. */
  rest(block: string, round: number, counts: RoundCount[], d: SessionMetrics, restSec: number): CornerTalk {
    // Pads and shadowboxing give different chances to go wrong, so they aren't compared.
    if (block !== this.block) { this.block = block; this.focus = null; this.before = null; }
    const short = restSec < SHORT_REST;
    const of = (key: string) => counts.find((c) => c.key === key)?.n ?? 0;
    const f = this.focus;
    let verdict: Verdict = 'first', follow = '', status: string | null = null;
    if (f) {
      const e = exposure(f.kind, d), n = of(f.key), w = words(f.kind, f.hand, this.stance)!;
      verdict = compare(f, { n, exposure: e.v }, e.min);
      // Plain numbers only mean something if both rounds gave about the same chance.
      const alike = e.v >= f.exposure * 0.75 && e.v <= f.exposure * 1.34;
      const numbers = alike ? (n === 0 ? `Not once. It was ${times(f.n)} before.` : n === f.n ? `${w.did(times(n))} again.` : `${w.did(times(n))}, not ${times(f.n)}.`)
        : e.unit && e.v >= e.min ? `${w.did(times(n))} in ${Math.round(e.v)} punches.` : '';
      follow = verdict === 'better' ? `${this.one(['Better.', 'That’s better.', 'Good, that’s what I wanted.'])} ${numbers}`
        : verdict === 'worse' ? `${this.one(['That got worse.', 'No. More of it this time.'])} ${alike ? `${w.did(times(n))}.` : numbers}`
          : verdict === 'same' ? `${this.one(['Still there.', 'Same thing again.'])} ${alike ? `${w.did(times(n))}.` : numbers}`
            : 'Not enough to judge that one.';
      follow = follow.trim();
      status = `${w.title}: ${{ better: 'better', worse: 'worse', same: 'no change', unclear: 'too little to tell', first: '' }[verdict]}${verdict !== 'unclear' && alike ? ` (${f.n} → ${n})` : ''}`;
      this.notes.push({ block, round, title: w.title, n, verdict });
    }
    const good = short ? null : positive(d, this.before);
    this.before = d;

    const done = (say: (string | null)[], show: string | null): CornerTalk => ({ say: say.filter(Boolean).join(' '), show: show && cap(show), status });
    const settle = (n: number) => { if (f) { f.n = n; f.exposure = exposure(f.kind, d).v; } };

    if (f && verdict === 'unclear') {
      const w = words(f.kind, f.hand, this.stance)!;
      return done(short ? [`Stay on it: ${w.show}.`] : [follow, `Stay on it: ${w.show}.`], w.show);
    }
    const next = this.pick(counts, d, f?.key);
    if (f && (verdict === 'same' || verdict === 'worse') && !(of(f.key) === 0)) {
      f.tries++;
      const w = words(f.kind, f.hand, this.stance)!;
      settle(of(f.key));
      if (f.tries === 1) return done(short ? [w.say[1]] : [follow, w.say[1]], w.show);
      if (f.tries === 2 || !next) return done(short ? [w.simple[1]] : [follow, 'Let’s make it easier.', w.simple[1]], w.simple[0]);
      // three rounds on the same thing is enough for one day
      this.start(next, d, block, round);
      const x = words(next.kind, next.hand, this.stance)!;
      return done(short ? [x.say[0]] : ['We’ll leave that one for another day.', x.say[0]], x.show);
    }
    if (next) {
      this.start(next, d, block, round);
      const w = words(next.kind, next.hand, this.stance)!;
      return done(short ? [w.say[0]] : [follow ? `${follow} Next thing.` : good, w.say[0]], w.show);
    }
    // nothing clear to fix
    if (f && of(f.key) > 0) { settle(of(f.key)); const w = words(f.kind, f.hand, this.stance)!; return done(short ? [`Keep at it: ${w.show}.`] : [follow, `Keep at it: ${w.show}.`], w.show); }
    this.focus = null;
    const n = totalPunches(d);
    if (follow) return done([follow, short ? null : this.one(['Keep it like that.', 'Same again.'])], null);
    if (n < 10 && !d.head.called) return done([n === 0 ? 'I didn’t see any punches.' : 'Not much to go on yet.', short ? null : this.one(['Breathe. Let your hands go next round.', 'Breathe. Get busy next round.'])], null);
    return done([good, this.one(['Nothing to fix from me. Same again.', 'I’ve got nothing to complain about. Breathe.', 'Good round. Keep it like that.'])], null);
  }

  /** Right before the bell: the same thing in a few words. null = nothing to remind of. */
  reminder(): string | null {
    const f = this.focus, w = f && words(f.kind, f.hand, this.stance);
    if (!f || !w) return null;
    const what = f.tries >= 2 ? w.simple[0] : w.show;
    return this.one([`Remember: ${what}.`, `One thing: ${what}.`]);
  }

  private start(c: RoundCount, d: SessionMetrics, block: string, round: number) {
    this.had.add(c.key);
    this.focus = { key: c.key, kind: c.kind, hand: c.hand, n: c.n, exposure: exposure(c.kind, d).v, tries: 0 };
    this.notes.push({ block, round, title: words(c.kind, c.hand, this.stance)!.title, n: c.n, verdict: 'first' });
  }

  /** The mistake worth talking about: clearly seen at least twice, and enough going on to judge. New things first. */
  private pick(counts: RoundCount[], d: SessionMetrics, not?: string): RoundCount | null {
    const ok = counts.filter((c) => c.key !== not && c.sure >= 2 && words(c.kind, c.hand, this.stance) && exposure(c.kind, d).v >= exposure(c.kind, d).min);
    const rank = (c: RoundCount) => mistakeScore(c.kind, c.n, c.sure / c.n) * (this.had.has(c.key) ? 0.6 : 1);
    return ok.sort((a, b) => rank(b) - rank(a))[0] ?? null;
  }
}

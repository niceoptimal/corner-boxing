// The opponent who punishes mistakes: boxing logic, human timing, honest results. And the corner man.
import { describe, expect, it } from 'vitest';
import { counterStory, type CounterStory, MIN_REACTION, plansFor, seedOf, styleFor, TRAVEL, type CounterInput, type Fault, type Style } from '../src/engine/counters';
import { emptyMetrics, type SessionMetrics } from '../src/engine/metrics';
import type { PunchBase, Stance } from '../src/engine/types';
import { compare, CornerMan, times } from '../src/session/cornerMan';
import { sessionStories, tellingFirst } from '../src/session/review/counter';
import type { MistakeKind, Moment, RoundCount } from '../src/session/review/moments';
import { makeMoment } from './reviewHelpers';

const BASES: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
const STANCES: Stance[] = ['orthodox', 'southpaw'];
const STYLES: Style[] = ['patient', 'pressure', 'counterpuncher'];
const input = (o: Partial<CounterInput> = {}): CounterInput => ({ fault: 'handLate', stance: 'orthodox', base: 'cross', hand: 'rear', hitAt: 0, openFrom: 0, openTo: 700, seed: 1, style: 'patient', seenBefore: 0, ...o });
const many = (o: Partial<CounterInput>, n = 400) => Array.from({ length: n }, (_, i) => counterStory(input({ seed: seedOf(i, 77), ...o }))!);
const leftHanded = (p: string) => p === 'jab' || p.startsWith('lead');

describe('which counter', () => {
  it('always goes to the side that is open, for both stances', () => {
    for (const stance of STANCES) for (const base of BASES) for (const fault of ['handLate', 'otherHandDown'] as Fault[]) for (const hand of ['lead', 'rear'] as const) {
      const open = (hand === 'lead') === (stance === 'orthodox') ? 'left' : 'right';
      const plans = plansFor({ fault, stance, base, hand });
      expect(plans.length).toBeGreaterThan(1);
      // his left hand reaches your right side, his right hand your left
      for (const p of plans) expect(leftHanded(p.punches[0]), `${stance} ${base} ${hand}`).toBe(open === 'right');
    }
  });
  it('the user’s example: the cross falls, he steps back and throws the left hook', () => {
    const all = many({});
    const s = all.find((x) => x.script.defence === 'stepBack' && x.result === 'clean' && x.script.counter.length === 1)!;
    expect(s.script.counter[0].punch).toBe('leadHook');
    expect(s.script).toMatchObject({ openSpot: 'chinRight', guiltyPart: 'rightArm' });
    expect(s.lines.counter).toBe('Left hook.');
  });
  it('a southpaw’s dropped cross is the left hand, so it’s a right', () => {
    for (const s of many({ stance: 'southpaw' }, 60)) { expect(s.script.guiltyPart).toBe('leftArm'); for (const c of s.script.counter.slice(0, 1)) expect(leftHanded(c.punch)).toBe(false); }
  });
  it('never repeats the last answer when there is another', () => {
    for (let i = 0; i < 200; i++) {
      const a = counterStory(input({ seed: seedOf(i) }))!, b = counterStory(input({ seed: seedOf(i, 1), last: a.key }))!;
      expect(b.key).not.toBe(a.key);
    }
  });
  it('varies, and the styles really differ', () => {
    const share = (style: Style, f: (s: ReturnType<typeof counterStory> & object) => boolean) => { const a = many({ style }); return a.filter((s) => f(s)).length / a.length; };
    for (const style of STYLES) expect(new Set(many({ style }).map((s) => s.key)).size).toBe(4);
    expect(share('patient', (s) => s.script.defence === 'stepBack')).toBeGreaterThan(share('counterpuncher', (s) => s.script.defence === 'stepBack') + 0.1);
    expect(share('pressure', (s) => s.key.includes('+'))).toBeGreaterThan(share('patient', (s) => s.key.includes('+')) + 0.1);
  });
  it('the same seed tells the same story', () => { expect(counterStory(input({ seed: 99 }))).toEqual(counterStory(input({ seed: 99 }))); });
});

describe('a human opponent', () => {
  it('is never faster than a person, and lands a clean one only inside the measured opening', () => {
    for (const openTo of [200, 350, 500, 650, 900, 1500]) for (const style of STYLES) for (const seenBefore of [0, 2, 9]) for (const stance of STANCES) {
      for (const s of many({ openTo, style, seenBefore, stance }, 80)) {
        expect(s.openMs).toBe(openTo); // what was measured is never touched
        expect(s.script.openToMs - s.script.openFromMs).toBe(openTo);
        if (s.read) { expect(s.script.reactionMs).toBeUndefined(); continue; } // has its own test
        expect(s.script.reactionMs!).toBeGreaterThanOrEqual(MIN_REACTION);
        if (s.result === 'clean') expect(s.script.reactionMs! + TRAVEL[s.script.counter[0].punch][1]).toBeLessThanOrEqual(openTo);
        if (s.result === 'noticed') expect(s.script.counter).toEqual([]);
      }
    }
  });
  it('small openings are rarely or never punished, big ones mostly are, but not always', () => {
    const clean = (openTo: number) => { const a = many({ openTo }, 600); return a.filter((s) => s.result === 'clean').length / a.length; };
    expect(clean(250)).toBe(0);
    expect(clean(450)).toBeLessThan(clean(650));
    expect(clean(1100)).toBeGreaterThan(0.6); expect(clean(1100)).toBeLessThan(0.95);
    const mid = new Set(many({ openTo: 520 }, 600).map((s) => s.result));
    expect(mid).toEqual(new Set(['clean', 'partial', 'late', 'noticed']));
  });
  it('reads you better the more often he has seen it', () => {
    const clean = (seenBefore: number) => { const a = many({ openTo: 560, seenBefore }, 800); return a.filter((s) => s.result === 'clean').length / a.length; };
    expect(clean(4)).toBeGreaterThan(clean(0) + 0.15);
  });
  it('times a short habit only after seeing it a few times, and says so', () => {
    const short = (seenBefore: number) => Array.from({ length: 200 }, (_, i) => counterStory(input({ fault: 'otherHandDown', openFrom: 0, openTo: 140, seed: seedOf(i), seenBefore }))!);
    expect(short(2).some((s) => s.read || s.result === 'clean')).toBe(false);
    const late = short(5), read = late.filter((s) => s.read);
    expect(read.length).toBeGreaterThan(60); expect(read.length).toBeLessThan(180);
    for (const s of read) { expect(s.script.counter.length).toBeGreaterThan(0); expect(s.note).toContain('5 times'); }
  });
  it('says the opening was there even when he doesn’t use it', () => {
    for (const s of many({ openTo: 480 })) {
      expect(s.note).toContain('0.5 s');
      if (s.result === 'noticed' || s.result === 'late') expect(s.note).toMatch(/opening was|still there|worth closing/i);
    }
  });
  it('only claims a count that is true', () => {
    for (const s of many({ seenBefore: 1 })) expect(s.lines.opening).not.toMatch(/time your/);
    const third = many({ seenBefore: 2 }).filter((s) => /time your/.test(s.lines.opening));
    expect(third.length).toBeGreaterThan(100);
    for (const s of third) expect(s.lines.opening).toMatch(/^Third time/);
  });
  it('keeps the spoken lines short and free of numbers', () => {
    for (const fault of ['handLate', 'otherHandDown', 'guardDown', 'chinUp', 'headDown', 'hit', 'feint'] as Fault[]) for (const s of many({ fault, attack: 'leadHook', move: 'slipLeft' }, 60))
      for (const l of [...Object.values(s.lines), ...Object.values(s.fixedLines)]) { expect(l.length).toBeLessThan(75); expect(l).not.toMatch(/\d|undefined|null/); }
  });
  it('one opponent per session, and all three exist', () => {
    expect(styleFor(1234)).toBe(styleFor(1234));
    expect(new Set(Array.from({ length: 60 }, (_, i) => styleFor(seedOf(i))))).toEqual(new Set(STYLES));
  });
  it('a session’s stories share one style, remember, and take the times from the clip', () => {
    const all = Array.from({ length: 5 }, (_, i) => makeMoment('otherHandDropped', { at: 1e12 + i * 9000, sessionId: 4, nth: i + 1, hand: 'rear', base: 'jab', hit: 1250, m: { handMax: 15 } }));
    const st = [...sessionStories(all).values()];
    expect(st).toHaveLength(5);
    expect(new Set(st.map((s) => s.script.style)).size).toBe(1);
    expect(st.map((s) => s.script.seenBefore)).toEqual([0, 1, 2, 3, 4]);
    for (let i = 1; i < 5; i++) expect(st[i].key).not.toBe(st[i - 1].key);
    for (const s of st) { expect(Math.abs(s.openMs - 700)).toBeLessThan(90); expect(s.script.clip[0].t).toBeLessThan(-900); expect(s.script.clip[0].world).toHaveLength(33); }
    all[0].dismissed = 1;
    expect([...sessionStories(all).values()].map((s) => s.script.seenBefore)).toEqual([0, 1, 2, 3]);
  });
});

// ---------- corner man ----------
const round = (o: { punches?: number; flawed?: number; sec?: number; dodged?: [number, number]; drops?: number } = {}): SessionMetrics => {
  const m = emptyMetrics(), n = o.punches ?? 60, f = o.flawed ?? Math.round(n * 0.4);
  m.punches.jab = { total: n, clean: n - f, flawed: f, unclear: 0 };
  m.activeMs = (o.sec ?? 120) * 1000; m.guardDrops = o.drops ?? 1;
  if (o.dodged) m.head = { success: o.dodged[0], called: o.dodged[1] };
  return m;
};
const seen = (kind: MistakeKind, n: number, hand: 'lead' | 'rear' = 'rear', sure = n): RoundCount => ({ key: `${kind}:${hand}`, kind, hand, n, sure });

describe('corner man', () => {
  it('gives exactly one thing: the one the review would put first', () => {
    const c = new CornerMan('orthodox'), t = c.rest('Pads', 1, [seen('noRotation', 5), seen('otherHandDropped', 5)], round(), 60);
    expect(t.show).toBe('Right hand up');
    expect(t.say).toContain('right hand'); expect(t.say).not.toMatch(/shoulders/);
    expect(c.reminder()).toContain('right hand up');
    expect(new CornerMan('southpaw').rest('Pads', 1, [seen('otherHandDropped', 5)], round(), 60).show).toBe('Left hand up');
  });
  it('follows up with the real counts and moves on when it got better', () => {
    const c = new CornerMan('orthodox');
    c.rest('Pads', 1, [seen('otherHandDropped', 6)], round(), 60);
    const t = c.rest('Pads', 2, [seen('otherHandDropped', 2), seen('slowReturn', 4)], round(), 60);
    expect(t.say).toContain('Dropped twice, not six times.');
    expect(t.say).toContain('comes home too slowly'); expect(t.show).toBe('Right hand home fast');
    expect(t.status).toContain('6 → 2');
  });
  it('not better: says it differently, then makes it simpler, then lets it go', () => {
    const c = new CornerMan('orthodox'), same = [seen('otherHandDropped', 6), seen('slowReturn', 3)];
    const says = [1, 2, 3, 4].map((r) => c.rest('Pads', r, same, round(), 60));
    expect(new Set(says.map((s) => s.say)).size).toBe(4);
    expect(says[1].show).toBe('Right hand up'); expect(says[2].show).toBe('One punch at a time'); expect(says[2].say).toContain('easier');
    expect(says[3].show).toBe('Right hand home fast');
  });
  it('does not compare rounds that can’t be compared', () => {
    expect(compare({ n: 6, exposure: 60 }, { n: 1, exposure: 12 }, 10)).toBe('unclear');
    expect(compare({ n: 6, exposure: 60 }, { n: 4, exposure: 40 }, 10)).toBe('same'); // fewer, but at the same rate
    expect(compare({ n: 6, exposure: 60 }, { n: 2, exposure: 60 }, 10)).toBe('better');
    expect(compare({ n: 2, exposure: 60 }, { n: 1, exposure: 60 }, 10)).toBe('same'); // chance
    expect(compare({ n: 3, exposure: 60 }, { n: 7, exposure: 60 }, 10)).toBe('worse');
    const c = new CornerMan('orthodox');
    c.rest('Pads', 1, [seen('otherHandDropped', 6)], round(), 60);
    expect(c.rest('Pads', 2, [], round({ punches: 8 }), 60).say).not.toMatch(/better|not once/i);
  });
  it('never invents a fault', () => {
    const c = () => new CornerMan('orthodox');
    expect(c().rest('Pads', 1, [], round({ flawed: 2 }), 60)).toMatchObject({ show: null });
    expect(c().rest('Pads', 1, [seen('otherHandDropped', 1)], round(), 60).show).toBeNull(); // once is nothing
    expect(c().rest('Pads', 1, [seen('otherHandDropped', 5, 'rear', 1)], round(), 60).show).toBeNull(); // not clearly seen
    expect(c().rest('Pads', 1, [seen('otherHandDropped', 3)], round({ punches: 5 }), 60).show).toBeNull(); // too little to judge
    expect(c().rest('Pads', 1, [{ key: 'missed', kind: 'missed', n: 9, sure: 0 }], round(), 60).show).toBeNull();
    expect(c().rest('Pads', 1, [], round({ punches: 0 }), 60).say).toContain('didn’t see any punches');
    const x = c(); x.rest('Pads', 1, [], round(), 60); expect(x.reminder()).toBeNull();
  });
  it('praises only what is true', () => {
    const c = () => new CornerMan('orthodox'), one = [seen('slowReturn', 3)];
    expect(c().rest('Pads', 1, one, round({ punches: 60, flawed: 6 }), 60).say).toContain('Punches look clean.');
    expect(c().rest('Pads', 1, one, round({ flawed: 40 }), 60).say).not.toMatch(/clean|good|hands stayed/i);
  });
  it('a short break gets one line', () => {
    const c = new CornerMan('orthodox');
    c.rest('Pads', 1, [seen('otherHandDropped', 6)], round(), 15);
    for (let r = 2; r < 5; r++) expect(c.rest('Pads', r, [seen('otherHandDropped', 6), seen('slowReturn', 3)], round(), 15).say.length).toBeLessThan(95);
  });
  it('starts fresh in another part of the session and keeps the history', () => {
    const c = new CornerMan('orthodox');
    c.rest('Pads', 1, [seen('otherHandDropped', 6)], round(), 60);
    const t = c.rest('Shadowboxing', 1, [seen('otherHandDropped', 2)], round(), 60);
    expect(t.status).toBeNull(); expect(t.say).not.toMatch(/better/i);
    expect(c.notes.map((n) => n.block)).toEqual(['Pads', 'Shadowboxing']);
  });
  it('counts like a person', () => { expect([0, 1, 2, 3, 14].map(times)).toEqual(['zero', 'once', 'twice', 'three times', '14 times']); });
});

describe('the order of the examples', () => {
  it('shows the ones he really punishes first', () => {
    const m = (at: number) => ({ at }) as unknown as Moment;
    const list = [m(1), m(2), m(3), m(4), m(5)], res = ['noticed', 'late', 'clean', 'partial', 'clean'];
    const stories = new Map(list.map((x, i) => [x, { result: res[i] } as unknown as CounterStory]));
    expect(tellingFirst(list, stories).map((x) => x.at)).toEqual([3, 5, 4, 2, 1]);
  });
});

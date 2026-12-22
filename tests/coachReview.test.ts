// The mistake review: what is recorded, what is kept, and what is said about it.
import { describe, expect, it } from 'vitest';
import type { FrameFeatures } from '../src/engine/features';
import type { PunchEvent } from '../src/engine/types';
import { findLesson } from '../src/content/lessons';
import { startOffset } from '../src/lib/recorder';
import { analyse, groupMoments, mistakeScore, spreadText } from '../src/session/review/analyse';
import { Clip, CLIP_POINTS, clipBytes } from '../src/session/review/clip';
import { counterFor, fullPose } from './reviewHelpers';
import { handAway, measureClip } from '../src/session/review/measure';
import { isSure, PER_GROUP, PER_SESSION, punchMistake, ReviewLog, trim, type Mistake, type MistakeKind, type Moment } from '../src/session/review/moments';
import { fromAttack, fromGuard, fromMitt, fromRep, FormWatch } from '../src/session/review/report';
import { momentFromBackup, momentToBackup, toPrune } from '../src/session/review/store';
import { frameAt, makeMoment, ringOf } from './reviewHelpers';

const KINDS: MistakeKind[] = ['otherHandDropped', 'slowReturn', 'noReturn', 'noRotation', 'chinUp', 'wrongPunch', 'wrongLevel', 'wrongHand', 'missed', 'tagged', 'wrongDodge', 'feint',
  'guardDrop', 'stanceNarrow', 'stanceWide', 'leadFoot', 'headDown', 'shallow', 'hipsSag', 'hipsHigh', 'leanForward', 'kneesIn', 'armsNotOverhead', 'feetNotWide', 'noJump'];

describe('clips', () => {
  it('stores a movement and gives it back, blended between frames', () => {
    const { clip, t0 } = ringOf(1000, 3500).cut(1000, 3500, 0.75)!;
    expect(t0).toBe(1000);
    const c = Clip.read(clip)!;
    expect(c.aspect).toBeCloseTo(0.75, 2);
    expect(c.durationMs).toBeGreaterThan(2400);
    const w = c.world(1010), f = frameAt(2010);
    for (const i of CLIP_POINTS) { expect(Math.abs(w[i].x - f.world[i].x)).toBeLessThan(0.02); expect(Math.abs(w[i].y - f.world[i].y)).toBeLessThan(0.02); }
    // 2.5 s: about 20 KB
    expect(clipBytes(clip)).toBeLessThan(24_000);
  });
  it('keeps about 30 frames a second even when tracking runs at 60', () => {
    const c = Clip.read(ringOf(0, 2000, 1000 / 60).cut(0, 2000, 1)!.clip)!;
    expect(c.n).toBeGreaterThan(55); expect(c.n).toBeLessThan(66);
  });
  it('goes round without mixing up old and new frames', () => {
    const r = ringOf(0, 40_000);
    const { clip, t0 } = r.cut(38_000, 40_000, 1)!;
    expect(t0).toBeGreaterThanOrEqual(38_000);
    const c = Clip.read(clip)!;
    for (let i = 1; i < c.n; i++) expect(c.time(i)).toBeGreaterThan(c.time(i - 1));
    expect(r.cut(0, 1000, 1)).toBeNull();
  });
  it('refuses anything that is not a clip', () => {
    for (const x of [null, undefined, new Int16Array(3), new Int16Array(9000), 'x', new Uint8Array(500)]) expect(Clip.read(x)).toBeNull();
  });
  it('fills in all 33 landmarks for the 3D figure', () => {
    const c = Clip.read(ringOf(0, 1000).cut(0, 1000, 1)!.clip)!;
    const p = fullPose(c.world(500), c.image(500));
    expect(p).toHaveLength(33);
    for (const q of p) for (const k of ['x', 'y', 'z'] as const) expect(Number.isFinite(q[k])).toBe(true);
    // the index finger continues the forearm
    expect(Math.hypot(p[19].x - p[15].x, p[19].y - p[15].y, p[19].z - p[15].z)).toBeCloseTo(0.08, 3);
  });
});

describe('measuring the opening', () => {
  it('finds from when to when the hand was away', () => {
    const c = Clip.read(ringOf(0, 3000, 1000 / 30, { downFrom: 1000, downTo: 1700 }).cut(0, 3000, 1)!.clip)!;
    const r = handAway(c, 'rear', 1300, 15)!;
    expect(r.from).toBeGreaterThan(950); expect(r.from).toBeLessThan(1080);
    expect(r.to).toBeGreaterThan(1600); expect(r.to).toBeLessThan(1720);
    expect(r.maxCm).toBeGreaterThan(30);
    expect(handAway(c, 'lead', 1300, 15)).toBeNull();
  });
  it('drops a report that the recorded movement contradicts', () => {
    const m = makeMoment('guardDrop', { hand: 'lead', m: { handMax: 15 } });
    measureClip(m, Clip.read(m.clip)!);
    expect(m.m.handCm).toBeUndefined();
    expect(m.confidence).toBe(0);
  });
});

const ev = (o: Partial<PunchEvent> = {}): PunchEvent => ({
  kind: 'punch', id: 1, base: 'cross', target: 'head', hand: 'rear', confidence: 0.9, tStart: 900, tPeak: 1100, tEnd: 1900, guardReturnMs: 820, otherHandUp: true,
  shoulderTurnDeg: 24, hipTurnDeg: 12, features: [1, 2, 3], probs: {}, verdict: { status: 'flawed', reason: 'slow', code: 'slowReturn' }, ...o,
} as PunchEvent);
const LIM = { returnMax: 450, turnMin: 12, handMaxCm: 14 };
const keep = (x: Mistake): Moment => ({ ...makeMoment(x.kind), hand: x.hand, round: x.round, also: x.also, m: x.m ?? {}, at: x.t });
const drain = (l: ReviewLog) => { l.flush(); return l.list(); };

describe('one mistake, one moment', () => {
  it('files a punch with everything measured', () => {
    const x = punchMistake(ev(), LIM)!;
    expect(x).toMatchObject({ kind: 'slowReturn', hand: 'rear', base: 'cross', hitT: 1100, m: { returnMs: 820, returnMax: 450, turnDeg: 24 } });
    expect(punchMistake(ev({ verdict: { status: 'clean' } }), LIM)).toBeNull();
    expect(punchMistake(ev({ base: 'unclear' }), LIM)).toBeNull();
    expect(punchMistake(ev({ verdict: { status: 'flawed', code: 'otherHandDropped' } }), LIM)!.hand).toBe('lead');
  });
  it('merges the wrong punch and its flaw', () => {
    const l = new ReviewLog(), f = (x: Mistake) => keep(x);
    l.add({ ...punchMistake(ev(), LIM)! }, f, 9e9);
    l.add({ kind: 'wrongPunch', t: 1000, punchId: 1, called: '1' }, f, 9e9);
    const r = drain(l);
    expect(r).toHaveLength(1);
    expect(r[0].kind).toBe('wrongPunch');
    expect(r[0].also).toEqual(['slowReturn']);
  });
  it('does not count a guard alarm on top of the punch that caused it, in either order', () => {
    for (const order of [0, 1]) {
      const l = new ReviewLog(), p = punchMistake(ev({ verdict: { status: 'flawed', code: 'otherHandDropped' } }), LIM)!, g: Mistake = { kind: 'guardDrop', hand: 'lead', t: 1500 };
      for (const x of order ? [g, p] : [p, g]) l.add(x, keep, 9e9);
      expect(drain(l).map((m) => m.kind)).toEqual(['otherHandDropped']);
    }
  });
  it('a combo nobody threw is taken back, and a missed one counts once', () => {
    const l = new ReviewLog(), a = {}, b = {};
    for (const combo of [a, a, b]) l.add({ kind: 'missed', t: 1, combo }, keep, 9e9);
    l.takeBack(a);
    expect(drain(l)).toHaveLength(1);
  });
  it('reports a lasting fault once, not on every alarm', () => {
    const l = new ReviewLog();
    for (let i = 0; i < 5; i++) l.add({ kind: 'guardDrop', t: i * 400 }, keep, 9e9);
    expect(drain(l)).toHaveLength(1);
  });
  it('leaves out what the camera did not see', () => {
    const l = new ReviewLog();
    l.add({ kind: 'missed', t: 1 }, () => null, 0);
    expect(drain(l)).toHaveLength(0);
  });
  it('knows the how-manieth it was and counts by round', () => {
    const l = new ReviewLog();
    for (let i = 0; i < 4; i++) l.add({ kind: 'slowReturn', hand: 'rear', t: i * 5000, round: i < 3 ? 1 : 2 }, (x) => ({ ...keep(x), block: 'Pads' }), i < 3 ? 0 : 9e9);
    l.tick(1);
    expect(l.roundCounts('Pads', 1)).toMatchObject([{ kind: 'slowReturn', n: 3, sure: 3 }]);
    expect(l.roundCounts('Pads', 2)).toMatchObject([{ n: 1 }]);
    expect(drain(l).map((m) => m.nth)).toEqual([1, 2, 3, 4]);
  });
});

describe('keeping the best examples', () => {
  it('caps each kind and the whole session, and still knows the real count', () => {
    const l = new ReviewLog();
    KINDS.slice(0, 12).forEach((kind, k) => { for (let i = 0; i < 20; i++) l.add({ kind, hand: 'rear', t: (k * 20 + i) * 9000, round: 1 + (i % 4) }, keep, 0); l.tick(1); });
    const r = drain(l);
    expect(r.length).toBeLessThanOrEqual(PER_SESSION);
    const g = groupMoments(r);
    for (const x of g) expect(x.moments.length).toBeLessThanOrEqual(PER_GROUP);
    expect(g.find((x) => x.moments[0].kind === 'slowReturn')!.count).toBe(20);
  });
  it('prefers clear ones and keeps every round represented', () => {
    const all = Array.from({ length: 12 }, (_, i) => makeMoment('slowReturn', { hand: 'rear', at: i, round: i < 10 ? 1 : i - 8, confidence: 0.8 + (i % 3) * 0.05 }));
    expect(new Set(trim(all).map((m) => m.round))).toEqual(new Set([1, 2, 3]));
  });
});

describe('what the review says', () => {
  const fill = (kind: MistakeKind): Moment => makeMoment(kind, {
    hand: 'rear', base: 'cross', called: '2', exercise: KINDS.indexOf(kind) >= 17 ? 'squat' : undefined, attack: 'leadHook', tell: 'elbow',
    move: kind === 'wrongDodge' || kind === 'feint' ? 'slipLeft' : undefined, m: { returnMs: 820, returnMax: 450, turnDeg: 6, turnMin: 12, handCm: 31, handMax: 14, downMs: 900, offLine: 30, ratio: 0.5, ratioLimit: 0.7, hipPct: 14, hipMax: 9, angleDeg: 118, angleMax: 100 },
  });
  it.each(KINDS)('%s: complete, plain and leads somewhere real', (kind) => {
    for (const m of [fill(kind), { ...fill(kind), m: {}, stance: 'southpaw' as const }]) {
      const a = analyse(m);
      for (const s of [a.title, a.what, a.why, a.fix, a.look, a.drill.name, a.drill.how]) {
        expect(s.length).toBeGreaterThan(8 * +(s !== a.drill.name));
        expect(s).not.toMatch(/undefined|NaN|null|\bcrosss/);
      }
      if (a.practise.to.name === 'lesson') expect(findLesson((a.practise.to as { id: string }).id), kind).toBeTruthy();
    }
  });
  it('gives the measured number against the target', () => {
    const a = analyse(fill('slowReturn'));
    expect(a.what).toContain('right hand took 0.82 s'); expect(a.what).toContain('under 0.45 s');
    expect(analyse({ ...fill('slowReturn'), stance: 'southpaw' }).what).toContain('left hand');
  });
  it('never claims a missed call was your fault', () => {
    expect(analyse(fill('missed')).doubt).toMatch(/proof/);
    expect(analyse({ ...fill('chinUp'), confidence: 0.5 }).doubt).toBeTruthy();
    expect(analyse(fill('chinUp')).doubt).toBeNull();
  });
  it('never puts a possible misread above getting hit, however often it happened', () => {
    expect(mistakeScore('wrongPunch', 34, 0)).toBeLessThan(mistakeScore('tagged', 6, 1));
    expect(isSure(makeMoment('wrongPunch', { confidence: 0.99 }))).toBe(false);
  });
  it('puts what gets you hit first, and shaky things lower', () => {
    const some = (kind: MistakeKind, n: number, confidence = 0.9) => Array.from({ length: n }, (_, i) => makeMoment(kind, { hand: 'rear', at: i, confidence, total: n, rounds: { 'Pads|1': n } }));
    expect(groupMoments([...some('missed', 6), ...some('noRotation', 3), ...some('otherHandDropped', 2)]).map((g) => g.moments[0].kind)).toEqual(['otherHandDropped', 'noRotation', 'missed']);
    expect(groupMoments([...some('chinUp', 4, 0.4), ...some('slowReturn', 4)])[0].moments[0].kind).toBe('slowReturn');
  });
  it('a moment marked as no mistake disappears from list and count', () => {
    const all = [0, 1, 2].map((i) => makeMoment('slowReturn', { hand: 'rear', at: i, total: 9 }));
    all[1].dismissed = 1;
    const [g] = groupMoments(all);
    expect(g.moments).toHaveLength(2); expect(g.count).toBe(8);
    for (const m of all) m.dismissed = 1;
    expect(groupMoments(all)).toEqual([]);
  });
  it('describes the spread over the rounds', () => {
    const g = (rounds: Record<string, number>) => groupMoments([makeMoment('slowReturn', { total: Object.values(rounds).reduce((a, b) => a + b, 0), rounds })])[0];
    expect(spreadText(g({ 'P|1': 1, 'P|2': 1, 'P|3': 6 }))).toBe('Mostly in round 3');
    expect(spreadText(g({ 'P|1': 1 }))).toBeNull();
  });
});

describe('reports from the runners', () => {
  const ff = { sw: 0.4, footRatio: 0.3, headPitch: 0, headRel: { x: 0, y: 0, z: 0 } } as unknown as FrameFeatures;
  const tr = { punch: { guardThreshold: () => 0.5 }, thresholds: { guardReturnMs: 450, minShoulderTurn: 12 }, opts: { calib: null } } as never;
  it('names the hand that is down, or both', () => {
    const form = (leadUp: boolean, rearUp: boolean) => ({ t: 5000, ff, form: { leadUp, rearUp } as never });
    expect(fromGuard(form(true, false), tr)).toMatchObject({ hand: 'rear', m: { handMax: 20 } });
    expect(fromGuard(form(false, false), tr).hand).toBeUndefined();
  });
  it('tells wrong hand, wrong punch, wrong level and not seen apart', () => {
    const c = (o: object) => ({ kind: 'mitt', token: { kind: 'punch', num: 2, base: 'cross', target: 'head' }, hand: 'rear', at: 1000, ...o }) as never;
    expect(fromMitt(c({ grade: 'miss' }), undefined, {}, 2000)!.kind).toBe('missed');
    expect(fromMitt(c({ grade: 'miss', wrongHandAt: 1000 }), undefined, {}, 2000)).toMatchObject({ kind: 'wrongHand', hand: 'lead' });
    expect(fromMitt(c({ grade: 'wrong' }), ev({ base: 'rearHook' }), {}, 2000)!.kind).toBe('wrongPunch');
    expect(fromMitt(c({ grade: 'wrong' }), ev(), {}, 2000)!.kind).toBe('wrongLevel');
    expect(fromMitt(c({ grade: 'flawed' }), ev(), {}, 2000)).toBeNull();
  });
  it('a hit because you stood still is not the same as a wrong dodge', () => {
    const a = { kind: 'attack', attack: 'leadHook', tell: 'elbow', feint: false, tellAt: 100, at: 800 } as never as object;
    expect(fromAttack({ ...a, grade: 'tagged' } as never, { lat: 0, latRel: 0.1, drop: 0, back: 0 })).toMatchObject({ kind: 'tagged', m: { offLine: 50 } });
    expect(fromAttack({ ...a, grade: 'tagged', move: 'slipLeft' } as never, null)!.kind).toBe('wrongDodge');
    expect(fromAttack({ ...a, grade: 'bit', move: 'duck' } as never, null)!.kind).toBe('feint');
    expect(fromAttack({ ...a, grade: 'dodged' } as never, null)).toBeNull();
  });
  it('posture only counts once it lasts, and then not again at once', () => {
    const w = new FormWatch(null), form = { stanceWidth: 'narrow', chin: 'ok', leadFootForward: true } as never;
    const hits = Array.from({ length: 300 }, (_, i) => w.feed({ t: i * 33, ff, form, punches: [] })).filter(Boolean);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: 'stanceNarrow', m: { ratio: 0.3 } });
  });
  it('reps: known faults only', () => {
    expect(fromRep({ status: 'flawed', code: 'shallow' }, 'squat', 9000, 7000)).toMatchObject({ t: 7000, until: 9000, exercise: 'squat' });
    expect(fromRep({ status: 'clean' }, 'squat', 9000, 0)).toBeNull();
    expect(fromRep({ status: 'unclear', code: 'lowConfidence' }, 'squat', 9000, 0)).toBeNull();
  });
});

describe('videos and backup', () => {
  const v = (id: number, date: number, size: number, keep = false) => ({ id, date, size, keep });
  const H = 3600_000;
  it('removes the oldest above the limit, never kept ones or this session’s', () => {
    const now = 100 * H, list = [v(1, 1 * H, 300), v(2, 2 * H, 300, true), v(3, 3 * H, 300), v(4, 99 * H, 300)];
    expect(toPrune(list, 1000, 100, now)).toEqual([1]);
    expect(toPrune(list, 500, 100, now)).toEqual([1, 3]);
    expect(toPrune(list, 5000, 100, now)).toEqual([]);
  });
  it('corrects a late first picture, and leaves odd values alone', () => {
    expect(startOffset(10_000, 9_700)).toBe(300);
    expect(startOffset(10_000, 9_970)).toBe(0);
    expect(startOffset(10_000, 4_000)).toBe(0);
    expect(startOffset(10_000, null)).toBe(0);
  });
  it('mistakes survive a backup, damaged ones are dropped', () => {
    const m = makeMoment('slowReturn', { hand: 'rear', base: 'cross', m: { returnMs: 800 } });
    const back = momentFromBackup(JSON.parse(JSON.stringify(momentToBackup(m))))!;
    expect(back.clip).toEqual(m.clip); expect(back.m).toEqual(m.m); expect(back.kind).toBe('slowReturn');
    for (const x of [null, 4, {}, { kind: 'nope', at: 1, badFrom: 0, badTo: 1 }, { kind: 'slowReturn' }, { kind: 'slowReturn', at: 1, badFrom: 0, badTo: 1, base: 'kick' }]) expect(momentFromBackup(x)).toBeNull();
    expect(momentFromBackup({ kind: 'slowReturn', at: 1, badFrom: 0, badTo: 1, clip: '%%%' })!.clip).toBeNull();
  });
});

it('the counter only appears when the clip shows the opening', () => {
  const shown = makeMoment('otherHandDropped', { hand: 'rear', base: 'jab', hit: 1200, m: { handMax: 15 } });
  expect(counterFor(shown)!.script.openToMs).toBeGreaterThan(500);
  expect(counterFor({ ...shown, hand: 'lead' })).toBeNull();
  expect(counterFor(makeMoment('missed'))).toBeNull();
});

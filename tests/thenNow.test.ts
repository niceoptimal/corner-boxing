// "You then and now": what is kept from a session, what is compared, and that it survives a backup.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { exportAll, parseBackup, resetAll, restoreBackup } from '../src/data/backup';
import { db, type SessionRecord } from '../src/data/db';
import { emptyMetrics } from '../src/engine/metrics';
import type { PunchEvent } from '../src/engine/types';
import { Clip } from '../src/session/review/clip';
import { reviewLog } from '../src/session/review/moments';
import { changes, facing, numbers, pairs, readyFrom, turned } from '../src/session/review/pairs';
import { SampleLog, toDrop, type PunchSample } from '../src/session/review/samples';
import { ringOf } from './reviewHelpers';

const DAY = 86_400_000;
const ring = ringOf(0, 6000);
const punch = (o: Partial<PunchEvent> = {}): PunchEvent => ({ kind: 'punch', base: 'cross', target: 'head', hand: 'rear', confidence: 0.9, tStart: 2000, tPeak: 2200, tEnd: 2700, guardReturnMs: 500, otherHandUp: true, shoulderTurnDeg: 40, hipTurnDeg: null, features: [], verdict: { status: 'clean' }, ...o });
const O = { stance: 'orthodox' as const, aspect: 0.75, now: 6000, rand: () => 0.99 };
const sample = (at: number, o: Partial<PunchSample> = {}): PunchSample => ({ at, base: 'jab', stance: 'orthodox', clip: ring.cut(1800, 3000, 0.75)!.clip, hit: 400, clean: true, of: 9, ...o });

describe('what is kept', () => {
  it('is a typical punch, not the best and not the worst', () => {
    const l = new SampleLog();
    for (const r of [210, 480, 500, 510, 520, 1300]) l.add(punch({ guardReturnMs: r }), ring, O);
    const [p] = l.picks();
    expect([480, 500, 510, 520]).toContain(p.returnMs);
    expect(p.of).toBe(6);
    expect(Clip.read(p.clip)!.durationMs).toBeGreaterThan(700);
    expect(p.hit).toBeGreaterThan(300);
  });
  it('is nothing after one or two punches, or when the camera wasn’t sure', () => {
    const l = new SampleLog();
    l.add(punch(), ring, O); l.add(punch(), ring, O);
    for (let i = 0; i < 5; i++) { l.add(punch({ base: 'jab', confidence: 0.4 }), ring, O); l.add(punch({ base: 'unclear' }), ring, O); }
    expect(l.picks()).toEqual([]);
  });
  it('stays small over the years, and never loses the very first ones', () => {
    const all = Array.from({ length: 100 }, (_, i) => ({ id: i, at: i, base: 'jab' as const, stance: 'orthodox' as const }));
    const gone = new Set(toDrop(all));
    expect(all.filter((x) => !gone.has(x.id)).map((x) => x.id)).toEqual([0, 1, 2, 95, 96, 97, 98, 99]);
    expect(toDrop(all.slice(0, 8))).toEqual([]);
  });
});

describe('what is compared', () => {
  it('needs a week in between and the same stance', () => {
    expect(pairs([sample(0), sample(6 * DAY)], 'orthodox')).toEqual([]);
    expect(readyFrom([sample(0), sample(6 * DAY)], 'orthodox')).toBe(7 * DAY);
    expect(pairs([sample(0), sample(8 * DAY)], 'southpaw')).toEqual([]);
    const [p] = pairs([sample(8 * DAY), sample(0), sample(3 * DAY)], 'orthodox');
    expect([p.then.at, p.now.at]).toEqual([0, 8 * DAY]);
  });
  it('says plainly what got better and what got worse', () => {
    const say = (a: Partial<PunchSample>, b: Partial<PunchSample>) => changes({ base: 'cross', then: sample(0, a), now: sample(9, b) });
    expect(say({ returnMs: 700 }, { returnMs: 500 })[0]).toEqual({ text: 'Your hand gets home 0.20 s sooner.', good: true });
    expect(say({ returnMs: 500 }, {})[0].good).toBe(false);
    expect(say({ turnDeg: 40 }, { turnDeg: 25 })[0]).toEqual({ text: 'Your shoulders turn 15° less.', good: false });
  });
  it('turns both the same way', () => {
    const c = Clip.read(sample(0).clip)!, w = turned(c.world(0), 0.7);
    expect(Math.atan2(w[11].z - w[12].z, w[11].x - w[12].x)).toBeCloseTo(facing(c) + 0.7, 1);
  });
  const s = (day: number, clean: number, flawed: number): SessionRecord => { const m = emptyMetrics(); m.punches.jab = { total: clean + flawed, clean, flawed, unclear: 0 }; return { date: day * DAY + 1, type: 'pads', title: 'Pads', durationSec: 60, metrics: m, notes: [] }; };
  it('adds up the first and the last weeks, never the same session twice', () => {
    const n = numbers([s(0, 25, 25), s(3, 25, 25), s(20, 9, 1), s(40, 45, 5)])!;
    expect(n.lines[0]).toMatchObject({ key: 'clean', then: 0.5, now: 0.9, better: true });
    expect([n.then.sessions, n.now.sessions]).toEqual([2, 1]);
    const short = numbers([s(0, 30, 20), s(8, 30, 20)])!;
    expect(short.then.sessions + short.now.sessions).toBe(2);
    expect(short.lines[0].better).toBeNull();
  });
  it('says nothing with too little to go on', () => {
    expect(numbers([])).toBeNull();
    expect(numbers([s(0, 5, 5), s(30, 5, 5)])).toBeNull();
    expect(numbers([s(0, 50, 5), s(2, 50, 5)])).toBeNull();
  });
});

describe('with the database', () => {
  beforeEach(resetAll);
  const store = async (date: number) => {
    const metrics = emptyMetrics(), l = reviewLog(metrics);
    for (let i = 0; i < 4; i++) l.samples.add(punch(), ring, O);
    const id = await db.sessions.add({ date, type: 'pads', title: 'Pads', durationSec: 60, metrics, notes: [] });
    await l.saved; await new Promise((r) => setTimeout(r, 20));
    return id;
  };
  it('is saved with the session, and deleted with it', async () => {
    const id = await store(1000);
    expect(await db.samples.count()).toBe(1);
    await db.sessions.delete(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(await db.samples.count()).toBe(0);
  });
  it('comes back from a backup, and damaged ones are left out', async () => {
    await store(1000);
    const text = await (await exportAll(false)).text();
    const b = parseBackup(text);
    await resetAll();
    expect(await db.samples.count()).toBe(0);
    await restoreBackup(b, 'replace');
    const [x] = await db.samples.toArray(), [ses] = await db.sessions.toArray();
    expect(x.sessionId).toBe(ses.id);
    expect(Clip.read(x.clip)).not.toBeNull();
    const o = JSON.parse(text); o.samples[0].clip = 'AAAA';
    expect(parseBackup(JSON.stringify(o)).samples).toEqual([]);
    delete o.samples;
    expect(parseBackup(JSON.stringify(o)).samples).toEqual([]);
  });
});

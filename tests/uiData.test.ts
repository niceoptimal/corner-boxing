import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { exportAll, parseBackup, restoreBackup } from '../src/data/backup';
import { db, setKV } from '../src/data/db';
import { normalizeMetrics, normalizeSession, normalizeSettings } from '../src/data/normalize';
import { finishSession, loadWeakHistory, personalBests, streak, weekStart, weekSummary, hasEvidence } from '../src/data/progress';
import { emptyMetrics } from '../src/engine/metrics';
import { emptySkillModel } from '../src/engine/skillModel';

const T = new Date(2026, 2, 4, 18).getTime(); // a Wednesday
const ses = (date: number, o: Partial<{ sec: number; jab: number; clean: number }> = {}) => {
  const m = emptyMetrics();
  if (o.jab) m.punches.jab = { total: o.jab, clean: o.clean ?? 0, flawed: o.jab - (o.clean ?? 0), unclear: 0 };
  return { date, type: 'pads' as const, title: 'Pads', durationSec: o.sec ?? 600, metrics: m, notes: [] };
};
beforeEach(async () => { await db.kv.clear(); await db.sessions.clear(); await db.recordings.clear(); });

describe('old or damaged data', () => {
  it('fills what is missing and drops what makes no sense', () => {
    expect(normalizeMetrics(undefined)).toEqual(emptyMetrics());
    const m = normalizeMetrics({ punches: { jab: { total: 5, clean: 'x' } }, combos: null, reps: { pushup: { clean: 3 } } });
    expect(m.punches.jab).toEqual({ total: 5, clean: 0, flawed: 0, unclear: 0 });
    expect(m.punches.cross.total).toBe(0);
    expect(m.reps.pushup).toEqual({ clean: 3, flawed: 0, unclear: 0 });
    expect(normalizeSession({ type: 'pads' })).toBeNull();
    expect(normalizeSession({ date: T, type: 'nonsense' })).toMatchObject({ date: T, type: 'workout', title: 'Workout' });
  });
  it('keeps valid settings from older versions and repairs the rest', () => {
    const s = normalizeSettings({ stance: 'southpaw', onboarded: true, sessionMinutes: 7, voiceRate: 99 });
    expect(s).toMatchObject({ stance: 'southpaw', onboarded: true, weeklyGoal: 3, voiceRate: 1.6 });
    expect([15, 30, 35, 40, 45]).toContain(s.sessionMinutes);
  });
});

describe('backup', () => {
  it('refuses files that are not a backup, with a message for people', () => {
    expect(() => parseBackup('{oops')).toThrow(/damaged/);
    expect(() => parseBackup('[]')).toThrow(/isn’t a Corner backup/);
    expect(() => parseBackup('{"app":"corner-fixture"}')).toThrow(/tracking check/);
    expect(() => parseBackup('{"app":"corner","version":9}')).toThrow(/newer version/);
    expect(() => parseBackup('{"app":"corner","version":1}')).toThrow(/empty/);
  });
  it('round-trips, and adding the same backup twice duplicates nothing', async () => {
    await db.sessions.bulkAdd([ses(T), ses(T + 1000)]);
    await setKV('lessons', { 'f-jab': { passed: true, date: T } });
    const b = parseBackup(await (await exportAll(false)).text());
    expect(b.sessions).toHaveLength(2);
    expect(await restoreBackup(b, 'merge')).toEqual({ sessions: 0, recordings: 0 });
    expect(await db.sessions.count()).toBe(2);
    await db.sessions.add(ses(T + 5000));
    expect((await restoreBackup(b, 'replace')).sessions).toBe(2);
    expect(await db.sessions.count()).toBe(2);
  });
  it('adding keeps current settings', async () => {
    await setKV('settings', { stance: 'southpaw' });
    await restoreBackup(parseBackup(JSON.stringify({ app: 'corner', version: 1, kv: [{ key: 'settings', value: { stance: 'orthodox' } }], sessions: [ses(T), { bad: 1 }] })), 'merge');
    expect((await db.kv.get('settings'))!.value).toEqual({ stance: 'southpaw' });
    expect(await db.sessions.count()).toBe(1);
  });
});

describe('weeks, streaks and records', () => {
  it('a week runs Monday to Sunday', () => {
    expect(new Date(weekStart(T)).getDay()).toBe(1);
    const w = weekSummary([ses(T), ses(T - 7 * 864e5, { sec: 300 })], T);
    expect(w).toMatchObject({ sessions: 1, sec: 600, prevSec: 300, prevSessions: 1 });
    expect(w.days[2]).toMatchObject({ sessions: 1, isToday: true });
  });
  it('a streak survives until the day after', () => {
    const d = [T, T - 864e5, T - 2 * 864e5];
    expect(streak(d, T + 864e5).current).toBe(3);
    expect(streak(d, T + 2 * 864e5)).toEqual({ current: 0, best: 3 });
  });
  it('a record carries the day it was first set', () => {
    const b = personalBests([ses(T + 5, { jab: 40, clean: 20 }), ses(T, { jab: 40, clean: 20 })]);
    expect(b.find((x) => x.key === 'punches')).toEqual({ key: 'punches', value: 40, date: T });
  });
});

describe('weak points', () => {
  it('need to be tested again before they count as fixed', async () => {
    expect(hasEvidence('jab:slowReturn', [emptyMetrics()], emptySkillModel())).toBe(false);
    expect(hasEvidence('jab:slowReturn', [ses(T, { jab: 10, clean: 9 }).metrics], emptySkillModel())).toBe(true);
    await setKV('weakHistory', { 'jab:slowReturn': { label: 'x', points: [{ date: T, rate: 0.5 }] } });
    const m = emptyMetrics(); m.reps.pushup = { clean: 20, flawed: 0, unclear: 0 };
    await finishSession({ ...ses(T), type: 'conditioning', metrics: m });
    expect((await loadWeakHistory())['jab:slowReturn'].resolved).toBeFalsy();
  });
});

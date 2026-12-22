// Session completion: persist, update skills/difficulty/weak points, streaks and PRs.
import { adaptLevel, type Difficulty } from '../engine/adaptive';
import { avgGuardReturn, cleanPct, emptyMetrics, overallCleanPct, totalPunches, type SessionMetrics } from '../engine/metrics';
import { findWeakPoints, updateSkills, type SkillModel, type WeakPoint } from '../engine/skillModel';
import { dataChanged, db, getKV, readKV, setKV, type SessionRecord } from './db';
import { existingLog } from '../session/review/moments';
import { isObj, normalizeLevel, normalizeMetrics, normalizeSkills } from './normalize';

export interface WeakHistory { [id: string]: { label: string; points: { date: number; rate: number }[]; resolved?: boolean } }

export const loadSkills = async () => normalizeSkills(await getKV<unknown>('skills', null));
export const loadDifficulty = async (): Promise<Difficulty> => normalizeLevel(await getKV<unknown>('difficulty', null));
export const loadWeakPoints = async (): Promise<WeakPoint[]> => {
  const w = await getKV<WeakPoint[]>('weakPoints', []);
  return Array.isArray(w) ? w.filter((x) => isObj(x) && typeof x.label === 'string') : [];
};
export const loadWeakHistory = async (): Promise<WeakHistory> => {
  const h = await getKV<WeakHistory>('weakHistory', {});
  return isObj(h) ? Object.fromEntries(Object.entries(h).filter(([, v]) => isObj(v) && Array.isArray(v.points))) as WeakHistory : {};
};

const hasPunchWork = (m: SessionMetrics) => m.head.called > 0 || m.combos.total > 0 || Object.values(m.punches).some((p) => p.clean + p.flawed > 0);

/**
 * A weak point only counts as fixed when it was actually tested again: enough judged punches of that
 * kind (or head-movement calls, or a skill rating back over the line). A week of push-ups fixes nothing.
 */
export function hasEvidence(id: string, recent: SessionMetrics[], skills: SkillModel): boolean {
  const [a, b] = id.split(':');
  if (a === 'skill') {
    if (b === 'headMovement') return recent.reduce((n, m) => n + m.head.called, 0) >= 6;
    return (skills[b as keyof SkillModel]?.rating ?? 0) >= 60;
  }
  return recent.reduce((n, m) => { const p = m.punches[a as keyof SessionMetrics['punches']]; return n + (p ? p.clean + p.flawed : 0); }, 0) >= 8;
}

/** The last 6 sessions with punch work: a timer or push-up session says nothing about technique. */
async function recentPunchWork(): Promise<SessionMetrics[]> {
  const out: SessionMetrics[] = [];
  const all = await db.sessions.orderBy('date').reverse().limit(60).toArray();
  for (const s of all) { const m = normalizeMetrics(s.metrics); if (hasPunchWork(m)) out.push(m); if (out.length >= 6) break; }
  return out;
}

/** Anything in it worth keeping, however short it was? */
export function hasContent(m: SessionMetrics): boolean {
  return totalPunches(m) > 0 || Object.keys(m.reps).length > 0 || m.combos.total > 0 || m.plankSec > 0 || m.head.called > 0 || !!existingLog(m)?.size;
}

export async function finishSession(rec: Omit<SessionRecord, 'id'>, opts: { adapt?: boolean } = {}) {
  if (!hasContent(rec.metrics) && rec.durationSec < 60) return null;
  const id = await db.sessions.add(rec as SessionRecord);
  try { await learnFrom(rec, opts.adapt !== false); } catch (e) { console.warn('session saved, but skills and level not updated', e); }
  return id;
}

/** What the session says about you. Reads strictly: if storage refuses, nothing is written over with defaults. */
async function learnFrom(rec: Omit<SessionRecord, 'id'>, adapt: boolean) {
  const skills = updateSkills(normalizeSkills(await readKV<unknown>('skills', null)), rec.metrics, rec.date);
  await setKV('skills', skills);
  if (adapt) await setKV('difficulty', adaptLevel(normalizeLevel(await readKV<unknown>('difficulty', null)), rec.metrics));
  const recent = await recentPunchWork();
  const weak = findWeakPoints(recent, skills);
  await setKV('weakPoints', weak);
  await readKV('weakHistory', null); // throws if storage refuses
  const hist = await loadWeakHistory();
  for (const w of weak) {
    const h = (hist[w.id] ??= { label: w.label, points: [] });
    h.label = w.label; h.resolved = false;
    h.points.push({ date: rec.date, rate: w.rate });
    if (h.points.length > 60) h.points.shift();
  }
  for (const [k, h] of Object.entries(hist)) {
    if (!weak.some((w) => w.id === k) && !h.resolved && hasEvidence(k, recent, skills)) h.resolved = true;
  }
  await setKV('weakHistory', hist);
}

/** Delete one session from the history. Skills and level keep what they learned from it. */
export async function deleteSession(id: number) { await db.sessions.delete(id); dataChanged(); }

const day = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Streak in days. Gassed sessions count like any other (never break a streak). */
/** Today's workout counts as done after ten minutes of it (together, if you came back). Shorter was only a start. */
export const workoutDone = (s: Pick<SessionRecord, 'type' | 'date' | 'durationSec'>[], now = Date.now()) =>
  s.reduce((n, x) => n + (x.type === 'workout' && sameDay(x.date, now) ? x.durationSec : 0), 0) >= 600;

export function streak(dates: number[], now = Date.now()): { current: number; best: number } {
  const days = [...new Set(dates.map(day))].sort((a, b) => a - b);
  let best = 0, run = 0, prev = -Infinity;
  for (const d of days) { run = d - prev <= 86_400_000 * 1.5 ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  const today = day(now);
  const last = days[days.length - 1];
  const current = last !== undefined && today - last <= 86_400_000 * 1.5 ? run : 0;
  return { current, best };
}

export interface Records { mostPunches: number; bestClean: number | null; fastestReturn: number | null; mostPushups: number; longestPlank: number; mostJumps: number; bestCombo: number | null }

export function personalRecords(sessions: SessionRecord[]): Records {
  const r: Records = { mostPunches: 0, bestClean: null, fastestReturn: null, mostPushups: 0, longestPlank: 0, mostJumps: 0, bestCombo: null };
  for (const s of sessions) {
    const m = s.metrics;
    r.mostPunches = Math.max(r.mostPunches, totalPunches(m));
    const c = overallCleanPct(m);
    if (c !== null && totalPunches(m) >= 30) r.bestClean = Math.max(r.bestClean ?? 0, c);
    const g = avgGuardReturn(m);
    if (g !== null && m.guardReturnN >= 20) r.fastestReturn = Math.min(r.fastestReturn ?? Infinity, g);
    r.mostPushups = Math.max(r.mostPushups, m.reps.pushup?.clean ?? 0);
    r.longestPlank = Math.max(r.longestPlank, m.plankSec);
    r.mostJumps = Math.max(r.mostJumps, m.reps.jumpRope?.clean ?? 0);
    if (m.combos.total >= 10) r.bestCombo = Math.max(r.bestCombo ?? 0, m.combos.clean / m.combos.total);
  }
  return r;
}

export type RecordKey = 'punches' | 'clean' | 'return' | 'combo' | 'pushups' | 'plank' | 'jumps';
export interface PersonalBest { key: RecordKey; value: number; date: number }

/** Every record that exists, with the day it was first set (same rules as personalRecords). */
export function personalBests(sessions: SessionRecord[]): PersonalBest[] {
  const best = new Map<RecordKey, PersonalBest>();
  const offer = (key: RecordKey, value: number | null | undefined, date: number, lower = false) => {
    if (!value) return;
    const b = best.get(key);
    if (!b || (lower ? value < b.value : value > b.value)) best.set(key, { key, value, date });
  };
  for (const s of [...sessions].sort((a, b) => a.date - b.date)) {
    const m = s.metrics, tp = totalPunches(m);
    offer('punches', tp, s.date);
    if (tp >= 30) offer('clean', overallCleanPct(m), s.date);
    if (m.guardReturnN >= 20) offer('return', avgGuardReturn(m), s.date, true);
    if (m.combos.total >= 10) offer('combo', m.combos.clean / m.combos.total, s.date);
    offer('pushups', m.reps.pushup?.clean, s.date);
    offer('plank', m.plankSec, s.date);
    offer('jumps', m.reps.jumpRope?.clean, s.date);
  }
  return [...best.values()];
}

// ---------- Weeks ----------

/** Monday 00:00 of the week containing t, in local time (safe across clock changes). */
export function weekStart(t: number): number {
  const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
export function addDays(t: number, n: number): number { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }
export const sameDay = (a: number, b: number) => day(a) === day(b);

export interface WeekSummary {
  start: number;
  /** Monday..Sunday */
  days: { date: number; sessions: number; sec: number; isToday: boolean; isFuture: boolean }[];
  sessions: number; sec: number; punches: number; prevSec: number; prevSessions: number;
}

export function weekSummary(sessions: SessionRecord[], now = Date.now()): WeekSummary {
  const start = weekStart(now), end = addDays(start, 7), prev = addDays(start, -7), today = day(now);
  const days = Array.from({ length: 7 }, (_, i) => { const date = addDays(start, i); return { date, sessions: 0, sec: 0, isToday: date === today, isFuture: date > today }; });
  const out: WeekSummary = { start, days, sessions: 0, sec: 0, punches: 0, prevSec: 0, prevSessions: 0 };
  for (const s of sessions) {
    if (s.date >= start && s.date < end) {
      out.sessions++; out.sec += s.durationSec; out.punches += totalPunches(s.metrics);
      const d = days.find((x) => x.date === day(s.date));
      if (d) { d.sessions++; d.sec += s.durationSec; }
    } else if (s.date >= prev && s.date < start) { out.prevSessions++; out.prevSec += s.durationSec; }
  }
  return out;
}

export { cleanPct, emptyMetrics };

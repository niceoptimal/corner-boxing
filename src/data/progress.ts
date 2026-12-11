// Session completion: persist, update skills/difficulty/weak points, streaks and PRs.
import { adaptLevel, type Difficulty } from '../engine/adaptive';
import { avgGuardReturn, cleanPct, emptyMetrics, overallCleanPct, totalPunches } from '../engine/metrics';
import { emptySkillModel, findWeakPoints, updateSkills, type SkillModel, type WeakPoint } from '../engine/skillModel';
import { db, getKV, setKV, type SessionRecord } from './db';

export interface WeakHistory { [id: string]: { label: string; points: { date: number; rate: number }[]; resolved?: boolean } }

export const loadSkills = () => getKV<SkillModel>('skills', emptySkillModel());
export const loadDifficulty = () => getKV<Difficulty>('difficulty', { level: 5 });
export const loadWeakPoints = () => getKV<WeakPoint[]>('weakPoints', []);
export const loadWeakHistory = () => getKV<WeakHistory>('weakHistory', {});

export async function finishSession(rec: Omit<SessionRecord, 'id'>, opts: { adapt?: boolean } = {}) {
  const hasData = totalPunches(rec.metrics) > 0 || Object.keys(rec.metrics.reps).length > 0 || rec.metrics.combos.total > 0 || rec.metrics.plankSec > 0;
  if (!hasData && rec.durationSec < 60) return null;
  const id = await db.sessions.add(rec as SessionRecord);
  const skills = updateSkills(await loadSkills(), rec.metrics, rec.date);
  await setKV('skills', skills);
  if (opts.adapt !== false) await setKV('difficulty', adaptLevel(await loadDifficulty(), rec.metrics));
  const recent = (await db.sessions.orderBy('date').reverse().limit(6).toArray()).map((s) => s.metrics);
  const weak = findWeakPoints(recent, skills);
  await setKV('weakPoints', weak);
  const hist = await loadWeakHistory();
  for (const w of weak) {
    const h = (hist[w.id] ??= { label: w.label, points: [] });
    h.label = w.label; h.resolved = false;
    h.points.push({ date: rec.date, rate: w.rate });
    if (h.points.length > 60) h.points.shift();
  }
  for (const [k, h] of Object.entries(hist)) if (!weak.some((w) => w.id === k) && !h.resolved) { h.resolved = true; h.points.push({ date: rec.date, rate: 0 }); }
  await setKV('weakHistory', hist);
  return id;
}

const day = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Streak in days. Gassed sessions count like any other (never break a streak). */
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

export { cleanPct, emptyMetrics };

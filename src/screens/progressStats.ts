// The numbers behind the Progress screen. Pure, so they can be tested.
import { avgGuardReturn, cleanPct, overallCleanPct, totalPunches } from '../engine/metrics';
import { PUNCH_NAME } from '../engine/punchDetector';
import type { PunchBase } from '../engine/types';
import type { SessionRecord } from '../data/db';
import { addDays, weekStart } from '../data/progress';
import type { Bar, Point } from '../ui/charts';

export type Range = '4w' | '3m' | 'all';
export function inRange(s: SessionRecord[], range: Range, now = Date.now()): SessionRecord[] {
  if (range === 'all') return s;
  const from = range === '4w' ? addDays(weekStart(now), -21) : addDays(weekStart(now), -84);
  return s.filter((x) => x.date >= from);
}

const short = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** Too many sessions for a phone-width line: average neighbours together, so every point stays touchable. */
export function thin(p: (Point & { date: number })[], max = 30): Point[] {
  if (p.length <= max) return p;
  const out: Point[] = [], size = p.length / max;
  for (let i = 0; i < max; i++) {
    const g = p.slice(Math.round(i * size), Math.round((i + 1) * size));
    if (!g.length) continue;
    const a = g[0], b = g[g.length - 1];
    out.push({ x: a.x, y: g.reduce((n, q) => n + q.y, 0) / g.length, label: g.length === 1 ? a.label : `${short(a.date)}${short(a.date) === short(b.date) ? '' : ` – ${short(b.date)}`} · average of ${g.length}` });
  }
  return out;
}

/** Clean % per session; a session counts once it has enough graded punches to mean something. */
export function cleanPoints(s: SessionRecord[], punch: PunchBase | 'all'): Point[] {
  const min = punch === 'all' ? 10 : 5;
  return thin(s.flatMap((x) => {
    const st = punch === 'all' ? null : x.metrics.punches[punch];
    const judged = st ? st.clean + st.flawed : Object.values(x.metrics.punches).reduce((a, q) => a + q.clean + q.flawed, 0);
    const v = st ? cleanPct(st) : overallCleanPct(x.metrics);
    return v === null || judged < min ? [] : [{ x: x.date, date: x.date, y: v * 100, label: `${short(x.date)} · ${x.title}` }];
  }));
}

export function returnPoints(s: SessionRecord[]): Point[] {
  return thin(s.flatMap((x) => {
    const v = avgGuardReturn(x.metrics);
    return v === null || x.metrics.guardReturnN < 5 ? [] : [{ x: x.date, date: x.date, y: v / 1000, label: `${short(x.date)} · ${x.title}` }];
  }));
}

/** Change across the points: average of the last third minus the first third. Null with fewer than 3. */
export function trend(p: { y: number }[]): number | null {
  if (p.length < 3) return null;
  const k = Math.max(1, Math.floor(p.length / 3));
  const avg = (a: { y: number }[]) => a.reduce((n, q) => n + q.y, 0) / a.length;
  return avg(p.slice(-k)) - avg(p.slice(0, k));
}

/** One bar per week, oldest first, with empty weeks kept (a gap is information). */
export function weekBars(s: SessionRecord[], value: (x: SessionRecord) => number, range: Range, now = Date.now()): Bar[] {
  const end = weekStart(now);
  let n = range === '4w' ? 4 : 13;
  if (range === 'all' && s.length) n = Math.max(4, Math.min(26, Math.round((end - weekStart(s[0].date)) / (7 * 86_400_000)) + 1));
  const bars = Array.from({ length: n }, (_, i) => { const start = addDays(end, -7 * (n - 1 - i)); return { start, stop: addDays(start, 7), value: 0 }; });
  for (const x of s) { const b = bars.find((q) => x.date >= q.start && x.date < q.stop); if (b) b.value += value(x); }
  const every = n <= 5 ? 1 : Math.ceil(n / 4);
  return bars.map((b, i) => ({ value: b.value, label: i === n - 1 ? 'This week' : i === n - 2 ? 'Last week' : `Week of ${short(b.start)}`, tick: (n - 1 - i) % every === 0 ? (i === n - 1 ? 'Now' : short(b.start)) : '' }));
}

export const cleanReps = (x: SessionRecord) => Object.entries(x.metrics.reps).reduce((a, [id, r]) => a + (id === 'jumpRope' ? 0 : r?.clean ?? 0), 0);
export const punches = (x: SessionRecord) => totalPunches(x.metrics);
export const PUNCH_LABEL = (k: PunchBase) => { const n = PUNCH_NAME[k]; return n.charAt(0).toUpperCase() + n.slice(1); };

export interface Month { key: string; label: string; items: SessionRecord[] }
export function byMonth(newestFirst: SessionRecord[]): Month[] {
  const out: Month[] = [];
  for (const s of newestFirst) {
    const d = new Date(s.date), key = `${d.getFullYear()}-${d.getMonth()}`;
    if (out[out.length - 1]?.key !== key) out.push({ key, label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), items: [] });
    out[out.length - 1].items.push(s);
  }
  return out;
}

/** The weak point without its numbers: they change, the name doesn't. */
export const weakName = (id: string, label: string) => (id === 'skill:headMovement' ? 'Slips and rolls' : label.replace(/ \(\d+% of the time\)$/, '').replace(/ rated \d+\/100$/, ''));
/** "Goes wrong 40% of the time", or "Rated 45 out of 100" for whole skills. */
export function weakNow(id: string, rate: number): string {
  if (id === 'skill:headMovement') return `Missed ${Math.round(rate * 100)}% of the calls`;
  return id.startsWith('skill:') ? `Rated ${Math.round((1 - rate) * 100)} out of 100` : `Goes wrong ${Math.round(rate * 100)}% of the time`;
}
export const weakShort = (id: string, rate: number) => (id.startsWith('skill:') && id !== 'skill:headMovement' ? String(Math.round((1 - rate) * 100)) : `${Math.round(rate * 100)}%`);

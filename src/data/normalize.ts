// Makes anything read from storage or a backup file safe to use: older versions of the app saved
// fewer fields, and a backup file can be edited or damaged. Missing numbers become 0, missing
// sections become empty, and what can't be understood is dropped instead of crashing a screen.
import { emptyMetrics, type PunchStat, type SessionMetrics } from '../engine/metrics';
import { emptySkillModel, SKILL_KEYS, type SkillModel } from '../engine/skillModel';
import type { PunchBase } from '../engine/types';
import type { Verdict } from '../session/cornerMan';
import type { SessionRecord, SessionType } from './db';
import { DEFAULT_SETTINGS, type Settings } from './settings';

type Obj = Record<string, unknown>;
export const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown, fallback = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
const pos = (x: unknown) => Math.max(0, num(x));

function punchStat(x: unknown): PunchStat {
  const o = isObj(x) ? x : {};
  return { total: pos(o.total), clean: pos(o.clean), flawed: pos(o.flawed), unclear: pos(o.unclear) };
}

export function normalizeMetrics(x: unknown): SessionMetrics {
  const out = emptyMetrics();
  if (!isObj(x)) return out;
  const punches = isObj(x.punches) ? x.punches : {};
  for (const k of Object.keys(out.punches) as PunchBase[]) out.punches[k] = punchStat(punches[k]);
  out.body = punchStat(x.body);
  if (isObj(x.flaws)) for (const [k, v] of Object.entries(x.flaws)) if (pos(v)) out.flaws[k] = pos(v);
  for (const k of ['unclearPunches', 'guardReturnSumMs', 'guardReturnN', 'guardDrops', 'activeMs', 'plankSec', 'rounds', 'stanceOkFrames', 'stanceFrames'] as const) out[k] = pos(x[k]);
  if (isObj(x.combos)) out.combos = { total: pos(x.combos.total), clean: pos(x.combos.clean) };
  if (isObj(x.head)) out.head = { called: pos(x.head.called), success: pos(x.head.success) };
  if (isObj(x.reps)) for (const [k, v] of Object.entries(x.reps)) if (isObj(v)) out.reps[k as keyof SessionMetrics['reps']] = { clean: pos(v.clean), flawed: pos(v.flawed), unclear: pos(v.unclear) };
  if (Array.isArray(x.gassed)) out.gassed = x.gassed.filter(isObj).map((g) => ({ block: String(g.block ?? ''), at: String(g.at ?? ''), t: num(g.t) }));
  return out;
}

const VERDICTS: Verdict[] = ['first', 'better', 'same', 'worse', 'unclear'];
const TYPES: SessionType[] = ['workout', 'pads', 'shadow', 'drill', 'conditioning', 'lesson', 'timer', 'placement', 'calibration'];
const TYPE_TITLE: Record<SessionType, string> = {
  workout: 'Workout', pads: 'Virtual pads', shadow: 'Shadowboxing', drill: 'Drill', conditioning: 'Conditioning', lesson: 'Lesson', timer: 'Round timer', placement: 'Placement test', calibration: 'Calibration',
};

/** A usable session, or null if the record has no valid date (nothing sensible can be shown). */
export function normalizeSession(x: unknown): SessionRecord | null {
  if (!isObj(x)) return null;
  const date = typeof x.date === 'string' ? Date.parse(x.date) : num(x.date, NaN);
  if (!Number.isFinite(date) || date <= 0 || date > 8.64e15) return null;
  const type = TYPES.includes(x.type as SessionType) ? (x.type as SessionType) : 'workout';
  const s: SessionRecord = {
    date, type, title: typeof x.title === 'string' && x.title.trim() ? x.title : TYPE_TITLE[type],
    durationSec: pos(x.durationSec), metrics: normalizeMetrics(x.metrics),
    notes: Array.isArray(x.notes) ? x.notes.filter((n): n is string => typeof n === 'string') : [],
  };
  const corner = Array.isArray(x.corner) ? x.corner.filter(isObj).filter((n) => typeof n.title === 'string' && VERDICTS.includes(n.verdict as Verdict)) : [];
  if (corner.length) s.corner = corner.map((n) => ({ block: String(n.block ?? ''), round: pos(n.round), title: n.title as string, n: pos(n.n), verdict: n.verdict as Verdict }));
  if (typeof x.id === 'number') s.id = x.id;
  if (typeof x.level === 'number' && Number.isFinite(x.level)) s.level = x.level;
  return s;
}

/** Saved settings on top of the defaults; values that aren't valid options fall back. Unknown keys are kept. */
export function normalizeSettings(x: unknown): Settings {
  const o = isObj(x) ? x : {};
  const s = { ...DEFAULT_SETTINGS, ...o } as Settings;
  const oneOf = <K extends keyof Settings>(k: K, allowed: readonly Settings[K][]) => { if (!allowed.includes(s[k])) s[k] = DEFAULT_SETTINGS[k]; };
  oneOf('stance', ['orthodox', 'southpaw']);
  oneOf('verbosity', ['minimal', 'normal', 'chatty']);
  oneOf('callStyle', ['numbers', 'names']);
  oneOf('units', ['metric', 'imperial']);
  oneOf('model', ['lite', 'full']);
  oneOf('sessionMinutes', [15, 30, 35, 40, 45]);
  for (const k of ['voice', 'showCombos', 'overlay', 'sfx', 'debug', 'recordDrills', 'onboarded', 'learnStyle'] as const) oneOf(k, [true, false]);
  s.voiceRate = Math.max(0.8, Math.min(1.6, num(s.voiceRate, DEFAULT_SETTINGS.voiceRate)));
  s.weeklyGoal = Math.max(1, Math.min(7, Math.round(num(s.weeklyGoal, DEFAULT_SETTINGS.weeklyGoal))));
  return s;
}

/** Every skill present, whatever version saved the model. */
export function normalizeSkills(x: unknown): SkillModel {
  const out = emptySkillModel();
  if (!isObj(x)) return out;
  for (const k of SKILL_KEYS) {
    const s = x[k];
    if (!isObj(s)) continue;
    out[k] = {
      rating: Math.max(0, Math.min(100, num(s.rating, 50))), n: pos(s.n),
      history: Array.isArray(s.history) ? s.history.filter(isObj).map((h) => ({ date: num(h.date), rating: num(h.rating, 50) })) : [],
    };
  }
  return out;
}

/** Where somebody starts who skipped the placement test: short combos, and it rises quickly if that's too easy. */
export const START_LEVEL = 3;
export const normalizeLevel = (x: unknown): { level: number } => ({ level: Math.max(1, Math.min(10, num(isObj(x) ? x.level : undefined, START_LEVEL))) });

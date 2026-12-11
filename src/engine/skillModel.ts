// Per-technique skill model + weak-point detection.
import { cleanPct, mergeMetrics, emptyMetrics, type SessionMetrics } from './metrics';
import { PUNCH_NAME } from './punchDetector';
import type { FlawCode, PunchBase } from './types';

export type SkillKey = PunchBase | 'body' | 'guard' | 'headMovement' | 'footwork' | 'conditioning';
export const SKILL_KEYS: SkillKey[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut', 'body', 'guard', 'headMovement', 'footwork', 'conditioning'];
export const SKILL_LABEL: Record<SkillKey, string> = {
  jab: 'Jab', cross: 'Cross', leadHook: 'Lead hook', rearHook: 'Rear hook', leadUppercut: 'Lead uppercut', rearUppercut: 'Rear uppercut',
  body: 'Body shots', guard: 'Guard discipline', headMovement: 'Head movement', footwork: 'Footwork / stance', conditioning: 'Conditioning',
};

export interface Skill { rating: number; n: number; history: { date: number; rating: number }[] }
export type SkillModel = Record<SkillKey, Skill>;

export function emptySkillModel(start = 50): SkillModel {
  return Object.fromEntries(SKILL_KEYS.map((k) => [k, { rating: start, n: 0, history: [] }])) as unknown as SkillModel;
}

/** Observed score 0..100 and weight 0..1 for each skill from one session. */
export function observe(m: SessionMetrics, guardReturnTargetMs = 600): Partial<Record<SkillKey, { score: number; w: number }>> {
  const out: Partial<Record<SkillKey, { score: number; w: number }>> = {};
  for (const k of Object.keys(m.punches) as PunchBase[]) {
    const s = m.punches[k];
    const c = cleanPct(s);
    if (c !== null) out[k] = { score: c * 100, w: Math.min(1, (s.clean + s.flawed) / 20) };
  }
  const bc = cleanPct(m.body);
  if (bc !== null) out.body = { score: bc * 100, w: Math.min(1, (m.body.clean + m.body.flawed) / 12) };
  const judged = Object.values(m.punches).reduce((a, s) => a + s.clean + s.flawed, 0);
  if (judged >= 5) {
    const guardFlaws = Object.entries(m.flaws).filter(([k]) => /otherHandDropped|noReturn|slowReturn/.test(k)).reduce((a, [, v]) => a + v, 0);
    const avgRet = m.guardReturnN ? m.guardReturnSumMs / m.guardReturnN : guardReturnTargetMs;
    const retScore = Math.max(0, Math.min(1, 1.5 - avgRet / guardReturnTargetMs));
    out.guard = { score: (0.7 * (1 - guardFlaws / judged) + 0.3 * retScore) * 100, w: Math.min(1, judged / 30) };
  }
  if (m.head.called >= 3) out.headMovement = { score: (m.head.success / m.head.called) * 100, w: Math.min(1, m.head.called / 12) };
  if (m.stanceFrames > 300) out.footwork = { score: (m.stanceOkFrames / m.stanceFrames) * 100, w: 0.6 };
  const reps = Object.values(m.reps);
  const cl = reps.reduce((a, r) => a + r!.clean, 0), fl = reps.reduce((a, r) => a + r!.flawed, 0);
  if (cl + fl >= 10 || m.plankSec > 30) {
    const formScore = cl + fl ? cl / (cl + fl) : 0.7;
    const gassedPenalty = Math.min(0.3, m.gassed.length * 0.1);
    out.conditioning = { score: Math.max(0, formScore - gassedPenalty) * 100, w: 0.7 };
  }
  return out;
}

export function updateSkills(model: SkillModel, m: SessionMetrics, date = Date.now(), alpha = 0.35): SkillModel {
  const next = structuredClone(model);
  const obs = observe(m);
  for (const [k, o] of Object.entries(obs) as [SkillKey, { score: number; w: number }][]) {
    const s = next[k];
    // Learn faster while we know little about this skill.
    const a = alpha * o.w * (s.n < 3 ? 1.6 : 1);
    s.rating = Math.round((s.rating + a * (o.score - s.rating)) * 10) / 10;
    s.n++;
    s.history.push({ date, rating: s.rating });
    if (s.history.length > 120) s.history.shift();
  }
  return next;
}

const FLAW_TEXT: Partial<Record<FlawCode, (p: string) => string>> = {
  otherHandDropped: (p) => `other hand drops on the ${p}`,
  noReturn: (p) => `${p} doesn’t come back to the chin`,
  slowReturn: (p) => `${p} is slow back to the chin`,
  noRotation: (p) => `no shoulder turn on the ${p}`,
  chinUp: (p) => `chin lifts on the ${p}`,
};

export interface WeakPoint {
  id: string; // stable key, e.g. "jab:otherHandDropped" or "skill:headMovement"
  label: string;
  rate: number; // 0..1 failure rate (or 1 - rating/100 for skills)
  attempts: number;
  skill: SkillKey;
  code?: FlawCode;
  base?: PunchBase;
}

/** Find weak points from recent sessions' metrics (most recent last). */
export function findWeakPoints(recent: SessionMetrics[], model: SkillModel, minAttempts = 8): WeakPoint[] {
  const agg = recent.reduce(mergeMetrics, emptyMetrics());
  const out: WeakPoint[] = [];
  for (const [key, count] of Object.entries(agg.flaws)) {
    const [base, code] = key.split(':') as [PunchBase, FlawCode];
    const st = agg.punches[base];
    if (!st) continue;
    const attempts = st.clean + st.flawed;
    if (attempts < minAttempts) continue;
    const rate = count / attempts;
    if (rate < 0.15) continue;
    const name = PUNCH_NAME[base];
    const text = FLAW_TEXT[code]?.(name) ?? `${name}: ${code}`;
    out.push({ id: key, label: `${capital(text)} in ${Math.round(rate * 100)}% of ${name}s`, rate, attempts, skill: base, code, base });
  }
  if (agg.head.called >= 6) {
    const fail = 1 - agg.head.success / agg.head.called;
    if (fail > 0.3) out.push({ id: 'skill:headMovement', label: `Missing ${Math.round(fail * 100)}% of slips/rolls`, rate: fail, attempts: agg.head.called, skill: 'headMovement' });
  }
  for (const k of ['guard', 'footwork', 'conditioning', 'body'] as SkillKey[]) {
    const s = model[k];
    if (s.n >= 2 && s.rating < 60 && !out.some((w) => w.skill === k))
      out.push({ id: `skill:${k}`, label: `${SKILL_LABEL[k]} rated ${Math.round(s.rating)}/100`, rate: 1 - s.rating / 100, attempts: s.n, skill: k });
  }
  return out.sort((a, b) => b.rate * Math.sqrt(b.attempts) - a.rate * Math.sqrt(a.attempts));
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

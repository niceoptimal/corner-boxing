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
    const s = (next[k] ??= { rating: 50, n: 0, history: [] }); // saved by an older version
    // Learn faster while we know little about this skill.
    const a = alpha * o.w * (s.n < 3 ? 1.6 : 1);
    s.rating = Math.round((s.rating + a * (o.score - s.rating)) * 10) / 10;
    if (o.w >= 0.2) s.n++; // a handful of reps isn't a session's worth of evidence
    s.history.push({ date, rating: s.rating });
    if (s.history.length > 120) s.history.shift();
  }
  return next;
}

const FLAW_TEXT: Partial<Record<FlawCode, string>> = {
  otherHandDropped: 'other hand drops',
  noReturn: 'doesn’t come back to guard',
  slowReturn: 'slow back to guard',
  noRotation: 'no shoulder turn',
  chinUp: 'chin lifts',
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
    const text = FLAW_TEXT[code] ?? code;
    out.push({ id: key, label: `${capital(name)}: ${text} (${Math.round(rate * 100)}% of the time)`, rate, attempts, skill: base, code, base });
  }
  if (agg.head.called >= 6) {
    const fail = 1 - agg.head.success / agg.head.called;
    if (fail > 0.3) out.push({ id: 'skill:headMovement', label: `Missing ${Math.round(fail * 100)}% of slips/rolls`, rate: fail, attempts: agg.head.called, skill: 'headMovement' });
  }
  for (const k of ['guard', 'footwork', 'conditioning', 'body'] as SkillKey[]) {
    const s = model[k];
    if (s && s.n >= 2 && s.rating < 60 && !out.some((w) => w.skill === k))
      out.push({ id: `skill:${k}`, label: `${SKILL_LABEL[k]} rated ${Math.round(s.rating)}/100`, rate: 1 - s.rating / 100, attempts: s.n, skill: k });
  }
  return out.sort((a, b) => b.rate * Math.sqrt(b.attempts) - a.rate * Math.sqrt(a.attempts));
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface Focus { title: string; detail: string; tone: 'fix' | 'push' | 'data' }

const FOCUS_FIX: Partial<Record<FlawCode, { title: string; how: string }>> = {
  otherHandDropped: { title: 'Keep the other hand home', how: 'Press that glove to your cheekbone before you throw, and leave it there.' },
  noReturn: { title: 'Bring it all the way back', how: 'Finish every punch at your chin, not at your chest.' },
  slowReturn: { title: 'Snap it home faster', how: 'Pull the hand back as hard as you throw it.' },
  noRotation: { title: 'Turn your shoulders', how: 'Let the back hip start the punch and the shoulder follow.' },
  chinUp: { title: 'Tuck your chin', how: 'Look at the target from under your eyebrows.' },
};

/** The one thing to work on next, from what this session actually showed. Honest about thin data. */
export function nextFocus(m: SessionMetrics): Focus {
  const judged = Object.values(m.punches).reduce((a, s) => a + s.clean + s.flawed, 0);
  const c: { score: number; f: Focus }[] = [];
  for (const [key, count] of Object.entries(m.flaws)) {
    const [base, code] = key.split(':') as [PunchBase, FlawCode];
    const st = m.punches[base], fix = FOCUS_FIX[code];
    if (!st || !fix) continue;
    const n = st.clean + st.flawed, rate = count / Math.max(1, n);
    if (n < 5 || count < 2 || rate < 0.15) continue;
    c.push({ score: rate * Math.sqrt(n), f: { tone: 'fix', title: fix.title, detail: `${count} of your ${n} ${PUNCH_NAME[base]} attempts: ${FLAW_TEXT[code]}. ${fix.how}` } });
  }
  const min = m.activeMs / 60_000;
  if (min >= 1 && m.guardDrops / min >= 1.5)
    c.push({ score: Math.min(3, m.guardDrops / min), f: { tone: 'fix', title: 'Hands up between punches', detail: `Your guard dropped ${m.guardDrops} times, about ${Math.round(m.guardDrops / min)} a minute. Rest your hands at your cheeks, not at your chest.` } });
  if (m.head.called >= 4) {
    const miss = m.head.called - m.head.success, rate = miss / m.head.called;
    if (rate > 0.3) c.push({ score: rate * Math.sqrt(m.head.called), f: { tone: 'fix', title: 'Move your head sooner', detail: `You got caught on ${miss} of ${m.head.called}. Watch his shoulders, and move on the twitch instead of the punch.` } });
  }
  for (const r of Object.values(m.reps)) {
    const n = r!.clean + r!.flawed;
    if (n >= 6 && r!.flawed / n > 0.25) c.push({ score: (r!.flawed / n) * Math.sqrt(n), f: { tone: 'fix', title: 'Slower, fuller reps', detail: `${r!.flawed} of ${n} reps didn’t count. Take one more second on each and hit full range.` } });
  }
  if (c.length) return c.sort((a, b) => b.score - a.score)[0].f;
  if (m.combos.total >= 5 && m.combos.clean / m.combos.total < 0.6)
    return { tone: 'fix', title: 'Throw the whole combo', detail: `${m.combos.clean} of ${m.combos.total} combos were clean. Start as the first ring closes, then throw it through at your own speed. He follows you.` };
  if (judged < 10 && m.unclearPunches > judged)
    return { tone: 'data', title: 'Help me see you', detail: 'Most punches were too unclear to grade. Put a light in front of you, and stand so your head and hips are in the picture.' };
  if (judged >= 20) return { tone: 'push', title: 'Add a round', detail: 'No single mistake stood out today. Do one more round next time and keep the same form when you’re tired.' };
  const reps = Object.values(m.reps).reduce((a, r) => a + r!.clean, 0);
  if (reps >= 10 || m.plankSec >= 20) return { tone: 'push', title: 'Add a few reps', detail: 'Your form held up. Go up by two or three reps next time.' };
  // a whole one-minute round is no half round: what's missing is punches
  if (m.activeMs >= 50_000) return { tone: 'data', title: 'Throw a few more', detail: judged ? `I saw ${judged} punch${judged === 1 ? '' : 'es'} well enough to grade. From about 20 I can tell you what to work on.` : 'I didn’t see any punches well enough to grade. From about 20 I can tell you what to work on.' };
  return { tone: 'data', title: 'Give me a full round', detail: 'That was too short to judge anything fairly. One full round is enough for a proper read.' };
}

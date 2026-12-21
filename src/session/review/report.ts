// What the session runners see, turned into mistakes to record. Pure.
import type { FrameFeatures } from '../../engine/features';
import type { FormState } from '../../engine/formChecks';
import { HEAD_THRESHOLDS, type HeadOffset } from '../../engine/headMovement';
import type { ComboToken } from '../../engine/combos';
import type { AttackCue, MittCue } from '../../engine/padBot';
import type { ComboResult } from '../../engine/padSession';
import type { ExerciseId } from '../../engine/repCounters';
import type { Tracker, TrackerOutput } from '../../engine/tracker';
import type { CalibrationProfile, HandRole, PunchEvent, RepVerdict } from '../../engine/types';
import { punchMistake, type Mistake, type MistakeKind } from './moments';

type PunchToken = Extract<ComboToken, { kind: 'punch' }>;
type Limits = Pick<Tracker, 'punch' | 'thresholds' | 'opts'>;
const handMax = (tr: Limits, ff: FrameFeatures | null, h: HandRole) => (ff ? tr.punch.guardThreshold(h) * ff.sw * 100 : undefined);
const other = (h: HandRole): HandRole => (h === 'lead' ? 'rear' : 'lead');
/** Stored notation (as written in combos.ts); analyse.ts turns it into words. */
export const calledAs = (t: PunchToken) => `${t.num}${t.target === 'body' ? 'B' : ''}`;

/** A judged punch, or null if it was fine (or not clear enough to say). */
export function fromPunch(ev: PunchEvent, out: Pick<TrackerOutput, 'ff'>, tr: Limits, round?: number): Mistake | null {
  const h = ev.verdict.code === 'otherHandDropped' ? other(ev.hand) : ev.hand;
  const x = punchMistake(ev, { returnMax: tr.thresholds.guardReturnMs, turnMin: tr.thresholds.minShoulderTurn, handMaxCm: handMax(tr, out.ff, h) }, { round });
  const c = tr.opts.calib;
  if (x?.kind === 'chinUp' && c && out.ff) x.m = { ...x.m, chinLim: (c.headPitch - 0.12) * out.ff.sw };
  return x;
}

/** The guard alarm: the hands have been down for a while without a punch. */
export function fromGuard(out: Pick<TrackerOutput, 't' | 'ff' | 'form'>, tr: Limits, round?: number): Mistake {
  const lead = out.form ? !out.form.leadUp : true, rear = out.form ? !out.form.rearUp : true;
  const hand: HandRole | undefined = lead && !rear ? 'lead' : rear && !lead ? 'rear' : undefined;
  const a = handMax(tr, out.ff, 'lead'), b = handMax(tr, out.ff, 'rear');
  const max = hand === 'lead' ? a : hand === 'rear' ? b : a && b ? Math.max(a, b) : undefined;
  return { kind: 'guardDrop', t: out.t - 400, until: out.t, hand, round, m: max ? { handMax: Math.round(max) } : {}, confidence: 0.85 };
}

/** A called punch that went wrong. The flaw of a punch that landed comes from the punch itself (fromPunch). */
export function fromMitt(c: MittCue, ev: PunchEvent | undefined, combo: object, now: number, round?: number): Mistake | null {
  const called = calledAs(c.token);
  if (c.grade === 'miss') {
    if (c.wrongHandAt) return { kind: 'wrongHand', t: c.wrongHandAt - 150, until: c.wrongHandAt + 150, hitT: c.wrongHandAt, hand: other(c.hand), called, round, confidence: 0.8 };
    return { kind: 'missed', t: c.at - 200, until: Math.max(c.at + 300, Math.min(now, c.at + 900)), called, round, combo, confidence: 0.5 };
  }
  if (c.grade !== 'wrong' || !ev || ev.base === 'unclear') return null;
  return { kind: ev.base === c.token.base ? 'wrongLevel' : 'wrongPunch', t: ev.tPeak - 150, until: ev.tPeak + 150, hitT: ev.tPeak, hand: ev.hand, base: ev.base, thrown: ev.base, called, round, punchId: ev.id, confidence: ev.confidence, features: ev.features };
}

/** A punch that got through, or a feint that worked. */
export function fromAttack(a: AttackCue, head: HeadOffset | null, round?: number): Mistake | null {
  const base = { attack: a.attack, tell: a.tell, move: a.move, round, confidence: 0.85, lead: 1.1 };
  if (a.grade === 'bit') return { ...base, kind: 'feint', t: a.at - 100, until: a.at + 300 };
  if (a.grade !== 'tagged') return null;
  if (a.move) return { ...base, kind: 'wrongDodge', t: a.tellAt, until: a.at };
  const T = HEAD_THRESHOLDS;
  const off = head && Math.max(Math.abs(head.latRel) / T.slipRel, Math.abs(head.lat) / T.slipAbs, head.drop / T.duck);
  return { ...base, kind: 'tagged', t: a.tellAt, until: a.at, m: off === null ? {} : { offLine: Math.round(Math.max(0, Math.min(1, off)) * 100) } };
}

/** A drill attempt that ended with the wrong punch or without one. `ev` = the last punch that was fed in. */
export function fromMatch(r: ComboResult, ev: PunchEvent | null, now: number, combo: object): Mistake | null {
  const i = r.hits.findIndex((h) => h === 'wrong' || h === 'miss');
  const t = r.combo[i];
  if (!t || t.kind !== 'punch') return null;
  if (r.hits[i] === 'miss') return r.hits.some((h) => h !== 'miss') ? { kind: 'missed', t: now - 1500, until: now - 700, called: calledAs(t), combo, confidence: 0.5 } : null;
  if (!ev || ev.base === 'unclear') return null;
  return fromMitt({ kind: 'mitt', token: t, hand: ev.hand, at: ev.tPeak, grade: 'wrong' }, ev, combo, now);
}

const REPS: MistakeKind[] = ['shallow', 'hipsSag', 'hipsHigh', 'leanForward', 'kneesIn', 'armsNotOverhead', 'feetNotWide', 'noJump'];
/** `since`: when the rep before it ended. */
export function fromRep(v: RepVerdict, exercise: ExerciseId, t: number, since: number): Mistake | null {
  const kind = REPS.find((k) => k === v.code);
  if (v.status !== 'flawed' || !kind) return null;
  return { kind, exercise, t: Math.max(since, t - 3000), until: t, lead: 0.4, confidence: 0.85 };
}

type Watched = 'stanceNarrow' | 'stanceWide' | 'leadFoot' | 'headDown' | 'chinUp' | 'hipsSag' | 'hipsHigh';
/** Faults of posture only count once they last, and are then reported at most every few seconds. */
export class FormWatch {
  private since: Partial<Record<Watched, number>> = {};
  private told: Partial<Record<Watched, number>> = {};
  constructor(private calib: CalibrationProfile | null, private lastMs = 1500, private againMs = 12_000) {}

  private hold(k: Watched, on: boolean, t: number, make: () => Partial<Mistake>): Mistake | null {
    if (!on) { delete this.since[k]; return null; }
    const s = (this.since[k] ??= t);
    if (t - s < this.lastMs || t - (this.told[k] ?? -Infinity) < this.againMs) return null;
    this.told[k] = t;
    return { kind: k, t: t - 500, until: t, confidence: 0.75, ...make() };
  }

  feed(out: Pick<TrackerOutput, 't' | 'ff' | 'form' | 'punches'>, round?: number): Mistake | null {
    const f: FormState | null = out.form, ff = out.ff;
    if (!f || !ff) { this.since = {}; return null; }
    const target = this.calib?.footRatio ?? 1.1, w = (lim: number): Partial<Mistake> => ({ round, m: { ratio: Math.round(ff.footRatio * 10) / 10, ratioLimit: Math.round(lim * 10) / 10 } });
    return this.hold('stanceNarrow', f.stanceWidth === 'narrow', out.t, () => w(Math.min(0.7, target * 0.65)))
      ?? this.hold('stanceWide', f.stanceWidth === 'wide', out.t, () => w(Math.max(1.9, target * 1.6)))
      // which foot is nearer is the weakest thing a single camera can tell
      ?? this.hold('leadFoot', f.leadFootForward === false, out.t, () => ({ round, confidence: 0.6 }))
      ?? this.hold('headDown', f.chin === 'down', out.t, () => ({ round, confidence: 0.72, m: { headLim: (this.calib!.headNeutral.y + 0.35) * ff.sw } }))
      ?? this.hold('chinUp', f.chin === 'up', out.t, () => ({ round, confidence: 0.72, m: { chinLim: (this.calib!.headPitch - 0.12) * ff.sw } }));
  }

  /** The plank counter has no reps, only a cue while something is off. */
  plank(cue: string | null, t: number): Mistake | null {
    const m = () => ({ exercise: 'plank' as const, confidence: 0.85 });
    return this.hold('hipsSag', cue === 'Hips up', t, m) ?? this.hold('hipsHigh', cue === 'Hips down', t, m);
  }
}

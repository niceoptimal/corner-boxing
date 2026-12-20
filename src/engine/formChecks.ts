// Continuous form checks: guard, chin, stance. Pure functions over FrameFeatures.
import type { FrameFeatures } from './features';
import type { CalibrationProfile, Thresholds } from './types';
import { DEFAULT_THRESHOLDS } from './types';

export type BodyPart = 'leadArm' | 'rearArm' | 'head' | 'legs' | 'torso';

export interface FormState {
  leadUp: boolean;
  rearUp: boolean;
  guardUp: boolean;
  chin: 'ok' | 'up' | 'down' | 'unknown';
  stanceWidth: 'ok' | 'narrow' | 'wide' | 'unknown';
  leadFootForward: boolean | null;
  weight: 'centered' | 'lead' | 'rear' | 'unknown';
  /** body parts currently wrong (for red overlay) */
  bad: BodyPart[];
  /** the single most important thing to say, if any */
  cue: string | null;
}

export function guardThresholdFor(calib: CalibrationProfile | null, role: 'lead' | 'rear', th: Thresholds) {
  const base = calib ? (role === 'lead' ? calib.guardDistLead : calib.guardDistRear) : 0.45;
  return base * th.guardFactor + th.guardSlack;
}

export function checkForm(
  ff: FrameFeatures,
  calib: CalibrationProfile | null,
  th: Thresholds = DEFAULT_THRESHOLDS,
  opts: { punching?: { lead: boolean; rear: boolean } } = {},
): FormState {
  const bad: BodyPart[] = [];
  const leadUp = !ff.lead.visible || ff.lead.guardDist <= guardThresholdFor(calib, 'lead', th) || !!opts.punching?.lead;
  const rearUp = !ff.rear.visible || ff.rear.guardDist <= guardThresholdFor(calib, 'rear', th) || !!opts.punching?.rear;
  if (!leadUp) bad.push('leadArm');
  if (!rearUp) bad.push('rearArm');

  let chin: FormState['chin'] = 'unknown';
  if (calib) {
    const dp = ff.headPitch - calib.headPitch;
    const fwd = ff.headRel.y - calib.headNeutral.y; // + = head lower relative to shoulders
    if (dp < -0.12) chin = 'up';
    else if (fwd > 0.35) chin = 'down';
    else chin = 'ok';
    if (chin !== 'ok') bad.push('head');
  }

  let stanceWidth: FormState['stanceWidth'] = 'unknown';
  let weight: FormState['weight'] = 'unknown';
  if (ff.feetVisible) {
    const target = calib?.footRatio ?? 1.1;
    const lo = Math.min(0.7, target * 0.65), hi = Math.max(1.9, target * 1.6);
    stanceWidth = ff.footRatio < lo && ff.footSpan < lo * 1.15 ? 'narrow' : ff.footRatio > hi || ff.footSpan > hi * 1.35 ? 'wide' : 'ok';
    if (ff.weightLateral !== null) weight = ff.weightLateral < 0.25 ? 'rear' : ff.weightLateral > 0.75 ? 'lead' : 'centered';
    if (stanceWidth !== 'ok' || ff.leadFootForward === false) bad.push('legs');
  }

  const st: FormState = {
    leadUp, rearUp, guardUp: leadUp && rearUp, chin, stanceWidth,
    leadFootForward: ff.leadFootForward, weight, bad, cue: null,
  };
  st.cue = cueFor(st);
  return st;
}

function cueFor(s: FormState): string | null {
  if (!s.leadUp && !s.rearUp) return 'Hands up!';
  if (!s.rearUp) return 'Rear hand up';
  if (!s.leadUp) return 'Lead hand up';
  if (s.chin === 'up') return 'Chin down';
  if (s.chin === 'down') return 'Head up, eyes forward';
  if (s.stanceWidth === 'narrow') return 'Widen your stance';
  if (s.stanceWidth === 'wide') return 'Feet closer';
  if (s.leadFootForward === false) return 'Lead foot forward';
  return null;
}

/** A value only changes once the new reading has lasted. */
class Held<T> {
  private cand: T; private since = 0;
  constructor(public value: T, private ms: number) { this.cand = value; }
  update(v: T, t: number): T {
    if (v !== this.cand) { this.cand = v; this.since = t; }
    if (this.cand !== this.value && t - this.since >= this.ms) this.value = this.cand;
    return this.value;
  }
}

/** Steadies the slow checks (stance, chin, weight) over time: feet cross and chins bob for a frame
 * or two in every step and every punch. Hands stay live, they have their own timing. */
export class FormFilter {
  private width = new Held<FormState['stanceWidth']>('unknown', 500);
  private lead = new Held<FormState['leadFootForward']>(null, 500);
  private chin = new Held<FormState['chin']>('unknown', 350);
  private weight = new Held<FormState['weight']>('unknown', 400);
  update(s: FormState, t: number): FormState {
    const stanceWidth = this.width.update(s.stanceWidth, t), leadFootForward = this.lead.update(s.leadFootForward, t);
    const chin = this.chin.update(s.chin, t), weight = this.weight.update(s.weight, t);
    const bad: BodyPart[] = s.bad.filter((b) => b === 'leadArm' || b === 'rearArm');
    if (chin === 'up' || chin === 'down') bad.push('head');
    if (stanceWidth === 'narrow' || stanceWidth === 'wide' || leadFootForward === false) bad.push('legs');
    const out: FormState = { ...s, stanceWidth, leadFootForward, chin, weight, bad };
    out.cue = cueFor(out);
    return out;
  }
}

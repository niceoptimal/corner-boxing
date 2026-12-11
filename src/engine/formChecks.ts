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
    stanceWidth = ff.footRatio < lo ? 'narrow' : ff.footRatio > hi ? 'wide' : 'ok';
    if (ff.weightLateral !== null) weight = ff.weightLateral < 0.25 ? 'rear' : ff.weightLateral > 0.75 ? 'lead' : 'centered';
    if (stanceWidth !== 'ok' || ff.leadFootForward === false) bad.push('legs');
  }

  let cue: string | null = null;
  if (!leadUp && !rearUp) cue = 'Hands up!';
  else if (!rearUp) cue = 'Rear hand up';
  else if (!leadUp) cue = 'Lead hand up';
  else if (chin === 'up') cue = 'Chin down';
  else if (chin === 'down') cue = 'Head up, eyes forward';
  else if (stanceWidth === 'narrow') cue = 'Widen your stance';
  else if (stanceWidth === 'wide') cue = 'Feet closer';
  else if (ff.leadFootForward === false) cue = 'Lead foot forward';

  return {
    leadUp, rearUp, guardUp: leadUp && rearUp, chin, stanceWidth,
    leadFootForward: ff.leadFootForward, weight, bad, cue,
  };
}

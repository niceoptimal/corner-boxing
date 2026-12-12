// Is the person framed well enough to judge? Produces a short, actionable message.
import { LM, vis } from './landmarks';
import type { Landmark, TrackingIssue } from './types';

export interface QualityResult {
  issue: TrackingIssue;
  message: string | null;
  /** 0..1 how much of the body is in frame (for the framing indicator) */
  framing: number;
  upperBodyOk: boolean;
  /** head to hips in shot: enough for boxing and calibration (feet are a bonus) */
  torsoOk: boolean;
  fullBodyOk: boolean;
}

const inFrame = (l: Landmark | undefined, m = 0.01) =>
  !!l && vis(l) > 0.5 && l.x > m && l.x < 1 - m && l.y > m && l.y < 1 - m;

export const MESSAGES: Record<TrackingIssue, string | null> = {
  noPerson: 'Step into view',
  tooClose: 'Move back',
  moveBack: 'Step back — I need your feet',
  partlyOut: 'Move to the centre',
  lowLight: 'More light, please',
  ok: null,
};

/**
 * @param image normalized landmarks or null when no pose was found
 * @param needFullBody require ankles in frame (stance work, calibration, conditioning)
 * @param brightness optional mean luma 0..255 of the video
 */
export function assessFrame(image: Landmark[] | null, needFullBody: boolean, brightness?: number): QualityResult {
  const lowLight = brightness !== undefined && brightness < 45;
  if (!image || image.length < 33) {
    const issue: TrackingIssue = lowLight ? 'lowLight' : 'noPerson';
    return { issue, message: MESSAGES[issue], framing: 0, upperBodyOk: false, torsoOk: false, fullBodyOk: false };
  }
  const keys: number[] = [LM.nose, LM.leftShoulder, LM.rightShoulder, LM.leftElbow, LM.rightElbow, LM.leftWrist, LM.rightWrist, LM.leftHip, LM.rightHip];
  const feet: number[] = [LM.leftAnkle, LM.rightAnkle];
  const upperIn = keys.filter((k) => inFrame(image[k])).length;
  const feetIn = feet.filter((k) => inFrame(image[k], 0.005)).length;
  const meanVis = keys.reduce((s, k) => s + vis(image[k]), 0) / keys.length;
  const framing = (upperIn + feetIn) / (keys.length + feet.length);
  // Head and shoulders must be in; the arms blur and leave the frame mid-punch, so most of the
  // rest is enough. Feet are never needed for boxing.
  const core = [LM.nose, LM.leftShoulder, LM.rightShoulder].every((k) => inFrame(image[k]));
  // Arms never decide presence: side-on to the camera the far arm hides behind the body, and the
  // punching arm blurs mid-punch; counting them dropped tracking exactly while punching.
  const upperBodyOk = core && upperIn >= 4;
  const torsoOk = upperBodyOk && inFrame(image[LM.leftHip]) && inFrame(image[LM.rightHip]);
  const fullBodyOk = upperBodyOk && feetIn === 2;

  const sw = Math.abs(image[LM.leftShoulder].x - image[LM.rightShoulder].x);
  let issue: TrackingIssue = 'ok';
  if (meanVis < 0.45 || lowLight) issue = 'lowLight';
  else if (sw > 0.5 || upperIn < 5) issue = upperIn < 3 ? 'noPerson' : sw > 0.5 ? 'tooClose' : 'partlyOut';
  else if (!upperBodyOk) {
    const nose = image[LM.nose];
    issue = nose && (nose.y < 0.03 || image[LM.leftHip].y > 0.98) ? 'tooClose' : 'partlyOut';
  } else if (needFullBody && !fullBodyOk) issue = 'moveBack';
  return { issue, message: MESSAGES[issue], framing, upperBodyOk, torsoOk, fullBodyOk };
}

/** Both wrists clearly above the head (works with gloves: wrists + elbows only). */
export function handsAboveHead(image: Landmark[] | null): boolean {
  if (!image) return false;
  const lw = image[LM.leftWrist], rw = image[LM.rightWrist], le = image[LM.leftElbow], re = image[LM.rightElbow];
  const top = Math.min(image[LM.leftEye].y, image[LM.rightEye].y, image[LM.nose].y);
  const sh = Math.min(image[LM.leftShoulder].y, image[LM.rightShoulder].y);
  const headSize = Math.max(0.02, sh - top);
  return (
    vis(lw) > 0.5 && vis(rw) > 0.5 &&
    lw.y < top - headSize * 0.4 && rw.y < top - headSize * 0.4 &&
    le.y < sh && re.y < sh
  );
}

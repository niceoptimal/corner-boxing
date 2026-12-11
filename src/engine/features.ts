// Per-frame body-relative features computed from world landmarks.
import { LM, angle, armIdx, dist, mid, sideOf, sub, vis, yawDeg } from './landmarks';
import type { CalibrationProfile, HandRole, PoseFrame, Stance, Vec3 } from './types';

export interface ArmFeatures {
  wrist: Vec3; // world
  elbow: Vec3;
  shoulder: Vec3;
  elbowAngle: number;
  /** shoulder→wrist distance / arm length */
  ext: number;
  /** wrist→mouth distance in shoulder widths */
  guardDist: number;
  /** wrist relative to shoulder-mid, in shoulder widths (x toward the person's LEFT is +) */
  rel: Vec3;
  /** wrist in the IMAGE, relative to the image shoulder mid, in image torso lengths (x = image right, y = down) */
  img: { x: number; y: number };
  visible: boolean;
}

export interface FrameFeatures {
  t: number;
  sw: number; // metres
  /** +1 if the person's left is +x in world coords, else -1 */
  leftSign: number;
  shoulderMid: Vec3;
  hipMid: Vec3;
  mouth: Vec3;
  nose: Vec3;
  /** nose relative to shoulder mid, sw units, x toward person's left */
  headRel: Vec3;
  /** nose relative to hip mid, sw units, x toward person's left */
  headHip: Vec3;
  /** (nose.y - earMid.y)/sw : larger = chin tucked / head down, smaller = chin up */
  headPitch: number;
  shoulderYaw: number;
  hipYaw: number;
  rotationVisible: boolean;
  lead: ArmFeatures;
  rear: ArmFeatures;
  /** foot width / shoulder width (lateral) */
  footRatio: number;
  /** lead foot closer to the camera than rear foot (rough) */
  leadFootForward: boolean | null;
  /** hip mid lateral position between feet: 0 = over rear foot, 1 = over lead foot */
  weightLateral: number | null;
  feetVisible: boolean;
  /** image torso length (shoulder mid → hip mid) in isotropic image units (fraction of image height) */
  torsoImg: number;
}

const VIS = 0.5;

function toBody(v: Vec3, origin: Vec3, sw: number, leftSign: number): Vec3 {
  const d = sub(v, origin);
  return { x: (d.x * leftSign) / sw, y: d.y / sw, z: d.z / sw };
}

export function computeFeatures(
  frame: PoseFrame,
  stance: Stance,
  calib?: Pick<CalibrationProfile, 'shoulderWidth' | 'armLength'> | null,
): FrameFeatures | null {
  const w = frame.world, im = frame.image;
  if (!w || w.length < 33 || !im || im.length < 33) return null;
  const ls = w[LM.leftShoulder], rs = w[LM.rightShoulder];
  const lh = w[LM.leftHip], rh = w[LM.rightHip];
  const frameSw = dist(ls, rs);
  const sw = calib?.shoulderWidth && calib.shoulderWidth > 0.15 ? calib.shoulderWidth : Math.max(frameSw, 0.2);
  // Person's left side in world x. Fall back to image when shoulders overlap (side-on).
  let leftSign = Math.sign(ls.x - rs.x) || 1;
  if (Math.abs(ls.x - rs.x) < 0.04) leftSign = Math.sign(im[LM.leftShoulder].x - im[LM.rightShoulder].x) || 1;
  const shoulderMid = mid(ls, rs);
  const hipMid = mid(lh, rh);
  const mouth = mid(w[LM.mouthLeft], w[LM.mouthRight]);
  const nose = w[LM.nose];
  const earMid = mid(w[LM.leftEar], w[LM.rightEar]);
  const armLength = calib?.armLength && calib.armLength > 0.3 ? calib.armLength : sw * 1.45;
  const aspect = frame.aspect ?? 0.75;
  const P = (i: number) => ({ x: im[i].x * aspect, y: im[i].y });
  const sMidI = { x: (P(LM.leftShoulder).x + P(LM.rightShoulder).x) / 2, y: (P(LM.leftShoulder).y + P(LM.rightShoulder).y) / 2 };
  const hMidI = { x: (P(LM.leftHip).x + P(LM.rightHip).x) / 2, y: (P(LM.leftHip).y + P(LM.rightHip).y) / 2 };
  const swI = Math.hypot(P(LM.leftShoulder).x - P(LM.rightShoulder).x, P(LM.leftShoulder).y - P(LM.rightShoulder).y);
  const torsoImg = Math.max(Math.hypot(sMidI.x - hMidI.x, sMidI.y - hMidI.y), swI * 1.1, 0.02);

  const arm = (role: HandRole): ArmFeatures => {
    const side = sideOf(role, stance);
    const ix = armIdx(side);
    const shoulder = w[ix.shoulder], elbow = w[ix.elbow], wrist = w[ix.wrist];
    return {
      wrist, elbow, shoulder,
      elbowAngle: angle(shoulder, elbow, wrist),
      ext: dist(shoulder, wrist) / armLength,
      guardDist: dist(wrist, mouth) / sw,
      rel: toBody(wrist, shoulderMid, sw, leftSign),
      img: { x: (P(ix.wrist).x - sMidI.x) / torsoImg, y: (P(ix.wrist).y - sMidI.y) / torsoImg },
      visible: vis(im[ix.wrist]) > VIS && vis(im[ix.elbow]) > VIS,
    };
  };

  const leadSide = sideOf('lead', stance);
  const la = w[leadSide === 'left' ? LM.leftAnkle : LM.rightAnkle];
  const ra = w[leadSide === 'left' ? LM.rightAnkle : LM.leftAnkle];
  const laIm = im[leadSide === 'left' ? LM.leftAnkle : LM.rightAnkle];
  const raIm = im[leadSide === 'left' ? LM.rightAnkle : LM.leftAnkle];
  const feetVisible = vis(laIm) > VIS && vis(raIm) > VIS && laIm.y < 1 && raIm.y < 1;
  const footRatio = Math.abs(la.x - ra.x) / sw;
  let leadFootForward: boolean | null = null;
  let weightLateral: number | null = null;
  if (feetVisible) {
    // Closer to camera => smaller world z, and lower in the image when camera is above the feet.
    const depthVote = ra.z - la.z; // >0 when lead is closer
    const imageVote = laIm.y - raIm.y; // >0 when lead is lower in image
    leadFootForward = depthVote * 4 + imageVote * 10 > 0;
    const span = la.x - ra.x;
    if (Math.abs(span) > 0.05) weightLateral = (hipMid.x - ra.x) / span;
  }
  const rotationVisible =
    vis(im[LM.leftShoulder]) > VIS && vis(im[LM.rightShoulder]) > VIS && vis(im[LM.leftHip]) > VIS && vis(im[LM.rightHip]) > VIS;

  return {
    t: frame.t,
    sw,
    leftSign,
    shoulderMid,
    hipMid,
    mouth,
    nose,
    headRel: toBody(nose, shoulderMid, sw, leftSign),
    headHip: toBody(nose, hipMid, sw, leftSign),
    headPitch: (nose.y - earMid.y) / sw,
    shoulderYaw: yawDeg(rs, ls),
    hipYaw: yawDeg(rh, lh),
    rotationVisible,
    lead: arm('lead'),
    rear: arm('rear'),
    footRatio,
    leadFootForward,
    weightLateral,
    feetVisible,
    torsoImg,
  };
}

/** Difference between two yaw angles, wrapped to [-180, 180]. */
export function yawDiff(a: number, b: number): number {
  let d = a - b;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

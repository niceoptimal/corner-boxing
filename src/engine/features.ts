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
  /** wrist relative to shoulder-mid, in shoulder widths, in the TORSO's own frame:
   * x = toward the person's left shoulder, y = down the spine (+ = toward the hips),
   * z = out of the back (− = in front of the chest). Turning, leaning, bouncing or stepping
   * with the hands in guard leaves this (almost) unchanged — only the arm moving relative to
   * the body changes it. */
  rel: Vec3;
  /** elbow in the torso frame; y relative to this arm's own shoulder (+ = below it) */
  elbowRel: Vec3;
  /** how upright the forearm is in the torso frame: 1 = fist straight above the elbow,
   * 0 = level, −1 = hanging. Uppercuts finish upright, hooks level. */
  forearmUp: number;
  /** wrist height in the image (isotropic units, + = lower) — for body-shot level changes */
  imgY: number;
  /** wrist in the IMAGE, relative to the image shoulder mid, in image torso lengths (x = image right, y = down) */
  img: { x: number; y: number };
  visible: boolean;
  /** good enough to follow a punch: the fist may leave the picture or blur as long as the elbow is seen */
  usable: boolean;
}

export interface FrameFeatures {
  /** the arm that crossed the body so fast that the pose model lost which way they face (turnRepair.ts) */
  crossed?: HandRole | null;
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
  /** distance between the feet on the floor / shoulder width, whichever way the person faces */
  footSpan: number;
  /** lead foot closer to the camera than rear foot (rough) */
  leadFootForward: boolean | null;
  /** hip mid lateral position between feet: 0 = over rear foot, 1 = over lead foot */
  weightLateral: number | null;
  feetVisible: boolean;
  /** image torso length (shoulder mid → hip mid) in isotropic image units (fraction of image height) */
  torsoImg: number;
  /** shoulder-mid height in the image (isotropic units) */
  shoulderImgY: number;
}

const VIS = 0.5;
/** Fast-moving arms lose visibility (motion blur); they're still worth reading. */
const ARM_VIS = 0.25;

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

/** Torso frame from world landmarks: left (shoulder line), up (spine), forward (chest). */
export function torsoFrame(ls: Vec3, rs: Vec3, lh: Vec3, rh: Vec3, hipsVisible: boolean) {
  const left = norm(sub(ls, rs));
  const sMid = mid(ls, rs), hMid = mid(lh, rh);
  // spine direction; if the hips are badly tracked, lean on world up instead
  let up = hipsVisible ? norm(sub(sMid, hMid)) : { x: 0, y: -1, z: 0 };

  const k = dot(up, left);
  up = norm({ x: up.x - left.x * k, y: up.y - left.y * k, z: up.z - left.z * k });
  const fwd = cross(left, up);
  return { left, up, fwd, origin: sMid };
}

function toTorso(p: Vec3, f: ReturnType<typeof torsoFrame>, sw: number): Vec3 {
  const d = sub(p, f.origin);
  return { x: dot(d, f.left) / sw, y: -dot(d, f.up) / sw, z: -dot(d, f.fwd) / sw };
}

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

  const hipsVisible = vis(im[LM.leftHip]) > VIS && vis(im[LM.rightHip]) > VIS;
  const tf = torsoFrame(ls, rs, lh, rh, hipsVisible);
  const arm = (role: HandRole): ArmFeatures => {
    const side = sideOf(role, stance);
    const ix = armIdx(side);
    const shoulder = w[ix.shoulder], elbow = w[ix.elbow], wrist = w[ix.wrist];
    const eT = toTorso(elbow, tf, sw), sT = toTorso(shoulder, tf, sw), wT = toTorso(wrist, tf, sw);
    const fl = Math.max(1e-3, Math.hypot(wT.x - eT.x, wT.y - eT.y, wT.z - eT.z));
    return {
      wrist, elbow, shoulder,
      elbowAngle: angle(shoulder, elbow, wrist),
      ext: dist(shoulder, wrist) / armLength,
      guardDist: dist(wrist, mouth) / sw,
      rel: toTorso(wrist, tf, sw),
      elbowRel: { x: eT.x, y: eT.y - sT.y, z: eT.z },
      forearmUp: (eT.y - wT.y) / fl,
      imgY: P(ix.wrist).y,
      img: { x: (P(ix.wrist).x - sMidI.x) / torsoImg, y: (P(ix.wrist).y - sMidI.y) / torsoImg },
      usable: vis(im[ix.elbow]) > ARM_VIS && vis(im[ix.wrist]) > 0.1,
      visible: vis(im[ix.wrist]) > ARM_VIS && vis(im[ix.elbow]) > ARM_VIS,
    };
  };

  const leadSide = sideOf('lead', stance);
  const la = w[leadSide === 'left' ? LM.leftAnkle : LM.rightAnkle];
  const ra = w[leadSide === 'left' ? LM.rightAnkle : LM.leftAnkle];
  const laIm = im[leadSide === 'left' ? LM.leftAnkle : LM.rightAnkle];
  const raIm = im[leadSide === 'left' ? LM.rightAnkle : LM.leftAnkle];
  const feetVisible = vis(laIm) > VIS && vis(raIm) > VIS && laIm.y < 1 && raIm.y < 1;
  const footRatio = Math.abs(la.x - ra.x) / sw;
  const footSpan = Math.hypot(la.x - ra.x, la.z - ra.z) / sw;
  let leadFootForward: boolean | null = null;
  let weightLateral: number | null = null;
  if (feetVisible) {
    // "Forward" is where the face points, not the camera: a boxer turned side-on still leads with
    // the lead foot. Facing the camera, the lead foot is also lower in the image.
    let fx = nose.x - earMid.x, fz = nose.z - earMid.z;
    const fl = Math.hypot(fx, fz);
    if (fl > 0.03) { fx /= fl; fz /= fl; } else { fx = 0; fz = -1; }
    const depthVote = (la.x - ra.x) * fx + (la.z - ra.z) * fz; // >0 when lead is in front
    const imageVote = laIm.y - raIm.y; // >0 when lead is lower in image
    const vote = depthVote * 4 + imageVote * 10 * Math.max(0, -fz);
    // Feet level: no opinion, rather than flickering between right and wrong.
    leadFootForward = Math.abs(vote) < 0.2 ? null : vote > 0;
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
    footSpan,
    leadFootForward,
    weightLateral,
    feetVisible,
    torsoImg,
    shoulderImgY: sMidI.y,
  };
}

/** Difference between two yaw angles, wrapped to [-180, 180]. */
export function yawDiff(a: number, b: number): number {
  let d = a - b;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

/** Learns the person's size while they move, for anyone who hasn't calibrated. A single frame is a
 * poor ruler: turned side-on or with depth under-read, the shoulders and arms look shorter than
 * they are, so this follows the long end of what it sees and keeps it in human proportion. */
export class BodyScale {
  private sw = 0;
  private arm = 0;
  private torso = 0;
  private lastT = 0;
  reset() { this.sw = this.arm = this.torso = 0; }
  update(frame: PoseFrame): { shoulderWidth: number; armLength: number } {
    const w = frame.world, im = frame.image;
    const dt = Math.min(100, Math.max(1, frame.t - this.lastT)) / 33;
    this.lastT = frame.t;
    const sw = dist(w[LM.leftShoulder], w[LM.rightShoulder]);
    const limb = (s: number, e: number, h: number) => dist(w[s], w[e]) + dist(w[e], w[h]);
    const arm = Math.max(limb(LM.leftShoulder, LM.leftElbow, LM.leftWrist), limb(LM.rightShoulder, LM.rightElbow, LM.rightWrist));
    const hips = vis(im[LM.leftHip]) > VIS && vis(im[LM.rightHip]) > VIS;
    const torso = dist(mid(w[LM.leftShoulder], w[LM.rightShoulder]), mid(w[LM.leftHip], w[LM.rightHip]));
    // asymmetric steps settle at roughly the 80th percentile
    const follow = (cur: number, x: number) => (cur ? cur + (x > cur ? 0.02 : -0.005) * cur * dt * Math.min(1, Math.abs(x - cur) / (0.03 * cur)) : x);
    this.sw = follow(this.sw, sw); this.arm = follow(this.arm, arm);
    if (hips) this.torso = this.torso ? this.torso + 0.03 * dt * (torso - this.torso) : torso;
    let width = this.sw;
    if (this.torso > 0.25) width = Math.min(0.95 * this.torso, Math.max(0.62 * this.torso, width));
    width = Math.max(0.2, width);
    return { shoulderWidth: width, armLength: Math.min(2.1 * width, Math.max(1.35 * width, this.arm)) };
  }
}

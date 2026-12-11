// Technically correct key poses for the 3D demos (orthodox; mirrored for southpaw).
// Built from body parameters rather than hand-placed joints: stance & blade, hip and chest
// rotation, level change (knees), lean, head position, and wrist targets solved with IK.
//
// Rules the poses follow:
//  - Stance: bladed ~40°, lead foot forward, rear heel up, knees soft, chin down. Lead glove at
//    eye level in front of the face, rear glove on the cheek, elbows down covering the ribs.
//  - Straights to the head travel to the opponent's chin with an upright body and full
//    extension; the lead shoulder rises to cover the chin on the jab. The cross turns the hips
//    and shoulders through, pivots the rear heel, puts the head over the lead knee.
//  - Body shots change level with the KNEES (the body drops, the arm stays straight) — you
//    never punch down at the body from standing height.
//  - Hooks: elbow at shoulder height, ~90° bend, the body turns the punch, lead foot pivots.
//  - Uppercuts: dip on the punching side, then drive up with legs and hips, elbow under fist.
//  - Defence moves the whole upper body from the knees and waist, hands stay home.
// Coordinates: MediaPipe style (metres, y down, smaller z = towards the opponent/camera,
// fighter's left = +x); the hips sit at y = drop.
import { LM } from '../engine/landmarks';
import type { Vec3 } from '../engine/types';
import { FORE, UPPER, type Pose } from '../engine/synthPose';
import type { DemoMove } from '../ui/StickFigure';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => v(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, s: number) => v(a.x * s, a.y * s, a.z * s);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const norm = (a: Vec3) => mul(a, 1 / (len(a) || 1));
const rad = (d: number) => (d * Math.PI) / 180;
/** Rotate about the vertical axis. Negative = fighter's left side comes forward. */
const yaw = (p: Vec3, deg: number, c: Vec3 = v(0, 0, 0)) => {
  const r = rad(deg), x = p.x - c.x, z = p.z - c.z;
  return v(c.x + x * Math.cos(r) - z * Math.sin(r), p.y, c.z + x * Math.sin(r) + z * Math.cos(r));
};

const THIGH = 0.43, SHIN = 0.45;

function ik(a: Vec3, target: Vec3, l1: number, l2: number, bend: Vec3): { mid: Vec3; end: Vec3 } {
  let d = sub(target, a);
  const reach = (l1 + l2) * 0.995;
  if (len(d) > reach) d = mul(norm(d), reach);
  const dl = Math.max(1e-4, len(d));
  const u = mul(d, 1 / dl);
  const along = (l1 * l1 - l2 * l2 + dl * dl) / (2 * dl);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const dot = bend.x * u.x + bend.y * u.y + bend.z * u.z;
  const bp = norm(sub(bend, mul(u, dot)));
  return { mid: add(add(a, mul(u, along)), mul(bp, h)), end: add(a, d) };
}

/** Face points relative to the head centre (between the ears), facing −z. */
const FACE: Record<number, Vec3> = {
  [LM.nose]: v(0, 0.02, -0.09),
  [LM.leftEyeInner]: v(0.015, -0.015, -0.085), [LM.leftEye]: v(0.032, -0.02, -0.08), [LM.leftEyeOuter]: v(0.047, -0.02, -0.07),
  [LM.rightEyeInner]: v(-0.015, -0.015, -0.085), [LM.rightEye]: v(-0.032, -0.02, -0.08), [LM.rightEyeOuter]: v(-0.047, -0.02, -0.07),
  [LM.leftEar]: v(0.075, 0, 0), [LM.rightEar]: v(-0.075, 0, 0),
  [LM.mouthLeft]: v(0.025, 0.06, -0.08), [LM.mouthRight]: v(-0.025, 0.06, -0.08),
};

export interface Body {
  /** hips & chest rotation (deg; negative = lead side forward) */
  hips: number; chest: number;
  /** knees bend: how far the hips drop (m) */
  drop: number;
  /** shoulders-centre offset from straight above the hips (x = to the lead side, z = forward is −) */
  lean: Vec3;
  /** shoulder tilt: + drops the lead shoulder, raises the rear (m) */
  tilt: number;
  /** extra lift of each shoulder (m, + = up), e.g. lead shoulder on the jab */
  liftL: number; liftR: number;
  /** head offset from its normal place on the shoulders, and chin tuck (m, + = down) */
  head: Vec3; tuck: number;
  /** wrist targets; null = guard position */
  lw: Vec3 | null; rw: Vec3 | null;
  /** elbow hints (direction the elbow points) */
  lBend?: Vec3; rBend?: Vec3;
  /** feet: lead ankle, rear ankle; pivots: degrees each foot is turned (toe direction) */
  leadFoot: Vec3; rearFoot: Vec3; leadPivot: number; rearPivot: number; rearHeel: number;
}

export function stance(): Body {
  return {
    hips: -38, chest: -40, drop: 0.03, lean: v(0, 0, -0.02), tilt: 0, liftL: 0, liftR: 0,
    head: v(0, 0, 0), tuck: 0.025, lw: null, rw: null,
    leadFoot: v(0.13, 0.86, -0.22), rearFoot: v(-0.14, 0.86, 0.2), leadPivot: -10, rearPivot: -50, rearHeel: 0.045,
  };
}

/** Builds a full 33-point pose from body parameters. */
export function build(b: Body): Pose {
  const p: Pose = {};
  const hipC = v(0, b.drop, 0);
  p[LM.leftHip] = add(hipC, yaw(v(0.1, 0, 0), b.hips));
  p[LM.rightHip] = add(hipC, yaw(v(-0.1, 0, 0), b.hips));
  const shC = add(add(hipC, v(0, -0.45, 0)), b.lean);
  p[LM.leftShoulder] = add(shC, add(yaw(v(0.18, 0, 0), b.chest), v(0, b.tilt - b.liftL, 0)));
  p[LM.rightShoulder] = add(shC, add(yaw(v(-0.18, 0, 0), b.chest), v(0, -b.tilt - b.liftR, 0)));
  // head: sits on the neck, turned less than the chest (eyes stay on the opponent)
  const headC = add(add(shC, v(0, -0.19 + b.tuck, -0.02)), b.head);
  const headYaw = b.chest * 0.25;
  for (const [k, o] of Object.entries(FACE)) p[+k] = add(headC, yaw(o, headYaw));
  // guard positions relative to the face
  const nose = p[LM.nose];
  const leadGuard = add(nose, yaw(v(0.06, 0.0, -0.16), headYaw));
  const rearGuard = add(nose, yaw(v(-0.08, 0.05, -0.03), headYaw));
  const lw = b.lw ?? leadGuard, rw = b.rw ?? rearGuard;
  const la = ik(p[LM.leftShoulder], lw, UPPER, FORE, b.lBend ?? v(0.35, 1, 0.1));
  const ra = ik(p[LM.rightShoulder], rw, UPPER, FORE, b.rBend ?? v(-0.35, 1, 0.1));
  p[LM.leftElbow] = la.mid; p[LM.leftWrist] = la.end;
  p[LM.rightElbow] = ra.mid; p[LM.rightWrist] = ra.end;
  // legs
  const foot = (ankle: Vec3, pivotDeg: number, heelUp: number) => {
    const dir = yaw(v(0, 0, -1), pivotDeg);
    return { heel: add(ankle, add(mul(dir, -0.06), v(0, 0.04 - heelUp, 0))), toe: add(ankle, add(mul(dir, 0.15), v(0, 0.06, 0))) };
  };
  const lf = foot(b.leadFoot, b.leadPivot, 0), rf = foot(b.rearFoot, b.rearPivot, b.rearHeel);
  const lk = ik(p[LM.leftHip], b.leadFoot, THIGH, SHIN, v(0.25, 0, -1));
  const rk = ik(p[LM.rightHip], add(b.rearFoot, v(0, -b.rearHeel * 0.6, 0)), THIGH, SHIN, v(-0.15, 0, -1));
  p[LM.leftKnee] = lk.mid; p[LM.leftAnkle] = lk.end; p[LM.leftHeel] = lf.heel; p[LM.leftFoot] = lf.toe;
  p[LM.rightKnee] = rk.mid; p[LM.rightAnkle] = rk.end; p[LM.rightHeel] = rf.heel; p[LM.rightFoot] = rf.toe;
  // MediaPipe's pinky/index/thumb points: put them on the fist
  for (const [w, e, ids] of [[LM.leftWrist, LM.leftElbow, [17, 19, 21]], [LM.rightWrist, LM.rightElbow, [18, 20, 22]]] as const) {
    const d = norm(sub(p[w], p[e]));
    for (const i of ids) p[i] = add(p[w], mul(d, 0.06));
  }
  return p;
}

/** Point on the opponent: chin (head shots) or solar plexus (body shots), in front of you. */
const CHIN = v(0.0, -0.56, -1.2);
const BODY = v(0.0, -0.16, -1.2);

/** A fully extended straight from a shoulder towards a target (slight elbow softness). */
function straight(from: Vec3, target: Vec3, ext = 0.97) {
  return add(from, mul(norm(sub(target, from)), (UPPER + FORE) * ext));
}

type Mod = (b: Body) => void;
const with_ = (...mods: Mod[]) => { const b = stance(); mods.forEach((m) => m(b)); return b; };

/** Shoulder position a body would have (to aim straights from it). */
function shoulderOf(b: Body, side: 'l' | 'r') { return build(b)[side === 'l' ? LM.leftShoulder : LM.rightShoulder]; }

function jab(body: boolean): Body[] {
  const end = with_((b) => {
    b.chest = -52; b.hips = -42; b.liftL = 0.035; b.tuck = 0.04; b.lean = v(0.01, 0, -0.05);
    b.leadFoot = add(b.leadFoot, v(0, 0, -0.08)); // small step in with the jab
    if (body) { b.drop = 0.17; b.lean = v(0.05, 0, -0.07); b.head = v(0.03, 0, 0); }
  });
  end.lw = straight(shoulderOf(end, 'l'), body ? add(BODY, v(0, end.drop, 0)) : CHIN);
  end.lBend = v(0.6, 1, 0);
  return [stance(), end];
}

function cross(body: boolean): Body[] {
  const end = with_((b) => {
    b.chest = 28; b.hips = 5; b.lean = v(0.07, 0, -0.09); b.liftR = 0.02; b.tuck = 0.04;
    b.rearPivot = -5; b.rearHeel = 0.09; b.leadPivot = -15;
    if (body) { b.drop = 0.18; b.lean = v(0.1, 0, -0.1); }
  });
  end.rw = straight(shoulderOf(end, 'r'), body ? add(BODY, v(0, end.drop, 0)) : CHIN, 0.98);
  end.rBend = v(-0.6, 1, 0);
  return [stance(), end];
}

function leadHook(body: boolean): Body[] {
  // small load onto the lead side, then the body turns the punch through
  const load = with_((b) => { b.chest = -30; b.hips = -30; b.lean = v(0.06, 0, -0.03); b.drop = 0.06; });
  const end = with_((b) => {
    b.chest = -78; b.hips = -62; b.lean = v(-0.02, 0, -0.04); b.tuck = 0.045; b.liftL = 0.02;
    b.leadPivot = -75; b.drop = 0.06;
    if (body) { b.drop = 0.17; b.lean = v(0.06, 0, -0.06); b.tilt = 0.06; }
  });
  const sh = shoulderOf(end, 'l');
  // 90° arm: fist lands just across your centre line at the opponent's head / ribs
  end.lw = body ? add(v(-0.05, -0.1 + end.drop, -0.42), v(0, 0, 0)) : v(-0.04, sh.y - 0.04, -0.5);
  end.lBend = body ? v(1, 0.6, 0.2) : v(1, -0.2, 0.25);
  return [stance(), load, end];
}

function rearHook(body: boolean): Body[] {
  const load = with_((b) => { b.chest = -50; b.hips = -40; b.lean = v(-0.04, 0, 0); b.drop = 0.06; });
  const end = with_((b) => {
    b.chest = 38; b.hips = 15; b.lean = v(0.05, 0, -0.06); b.tuck = 0.045; b.liftR = 0.02;
    b.rearPivot = 10; b.rearHeel = 0.1; b.drop = 0.05;
    if (body) { b.drop = 0.17; b.tilt = -0.05; }
  });
  const sh = shoulderOf(end, 'r');
  end.rw = body ? v(0.05, -0.1 + end.drop, -0.4) : v(0.05, sh.y - 0.04, -0.48);
  end.rBend = body ? v(-1, 0.6, 0.2) : v(-1, -0.2, 0.25);
  return [stance(), load, end];
}

function leadUppercut(): Body[] {
  const dip = with_((b) => {
    b.drop = 0.12; b.chest = -30; b.hips = -32; b.lean = v(0.07, 0, -0.03); b.tilt = 0.05;
    b.lw = v(0.17, -0.3 + 0.12, -0.2); b.lBend = v(0.4, 1, 0.3);
  });
  const end = with_((b) => {
    b.drop = 0.02; b.chest = -20; b.hips = -25; b.lean = v(0.02, 0, -0.05); b.tuck = 0.045; b.liftL = 0.02;
    b.leadPivot = -40; b.lw = v(0.03, -0.54, -0.45); b.lBend = v(0.15, 1, 0.15);
  });
  return [stance(), dip, end];
}

function rearUppercut(): Body[] {
  const dip = with_((b) => {
    b.drop = 0.12; b.chest = -48; b.hips = -40; b.lean = v(-0.05, 0, -0.02); b.tilt = -0.05;
    b.rw = v(-0.16, -0.3 + 0.12, -0.12); b.rBend = v(-0.4, 1, 0.3);
  });
  const end = with_((b) => {
    b.drop = 0.02; b.chest = 15; b.hips = -5; b.lean = v(0.05, 0, -0.07); b.tuck = 0.045; b.liftR = 0.02;
    b.rearPivot = -10; b.rearHeel = 0.09; b.rw = v(-0.01, -0.54, -0.46); b.rBend = v(-0.15, 1, 0.15);
  });
  return [stance(), dip, end];
}

/** Key poses for a demo move, orthodox unless southpaw. */
export function techniqueKeys(move: DemoMove, southpaw = false): Pose[] {
  let bodies: Body[];
  const body = move.endsWith('Body');
  const m = (body ? move.slice(0, -4) : move) as DemoMove;
  switch (m) {
    case 'jab': bodies = jab(body); break;
    case 'cross': bodies = cross(body); break;
    case 'leadHook': bodies = leadHook(body); break;
    case 'rearHook': bodies = rearHook(body); break;
    case 'leadUppercut': bodies = leadUppercut(); break;
    case 'rearUppercut': bodies = rearUppercut(); break;
    case 'slipLeft': // to the lead side, outside a cross: knees bend, weight onto the lead leg
      bodies = [stance(), with_((b) => { b.drop = 0.08; b.lean = v(0.15, 0.02, -0.04); b.tilt = 0.08; b.chest = -55; b.hips = -42; })]; break;
    case 'slipRight': // to the rear side, outside a jab: turn the lead shoulder in, weight back
      bodies = [stance(), with_((b) => { b.drop = 0.08; b.lean = v(-0.14, 0.02, -0.02); b.tilt = -0.08; b.chest = -25; b.hips = -35; })]; break;
    case 'duck':
      bodies = [stance(), with_((b) => { b.drop = 0.22; b.lean = v(0, 0, -0.06); b.tuck = 0.04; })]; break;
    case 'roll':
      bodies = [stance(),
        with_((b) => { b.drop = 0.12; b.lean = v(0.1, 0, -0.04); b.tilt = 0.05; b.chest = -50; }),
        with_((b) => { b.drop = 0.22; b.lean = v(0, 0, -0.07); b.chest = -38; }),
        with_((b) => { b.drop = 0.12; b.lean = v(-0.11, 0, -0.03); b.tilt = -0.05; b.chest = -25; })]; break;
    case 'pullBack': // weight onto the rear leg, shoulders back, chin stays down, hands home
      bodies = [stance(), with_((b) => { b.lean = v(-0.03, 0.02, 0.15); b.head = v(0, 0, 0.03); b.tuck = 0.04; b.hips = -40; b.rearHeel = 0.01; })]; break;
    case 'pivot': {
      // turn on the ball of the lead foot; the rear foot swings round, you face a new line
      const s = stance();
      const end = with_((b) => { b.leadPivot = -10 + 60; });
      const turned = build(end);
      const c = s.leadFoot;
      const out: Pose = {};
      for (const [k, q] of Object.entries(turned)) out[+k] = yaw(q, 60, c);
      return finish([build(s), out], southpaw);
    }
    case 'stepBack': {
      // rear foot first, then the lead foot follows: the whole stance moves back intact
      const moved: Pose = {};
      for (const [k, q] of Object.entries(build(stance()))) moved[+k] = add(q, v(0, 0, 0.25));
      return finish([build(stance()), moved], southpaw);
    }
    default: bodies = [stance(), stance()];
  }
  return finish(bodies.map(build), southpaw);
}

function finish(keys: Pose[], southpaw: boolean): Pose[] {
  if (!southpaw) return keys;
  return keys.map((p) => {
    const out: Pose = {};
    for (const [k, q] of Object.entries(p)) {
      const i = +k;
      const sw = i >= 11 && i <= 32 ? (i % 2 ? i + 1 : i - 1) : i >= 1 && i <= 10 ? mirrorFace(i) : i;
      out[sw] = { ...q, x: -q.x };
    }
    return out;
  });
}

function mirrorFace(i: number) {
  const m: Record<number, number> = { 1: 4, 2: 5, 3: 6, 4: 1, 5: 2, 6: 3, 7: 8, 8: 7, 9: 10, 10: 9 };
  return m[i] ?? i;
}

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
// Motion: a move is a list of Body keys on the time scale the coaching notes use (u 0→1 out, 1→2
// back). Each body part has its own window inside a phase, so power runs up the chain: feet and
// hips first, then the chest, then the arm; on the way home the hand leaves first. Joints are solved
// after interpolating, so fists travel real paths, limbs never shrink and feet stay planted.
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
  /** where the hips' centre is over the floor (weight shift, steps) */
  root?: Vec3;
  /** foot lift while stepping (m) */
  leadLift?: number; rearLift?: number;
  leadHeel?: number;
  /** extra turn (deg, + = to his right) and nod (deg, + = chin up) of the head */
  headYaw?: number; headPitch?: number;
  /** whole body turned about the ball of the lead foot (deg) */
  turn?: number;
}

export function stance(): Body {
  return {
    hips: -38, chest: -40, drop: 0.03, lean: v(0, 0, -0.02), tilt: 0, liftL: 0, liftR: 0,
    head: v(0, 0, 0), tuck: 0.025, lw: null, rw: null,
    leadFoot: v(0.13, 0.86, -0.22), rearFoot: v(-0.14, 0.86, 0.2), leadPivot: -10, rearPivot: -50, rearHeel: 0.045,
  };
}

/** The ball of the lead foot: what a pivot spins on. */
const turnCentre = (b: Body) => add(b.leadFoot, yaw(v(0, 0, -0.1), b.leadPivot));

/** Builds a full 33-point pose from body parameters. */
export function build(b: Body): Pose {
  const p: Pose = {};
  const r0 = b.root;
  const hipC = v(r0 ? r0.x : 0, b.drop, r0 ? r0.z : 0);
  p[LM.leftHip] = add(hipC, yaw(v(0.1, 0, 0), b.hips));
  p[LM.rightHip] = add(hipC, yaw(v(-0.1, 0, 0), b.hips));
  const shC = add(add(hipC, v(0, -0.45, 0)), b.lean);
  p[LM.leftShoulder] = add(shC, add(yaw(v(0.18, 0, 0), b.chest), v(0, b.tilt - b.liftL, 0)));
  p[LM.rightShoulder] = add(shC, add(yaw(v(-0.18, 0, 0), b.chest), v(0, -b.tilt - b.liftR, 0)));
  // head: sits on the neck, turned less than the chest (eyes stay on the opponent)
  const headC = add(add(shC, v(0, -0.19 + b.tuck, -0.02)), b.head);
  const headYaw = b.chest * 0.25 + (b.headYaw ?? 0), nod = rad(b.headPitch ?? 0), cn = Math.cos(nod), sn = Math.sin(nod);
  for (const [k, o] of Object.entries(FACE)) p[+k] = add(headC, yaw(nod ? v(o.x, o.y * cn + o.z * sn, o.z * cn - o.y * sn) : o, headYaw));
  // guard positions relative to the face: wrists below chin height, so the knuckles sit at eye level (lead) and cheekbone (rear)
  const nose = p[LM.nose];
  const leadGuard = add(nose, yaw(v(0.095, 0.135, -0.15), headYaw));
  const rearGuard = add(nose, yaw(v(-0.1, 0.145, -0.04), headYaw));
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
  const leadA = add(b.leadFoot, v(0, -(b.leadLift ?? 0), 0)), rearA = add(b.rearFoot, v(0, -(b.rearLift ?? 0), 0));
  const lf = foot(leadA, b.leadPivot, b.leadHeel ?? 0), rf = foot(rearA, b.rearPivot, b.rearHeel);
  const lk = ik(p[LM.leftHip], add(leadA, v(0, -(b.leadHeel ?? 0) * 0.6, 0)), THIGH, SHIN, v(0.25, 0, -1));
  const rk = ik(p[LM.rightHip], add(rearA, v(0, -b.rearHeel * 0.6, 0)), THIGH, SHIN, v(-0.15, 0, -1));
  p[LM.leftKnee] = lk.mid; p[LM.leftAnkle] = lk.end; p[LM.leftHeel] = lf.heel; p[LM.leftFoot] = lf.toe;
  p[LM.rightKnee] = rk.mid; p[LM.rightAnkle] = rk.end; p[LM.rightHeel] = rf.heel; p[LM.rightFoot] = rf.toe;
  // MediaPipe's pinky/index/thumb points: put them on the fist
  for (const [w, e, ids] of [[LM.leftWrist, LM.leftElbow, [17, 19, 21]], [LM.rightWrist, LM.rightElbow, [18, 20, 22]]] as const) {
    const d = norm(sub(p[w], p[e]));
    for (const i of ids) p[i] = add(p[w], mul(d, 0.06));
  }
  if (b.turn) { const c = turnCentre(b); for (const k in p) p[k] = yaw(p[k], b.turn, c); }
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
const shoulderOf = (b: Body, side: 'l' | 'r') => build(b)[side === 'l' ? LM.leftShoulder : LM.rightShoulder];

type Group = 'lead' | 'rear' | 'hips' | 'chest' | 'arm';
type Windows = Partial<Record<Group, [number, number]>>;
/** A key at time u. `w`: when each part moves within the phase leading up to this key (0..1);
 * parts without a window pass through the key without stopping. */
interface Key { u: number; b: Body; w?: Windows }

/** Power punch: floor → hips → chest → fist. */
const CHAIN: Windows = { lead: [0, 0.7], rear: [0, 0.72], hips: [0.04, 0.8], chest: [0.14, 0.92], arm: [0.28, 1] };
/** Jab: the hand goes first, nothing announces it. */
const HAND_FIRST: Windows = { lead: [0.05, 0.85], rear: [0.1, 0.9], hips: [0.06, 0.9], chest: [0.02, 0.92], arm: [0, 1] };
/** Coming home: the hand leaves first, the body follows. */
const HOME: Windows = { arm: [0, 0.72], chest: [0.04, 0.82], hips: [0.1, 0.9], lead: [0.15, 0.95], rear: [0.15, 1] };
/** Defence: knees and waist together, smoothly. */
const FLOW: Windows = { lead: [0, 0.8], rear: [0, 0.8], hips: [0, 0.94], chest: [0.03, 1], arm: [0.03, 1] };

function jab(body: boolean): Key[] {
  const end = with_((b) => {
    b.chest = -54; b.hips = -43; b.liftL = 0.04; b.tuck = 0.04; b.lean = v(0.01, 0, -0.05); b.root = v(0.01, 0, -0.05);
    b.leadFoot = add(b.leadFoot, v(0, 0, -0.08)); // small step in with the jab
    b.rearHeel = 0.07;
    if (body) { b.drop = 0.17; b.lean = v(0.05, 0, -0.08); b.head = v(0.03, 0, 0); }
  });
  end.lw = straight(shoulderOf(end, 'l'), body ? add(BODY, v(0, end.drop, 0)) : CHIN);
  end.lBend = v(0.6, 1, 0);
  return [{ u: 0, b: stance() }, { u: 1, b: end, w: HAND_FIRST }, { u: 2, b: stance(), w: HOME }];
}

function cross(body: boolean): Key[] {
  const end = with_((b) => {
    b.chest = 30; b.hips = 8; b.lean = v(0.06, 0, -0.08); b.liftR = 0.025; b.tuck = 0.04; b.root = v(0.03, 0, -0.06);
    b.rearPivot = -4; b.rearHeel = 0.095; b.leadPivot = -15; b.drop = 0.045;
    if (body) { b.drop = 0.18; b.lean = v(0.1, 0, -0.1); }
  });
  end.rw = straight(shoulderOf(end, 'r'), body ? add(BODY, v(0, end.drop, 0)) : CHIN, 0.98);
  end.rBend = v(-0.6, 1, 0);
  return [{ u: 0, b: stance() }, { u: 1, b: end, w: CHAIN }, { u: 2, b: stance(), w: HOME }];
}

function leadHook(body: boolean): Key[] {
  // a small load onto the lead side, then feet and hips turn the punch through
  const load = with_((b) => { b.chest = -27; b.hips = -30; b.lean = v(0.06, 0, -0.03); b.drop = body ? 0.13 : 0.065; b.root = v(0.03, 0, -0.03); });
  const end = with_((b) => {
    b.chest = -80; b.hips = -64; b.lean = v(-0.01, 0, -0.04); b.tuck = 0.045; b.liftL = 0.02; b.root = v(-0.01, 0, 0);
    b.leadPivot = -78; b.drop = 0.055; b.rearHeel = 0.02;
    if (body) { b.drop = 0.17; b.lean = v(0.06, 0, -0.06); b.tilt = 0.06; }
  });
  const sh = shoulderOf(end, 'l');
  // 90° arm: the fist lands just across your centre line at the opponent's head / ribs
  end.lw = body ? v(-0.05, -0.1 + end.drop, -0.42) : v(-0.04, sh.y - 0.03, -0.5);
  end.lBend = body ? v(1, 0.6, 0.2) : v(1, -0.2, 0.25);
  // elbow up first: the fist swings round instead of straight out
  const mid: Body = { ...end, chest: -50, hips: -50, leadPivot: -50, lw: body ? v(0.2, -0.12 + end.drop, -0.34) : v(0.2, sh.y - 0.02, -0.4) };
  return [{ u: 0, b: stance() }, { u: 0.34, b: load }, { u: 0.74, b: mid }, { u: 1, b: end }, { u: 2, b: stance(), w: HOME }];
}

function rearHook(body: boolean): Key[] {
  const load = with_((b) => { b.chest = -50; b.hips = -40; b.lean = v(-0.04, 0, 0); b.drop = body ? 0.13 : 0.06; b.root = v(-0.02, 0, 0.02); });
  const end = with_((b) => {
    b.chest = 40; b.hips = 18; b.lean = v(0.05, 0, -0.06); b.tuck = 0.045; b.liftR = 0.02; b.root = v(0.03, 0, -0.04);
    b.rearPivot = 10; b.rearHeel = 0.1; b.drop = 0.05;
    if (body) { b.drop = 0.17; b.tilt = -0.05; }
  });
  const sh = shoulderOf(end, 'r');
  end.rw = body ? v(0.05, -0.1 + end.drop, -0.42) : v(0.05, sh.y - 0.03, -0.5);
  end.rBend = body ? v(-1, 0.6, 0.2) : v(-1, -0.2, 0.25);
  const mid: Body = { ...end, chest: 2, hips: -4, rearPivot: -15, rw: body ? v(-0.24, -0.12 + end.drop, -0.28) : v(-0.25, sh.y - 0.02, -0.32) };
  return [{ u: 0, b: stance() }, { u: 0.34, b: load }, { u: 0.76, b: mid }, { u: 1, b: end }, { u: 2, b: stance(), w: HOME }];
}

function leadUppercut(): Key[] {
  const dip = with_((b) => {
    b.drop = 0.13; b.chest = -28; b.hips = -31; b.lean = v(0.07, 0, -0.03); b.tilt = 0.05; b.root = v(0.03, 0, -0.02);
    b.lw = v(0.17, -0.2, -0.22); b.lBend = v(0.3, 1, 0.5);
  });
  const end = with_((b) => {
    b.drop = 0.005; b.chest = -56; b.hips = -50; b.lean = v(0.02, 0, -0.05); b.tuck = 0.045; b.liftL = 0.03; b.root = v(0.01, 0, -0.03);
    b.leadPivot = -45; b.rearHeel = 0.07; b.lw = v(0.0, -0.5, -0.44); b.lBend = v(0.15, 1, 0.1);
  });
  return [{ u: 0, b: stance() }, { u: 0.42, b: dip, w: FLOW }, { u: 1, b: end, w: CHAIN }, { u: 2, b: stance(), w: HOME }];
}

function rearUppercut(): Key[] {
  const dip = with_((b) => {
    b.drop = 0.13; b.chest = -46; b.hips = -40; b.lean = v(-0.05, 0, -0.02); b.tilt = -0.05; b.root = v(-0.02, 0, 0.02);
    b.rw = v(-0.17, -0.2, -0.14); b.rBend = v(-0.3, 1, 0.5);
  });
  const end = with_((b) => {
    b.drop = 0.005; b.chest = 20; b.hips = 4; b.lean = v(0.05, 0, -0.07); b.tuck = 0.045; b.liftR = 0.03; b.root = v(0.03, 0, -0.05);
    b.rearPivot = -6; b.rearHeel = 0.1; b.rw = v(0.0, -0.5, -0.46); b.rBend = v(-0.15, 1, 0.1);
  });
  return [{ u: 0, b: stance() }, { u: 0.42, b: dip, w: FLOW }, { u: 1, b: end, w: CHAIN }, { u: 2, b: stance(), w: HOME }];
}

const there = (b: Body, w: Windows = FLOW): Key[] => [{ u: 0, b: stance() }, { u: 1, b, w }, { u: 2, b: stance(), w: FLOW }];

function keysOf(move: DemoMove): Key[] {
  switch (move) {
    case 'jab': return jab(false);
    case 'jabBody': return jab(true);
    case 'cross': return cross(false);
    case 'crossBody': return cross(true);
    case 'leadHook': return leadHook(false);
    case 'leadHookBody': return leadHook(true);
    case 'rearHook': return rearHook(false);
    case 'rearHookBody': return rearHook(true);
    case 'leadUppercut': return leadUppercut();
    case 'rearUppercut': return rearUppercut();
    case 'slipLeft': // to the lead side, outside a cross: knees bend, weight onto the lead leg
      return there(with_((b) => { b.drop = 0.1; b.lean = v(0.17, 0.03, -0.05); b.tilt = 0.08; b.chest = -20; b.hips = -30; b.root = v(0.035, 0, -0.03); b.rearHeel = 0.07; }));
    case 'slipRight': // to the rear side, outside a jab: turn the lead shoulder in, weight back
      return there(with_((b) => { b.drop = 0.1; b.lean = v(-0.17, 0.03, -0.03); b.tilt = -0.07; b.chest = -58; b.hips = -46; b.root = v(-0.035, 0, 0.03); b.rearHeel = 0.02; }));
    case 'duck':
      return there(with_((b) => { b.drop = 0.23; b.lean = v(0, 0, -0.07); b.tuck = 0.035; b.rearHeel = 0.08; }));
    case 'roll': // a U: down on the lead side, under the hook, up on the rear side
      return [{ u: 0, b: stance() },
        { u: 0.5, b: with_((b) => { b.drop = 0.14; b.lean = v(0.1, 0, -0.04); b.tilt = 0.05; b.chest = -32; b.root = v(0.03, 0, 0); b.rearHeel = 0.07; }) },
        { u: 1, b: with_((b) => { b.drop = 0.24; b.lean = v(0, 0, -0.08); b.chest = -42; b.tuck = 0.035; b.rearHeel = 0.08; }) },
        { u: 1.45, b: with_((b) => { b.drop = 0.12; b.lean = v(-0.12, 0, -0.03); b.tilt = -0.05; b.chest = -54; b.root = v(-0.03, 0, 0); }) },
        { u: 2, b: stance() }];
    case 'pullBack': // weight onto the rear leg, shoulders back, chin stays down, hands home
      return there(with_((b) => { b.lean = v(-0.03, 0.01, 0.12); b.head = v(0, 0, 0.02); b.tuck = 0.04; b.hips = -42; b.rearHeel = 0.005; b.drop = 0.06; b.root = v(-0.02, 0, 0.08); }));
    case 'pivot': // turn on the ball of the lead foot, the way a lead hook turns; the rear foot swings round
      return there(with_((b) => { b.turn = -58; }));
    case 'stepBack': // rear foot first, then the lead foot follows: the stance moves back intact
      return [{ u: 0, b: stance() },
        { u: 1, b: with_((b) => { b.root = v(0, 0, 0.26); b.leadFoot.z += 0.26; b.rearFoot.z += 0.26; }), w: { rear: [0, 0.52], hips: [0.08, 0.92], chest: [0.08, 0.92], arm: [0.08, 0.92], lead: [0.45, 1] } },
        { u: 2, b: stance(), w: { lead: [0, 0.52], hips: [0.08, 0.92], chest: [0.08, 0.92], arm: [0.08, 0.92], rear: [0.45, 1] } }];
    default: return [{ u: 0, b: stance() }, { u: 2, b: stance() }];
  }
}

// --- interpolation: every body parameter is one channel of a monotone cubic (no overshoot, no stops
// where a part passes through a key) ---
const CH: [Group, (b: Body) => number, (b: Body, x: number) => void][] = [];
const num = (g: Group, k: 'hips' | 'chest' | 'drop' | 'tilt' | 'liftL' | 'liftR' | 'tuck' | 'leadPivot' | 'rearPivot' | 'rearHeel' | 'turn') =>
  CH.push([g, (b) => b[k] ?? 0, (b, x) => { b[k] = x; }]);
const vec = (g: Group, k: 'lean' | 'head' | 'leadFoot' | 'rearFoot' | 'root') => {
  for (const a of ['x', 'y', 'z'] as const) CH.push([g, (b) => b[k]?.[a] ?? 0, (b, x) => { (b[k] as Vec3)[a] = x; }]);
};
num('hips', 'hips'); num('hips', 'drop'); num('hips', 'turn'); vec('hips', 'root');
num('chest', 'chest'); num('chest', 'tilt'); vec('chest', 'lean'); vec('chest', 'head'); num('chest', 'tuck');
num('arm', 'liftL'); num('arm', 'liftR');
num('lead', 'leadPivot'); num('rear', 'rearPivot'); num('rear', 'rearHeel');
const LEAD_FOOT = CH.length; vec('lead', 'leadFoot');
const REAR_FOOT = CH.length; vec('rear', 'rearFoot');
const HAND0 = CH.length; // then per hand: weight off the guard, position, elbow hint

interface Track { t: number[]; y: number[]; m: number[] }
const motions = new Map<DemoMove, Track[]>();

function track(keys: Key[], g: Group, val: (k: number) => number): Track {
  const t = [keys[0].u], y = [val(0)];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1].u, L = keys[i].u - a, w = keys[i].w?.[g];
    if (w && w[0] > 0.001) { t.push(a + L * w[0]); y.push(val(i - 1)); }
    t.push(w ? a + L * w[1] : keys[i].u); y.push(val(i));
    if (w && w[1] < 0.999) { t.push(keys[i].u); y.push(val(i)); }
  }
  const n = t.length, d = t.slice(1).map((x, i) => (y[i + 1] - y[i]) / (x - t[i])), m = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) if (d[i - 1] * d[i] > 0) {
    const h0 = t[i] - t[i - 1], h1 = t[i + 1] - t[i], a = 2 * h1 + h0, b = h1 + 2 * h0;
    m[i] = (a + b) / (a / d[i - 1] + b / d[i]);
  }
  return { t, y, m };
}
function at(k: Track, u: number): number {
  const { t, y, m } = k, n = t.length;
  if (u <= t[0]) return y[0];
  if (u >= t[n - 1]) return y[n - 1];
  let i = 0;
  while (u > t[i + 1]) i++;
  const h = t[i + 1] - t[i], s = (u - t[i]) / h, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h * m[i] + (3 * s2 - 2 * s3) * y[i + 1] + (s3 - s2) * h * m[i + 1];
}

function motionOf(move: DemoMove): Track[] {
  const have = motions.get(move);
  if (have) return have;
  const keys = keysOf(move);
  const tracks = CH.map(([g, get]) => track(keys, g, (i) => get(keys[i].b)));
  for (const side of ['l', 'r'] as const) {
    const tgt = keys.map((k) => (side === 'l' ? k.b.lw : k.b.rw));
    const near = (i: number) => { for (let d = 0; d < keys.length; d++) { const q = tgt[i - d] ?? tgt[i + d]; if (q) return q; } return v(0, 0, 0); };
    const bend = keys.map((k) => norm((side === 'l' ? k.b.lBend : k.b.rBend) ?? v(side === 'l' ? 0.35 : -0.35, 1, 0.1)));
    tracks.push(track(keys, 'arm', (i) => (tgt[i] ? 1 : 0)));
    for (const a of ['x', 'y', 'z'] as const) tracks.push(track(keys, 'arm', (i) => near(i)[a]));
    for (const a of ['x', 'y', 'z'] as const) tracks.push(track(keys, 'arm', (i) => bend[i][a]));
  }
  motions.set(move, tracks);
  return tracks;
}

/** Small movements that keep a fighter alive between moves. */
export interface Life { t: number; amount: number }

/** The fighter at progress u (0 → 1 out, 1 → 2 back) of a move. */
export function sampleMove(move: DemoMove, u: number, southpaw = false, life?: Life): Pose {
  const p = build(bodyAt(move, u, southpaw, life));
  return southpaw ? finish([p], true)[0] : p;
}

/** The same as body parameters, always orthodox (hands resolved to positions). */
export function bodyAt(move: DemoMove, u: number, southpaw = false, life?: Life): Body {
  // slips are named by direction (left is left, as the engine grades it), not by lead and rear side:
  // mirroring a southpaw's slip left means mirroring the orthodox slip right
  const m = !southpaw ? move : move === 'slipLeft' ? 'slipRight' : move === 'slipRight' ? 'slipLeft' : move;
  const tr = motionOf(m), b = stance();
  b.root = v(0, 0, 0);
  for (let i = 0; i < CH.length; i++) CH[i][2](b, at(tr[i], u));
  // a foot that travels comes off the floor, in proportion to its speed
  const lift = (i: number) => {
    const e = 0.02;
    return Math.min(0.045, (Math.hypot(at(tr[i], u + e) - at(tr[i], u - e), at(tr[i + 2], u + e) - at(tr[i + 2], u - e)) / (2 * e)) * 0.06);
  };
  b.leadLift = lift(LEAD_FOOT); b.rearLift = lift(REAR_FOOT);
  if (b.turn) b.rearLift = Math.max(b.rearLift, 0.03 * Math.sin(Math.PI * Math.min(1, Math.abs(b.turn) / 58)));
  if (life && life.amount > 0) {
    const { t, amount: k } = life;
    b.drop += k * 0.011 * (0.5 - 0.5 * Math.cos(t * 2.3 * Math.PI));
    b.root.x += k * 0.012 * Math.sin(t * 2.1); b.root.z += k * 0.01 * Math.sin(t * 1.3 + 1);
    b.lean.x += k * 0.008 * Math.sin(t * 2.1 - 0.5); b.chest += k * 2.2 * Math.sin(t * 1.3 + 0.4);
  }
  // hands: on the guard, which moves with the head, or on their way to a target
  const turn = b.turn ?? 0;
  b.turn = 0; b.lw = b.rw = null;
  const g = build(b);
  for (const left of [true, false]) {
    const o = left ? HAND0 : HAND0 + 7, w = at(tr[o], u), q = v(at(tr[o + 1], u), at(tr[o + 2], u), at(tr[o + 3], u));
    const h = add(mul(g[left ? LM.leftWrist : LM.rightWrist], 1 - w), mul(q, w));
    if (life) { h.y += life.amount * 0.006 * Math.sin(life.t * 4.3 + (left ? 0 : 1)); h.z += life.amount * 0.005 * Math.sin(life.t * 3.1); }
    const bend = v(at(tr[o + 4], u), at(tr[o + 5], u), at(tr[o + 6], u));
    if (left) { b.lw = h; b.lBend = bend; } else { b.rw = h; b.rBend = bend; }
  }
  b.turn = turn;
  return b;
}

/** How far (0..1) the palm is turned towards the fighter's own face: uppercuts land that way. */
export function palmUp(move: DemoMove, u: number): number {
  if (!move.endsWith('Uppercut')) return 0;
  const s = u <= 1 ? Math.min(1, u / 0.4) : Math.max(0, 1 - (u - 1) / 0.6);
  return s * s * (3 - 2 * s);
}

/** Durations in ms at real speed: out, hold, back, rest. */
export function moveTiming(move: DemoMove): { out: number; hold: number; back: number; rest: number } {
  if (move.startsWith('jab')) return { out: 380, hold: 90, back: 460, rest: 750 };
  if (/Hook|Uppercut/.test(move)) return { out: 620, hold: 110, back: 560, rest: 800 };
  if (move.startsWith('cross')) return { out: 480, hold: 100, back: 540, rest: 800 };
  if (move === 'roll') return { out: 620, hold: 0, back: 680, rest: 700 };
  if (move === 'pivot' || move === 'stepBack') return { out: 620, hold: 500, back: 700, rest: 600 };
  if (move === 'guard') return { out: 1400, hold: 300, back: 1400, rest: 0 };
  return { out: 480, hold: 220, back: 560, rest: 650 };
}

/** Key poses for a demo move (start, the keys on the way out, full extension), orthodox unless southpaw. */
export function techniqueKeys(move: DemoMove, southpaw = false): Pose[] {
  const us = keysOf(move).map((k) => k.u).filter((u) => u <= 1);
  if (us.length < 2) us.push(1);
  return us.map((u) => sampleMove(move, u, southpaw));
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

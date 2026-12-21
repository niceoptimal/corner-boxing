// Landmark clean-up, in this order:
//  0. a body that "turns round" for a few frames mid-punch is turned back (turnRepair.ts);
//     and a resting hand pulled along by a fist passing in front of it stays put (dragRepair.ts);
//  1. repair: arms swapped left/right for a few frames are swapped back, and a wrist or elbow
//     that teleports (snaps to the face or the other glove) is held until it proves it's real;
//  2. smoothing: a speed-adaptive low-pass (One Euro family). Still points are smoothed hard, fast
//     ones pass almost untouched.
// Everything is in seconds and metres, never in frames, so 12 fps and 60 fps behave the same.
import { LM } from './landmarks';
import { DragRepair } from './dragRepair';
import { TurnRepair } from './turnRepair';
import type { Landmark, PoseFrame } from './types';

export const SMOOTH_OPTS = { depthTrust: true, repair: true, turn: true, drag: true };
const depthTrust = (vis: number | undefined) => (vis === undefined ? 1 : 0.3 + 0.7 * Math.min(1, Math.max(0, (vis - 0.25) / 0.45)));
const TAU = 2 * Math.PI;
const alpha = (cutoff: number, dt: number) => { const k = TAU * cutoff * dt; return k / (1 + k); };

interface FilterOpts {
  /** cut-off at rest, Hz */
  min: number;
  /** Hz gained per unit/s of speed above `dead` */
  beta: number;
  /** speeds below this are tracking jitter, not movement (units/s) */
  dead: number;
}
/** Speed estimate cut-off. The classic 1 Hz reacts ~160 ms late, which is longer than a jab. */
const SPEED_HZ = 7;
const MAX_HZ = 60;

class LandmarkSetFilter {
  private x = new Float64Array(0); // filtered value
  private raw = new Float64Array(0); // last raw value
  private d = new Float64Array(0); // filtered derivative
  private primed = false;
  constructor(private o: FilterOpts) {}
  reset() { this.primed = false; }
  apply(lms: Landmark[], dt: number): Landmark[] {
    const n = lms.length * 3;
    if (this.x.length !== n) { this.x = new Float64Array(n); this.raw = new Float64Array(n); this.d = new Float64Array(n); this.primed = false; }
    const { x, d, raw, o } = this;
    if (!this.primed || dt <= 0 || dt > 0.5) {
      this.primed = true;
      for (let i = 0; i < lms.length; i++) { const p = lms[i], k = i * 3; x[k] = raw[k] = p.x; x[k + 1] = raw[k + 1] = p.y; x[k + 2] = raw[k + 2] = p.z; d[k] = d[k + 1] = d[k + 2] = 0; }
      return lms.map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility }));
    }
    const ad = alpha(SPEED_HZ, dt);
    const out: Landmark[] = new Array(lms.length);
    for (let i = 0; i < lms.length; i++) {
      const p = lms[i], k = i * 3;
      d[k] += ad * ((p.x - raw[k]) / dt - d[k]);
      d[k + 1] += ad * ((p.y - raw[k + 1]) / dt - d[k + 1]);
      d[k + 2] += ad * ((p.z - raw[k + 2]) / dt - d[k + 2]);
      raw[k] = p.x; raw[k + 1] = p.y; raw[k + 2] = p.z;
      // One speed for the whole point: a fist moving sideways must not lag in depth.
      const planar = Math.hypot(d[k], d[k + 1]), speed = Math.hypot(planar, 0.7 * d[k + 2]);
      const cut = Math.min(MAX_HZ, o.min + o.beta * Math.max(0, speed - o.dead));
      const a = alpha(cut, dt);
      // Depth of a half-hidden point (far arm when side-on to the camera) is the noisiest number
      // the tracker gives; smooth it harder the less visible the point is. x/y stay fast.
      const az = alpha(cut * (SMOOTH_OPTS.depthTrust ? depthTrust(p.visibility) : 1), dt);
      x[k] += a * (p.x - x[k]); x[k + 1] += a * (p.y - x[k + 1]); x[k + 2] += az * (p.z - x[k + 2]);
      out[i] = { x: x[k], y: x[k + 1], z: x[k + 2], visibility: p.visibility };
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------- repair ---
const ARM_PAIRS: [number, number][] = [[LM.leftElbow, LM.rightElbow], [LM.leftWrist, LM.rightWrist], [LM.leftPinky, LM.rightPinky], [LM.leftIndex, LM.rightIndex], [LM.leftThumb, LM.rightThumb]];
const LEFT_ARM = [LM.leftElbow, LM.leftWrist, LM.leftPinky, LM.leftIndex, LM.leftThumb];
const RIGHT_ARM = [LM.rightElbow, LM.rightWrist, LM.rightPinky, LM.rightIndex, LM.rightThumb];
/** Amateur fists stay under this relative to the shoulder (m/s); a jump beyond it is a tracking error. */
const MAX_WRIST_SPEED = 10;
/** ...and not on jumps too small to matter. */
const MIN_TELEPORT = 0.2;
/** A "wrong" reading that persists this long is the truth. */
const MAX_REPAIR_MS = 180;

const d3 = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

class ArmRepair {
  private prev: PoseFrame | null = null;
  private swappedSince = 0;
  private heldSince: [number, number] = [0, 0];
  reset() { this.prev = null; this.swappedSince = 0; this.heldSince = [0, 0]; }

  /** `free`: an arm (0 = left) whose jump is known to be real */
  apply(f: PoseFrame, free: 0 | 1 | null = null): PoseFrame {
    const p = this.prev;
    if (!p || f.t - p.t > 400 || f.world.length < 33) { this.reset(); this.prev = f; return f; }
    let world = f.world, image = f.image;
    const w = p.world;
    // Swapped arms: both elbows and both wrists fit last frame far better the other way round.
    const [le, re, lw, rw] = [LM.leftElbow, LM.rightElbow, LM.leftWrist, LM.rightWrist];
    const keep = d3(world[le], w[le]) + d3(world[re], w[re]) + d3(world[lw], w[lw]) + d3(world[rw], w[rw]);
    const swap = d3(world[le], w[re]) + d3(world[re], w[le]) + d3(world[lw], w[rw]) + d3(world[rw], w[lw]);
    if (free === null && keep > 0.45 && swap < keep * 0.4 && (!this.swappedSince || f.t - this.swappedSince < MAX_REPAIR_MS)) {
      if (!this.swappedSince) this.swappedSince = f.t;
      world = world.slice(); image = image.slice();
      for (const [a, b] of ARM_PAIRS) { const x = world[a]; world[a] = world[b]; world[b] = x; const y = image[a]; image[a] = image[b]; image[b] = y; }
    } else this.swappedSince = 0;
    // Teleports: one arm jumps further than an arm can move in this time.
    const dt = Math.max(0.008, (f.t - p.t) / 1000), limit = Math.max(MIN_TELEPORT, MAX_WRIST_SPEED * dt);
    for (const side of [0, 1] as const) {
      const ids = side ? RIGHT_ARM : LEFT_ARM, wi = ids[1];
      const body = side ? LM.rightShoulder : LM.leftShoulder;
      // relative to the shoulder, so a camera bump or a re-detected body isn't a teleport
      const jump = Math.hypot(world[wi].x - w[wi].x - (world[body].x - w[body].x), world[wi].y - w[wi].y - (world[body].y - w[body].y), 0.6 * (world[wi].z - w[wi].z - (world[body].z - w[body].z)));
      if (side !== free && jump > limit && (!this.heldSince[side] || f.t - this.heldSince[side] < MAX_REPAIR_MS * 0.6)) {
        if (!this.heldSince[side]) this.heldSince[side] = f.t;
        if (world === f.world) { world = world.slice(); image = image.slice(); }
        for (const i of ids) { world[i] = { ...w[i], visibility: f.world[i].visibility }; image[i] = { ...p.image[i], visibility: f.image[i].visibility }; }
      } else this.heldSince[side] = 0;
    }
    const out = world === f.world ? f : { ...f, world, image };
    this.prev = out;
    return out;
  }
}

/** Gaps shorter than this keep their history: the tracker drops single frames all the time. */
const GAP_RESET_MS = 400;

export class PoseSmoother {
  // World coords are metres, image coords 0..1 (same feel, scaled speeds).
  private world = new LandmarkSetFilter({ min: 3.5, beta: 9, dead: 0.2 });
  private image = new LandmarkSetFilter({ min: 3.5, beta: 25, dead: 0.05 });
  private turn = new TurnRepair();
  private drag = new DragRepair();
  private repair = new ArmRepair();
  private lastT: number | null = null;
  /** boxing: repair what fists crossing the body do to the landmarks. Off for push-ups and the like. */
  boxing = true;
  /** the arm (0 = left) whose swing just made the pose model see the body the wrong way round */
  get crossing(): 0 | 1 | null { return SMOOTH_OPTS.turn && this.boxing ? this.turn.active : null; }

  reset() { this.world.reset(); this.image.reset(); this.turn.reset(); this.drag.reset(); this.repair.reset(); this.lastT = null; }

  /** No pose this frame. Short dropouts are bridged; long ones start afresh. */
  miss(t: number) { if (this.lastT !== null && t - this.lastT > GAP_RESET_MS) this.reset(); }

  apply(raw: PoseFrame): PoseFrame {
    if (this.lastT !== null && (raw.t - this.lastT > GAP_RESET_MS || raw.t < this.lastT)) this.reset();
    const turned = SMOOTH_OPTS.turn && this.boxing ? this.turn.apply(raw) : raw;
    const facing = SMOOTH_OPTS.drag && this.boxing ? this.drag.apply(turned) : turned;
    const frame = SMOOTH_OPTS.repair ? this.repair.apply(facing, this.crossing) : facing;
    const dt = this.lastT === null ? 0 : (raw.t - this.lastT) / 1000;
    this.lastT = raw.t;
    return { ...frame, world: this.world.apply(frame.world, dt), image: this.image.apply(frame.image, dt) };
  }
}

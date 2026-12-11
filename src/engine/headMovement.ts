// Head-movement detection (slips, ducks, rolls, pull-backs).
//
// Measured in the IMAGE, against a slowly-following baseline. The phone doesn't move, so a
// duck (knees bend, whole body drops) shows up as the head dropping in the picture. The old
// version measured the head relative to the hips, which also drop when you duck, so it never
// saw the duck.
//
// Units: image torso lengths (shoulder mid → hip mid), so it works at any distance.
import { LM } from './landmarks';
import type { HeadMoveEvent, HeadMoveType, Landmark, PoseFrame } from './types';

export const HEAD_THRESHOLDS = {
  duck: 0.24, // head drop
  slipRel: 0.2, // head shift sideways relative to the hips (lean)
  slipAbs: 0.3, // head shift sideways in the picture (lean + step)
  pull: 0.35, // head back (world z, shoulder widths)

  maxHoldMs: 2500, // held longer than this = new position, re-baseline
};

export interface HeadOffset {
  /** + = toward the person's LEFT */
  lat: number;
  latRel: number;
  /** + = down */
  drop: number;
  /** + = away from the camera (shoulder widths) */
  back: number;
}

interface Pos { hx: number; hy: number; relX: number; z: number }

export class HeadMovementDetector {
  private base: Pos | null = null;
  private scale = 0;
  private lastT = 0;
  private active = false;
  private activeSince = 0;
  private emitted = false;
  private cur: HeadOffset | null = null;
  private peak = { lat: 0, minLat: 0, drop: 0, back: 0 };

  reset() { this.base = null; this.active = false; this.cur = null; }

  /** Current offset from neutral (for live checks, e.g. "has the head moved off the line"). */
  offset(): HeadOffset | null { return this.cur; }

  update(frame: PoseFrame, worldBackZ: number | null, opts: { suppress?: boolean } = {}): HeadMoveEvent | null {
    const im = frame.image;
    const t = frame.t;
    const pos = measure(im, frame.aspect ?? 0.75, worldBackZ);
    if (!pos) return null;
    const { p, torso } = pos;
    const dt = this.lastT ? Math.min(200, Math.max(1, t - this.lastT)) : 33;
    this.lastT = t;
    if (!this.base) { this.base = { ...p }; this.scale = torso; this.cur = { lat: 0, latRel: 0, drop: 0, back: 0 }; return null; }

    const s = this.scale || torso;
    // Person faces the camera: their left is image +x (camera frames are not mirrored).
    const o: HeadOffset = {
      lat: (p.hx - this.base.hx) / s,
      latRel: (p.relX - this.base.relX) / s,
      drop: (p.hy - this.base.hy) / s,
      back: p.z - this.base.z,
    };
    this.cur = o;
    const T = HEAD_THRESHOLDS;
    const latScore = Math.max(Math.abs(o.latRel) / T.slipRel, Math.abs(o.lat) / T.slipAbs);
    const dropScore = o.drop / T.duck;
    const backScore = o.back / T.pull;

    if (!this.active) {
      // Baseline follows slowly (time constant ~1.2 s) so stance drift and stepping around don't count.
      const a = 1 - Math.exp(-dt / 1200);
      this.base = {
        hx: this.base.hx + a * (p.hx - this.base.hx),
        hy: this.base.hy + a * (p.hy - this.base.hy),
        relX: this.base.relX + a * (p.relX - this.base.relX),
        z: this.base.z + a * (p.z - this.base.z),
      };
      this.scale = this.scale + a * (torso - this.scale);
      if (!opts.suppress && (latScore >= 1 || dropScore >= 1 || backScore >= 1)) {
        this.active = true;
        this.activeSince = t;
        this.emitted = false;
        this.peak = { lat: Math.max(0, o.lat), minLat: Math.min(0, o.lat), drop: Math.max(0, o.drop), back: Math.max(0, o.back) };
      } else return null;
    }

    this.peak.lat = Math.max(this.peak.lat, o.lat);
    this.peak.minLat = Math.min(this.peak.minLat, o.lat);
    this.peak.drop = Math.max(this.peak.drop, o.drop);
    this.peak.back = Math.max(this.peak.back, o.back);

    let ev: HeadMoveEvent | null = null;
    // Emit straight away (the moment the head is off the line), so pads/defense react instantly.
    if (!this.emitted) {
      const type = classifyHeadMove(o, latScore, dropScore, backScore);
      if (type) {
        this.emitted = true;
        ev = { kind: 'head', type, t, magnitude: Math.max(Math.abs(o.lat), Math.abs(o.latRel), o.drop, o.back) };
      }
    }
    const home = Math.max(latScore, dropScore, backScore) < 0.4;
    if (home) this.active = false;
    else if (t - this.activeSince > T.maxHoldMs) {
      // Stayed there: that's the new neutral.
      this.active = false;
      this.base = { ...p };
      this.scale = torso;
    }
    return ev;
  }
}

function measure(im: Landmark[], aspect: number, z: number | null): { p: Pos; torso: number } | null {
  if (!im || im.length < 33) return null;
  const X = (i: number) => im[i].x * aspect, Y = (i: number) => im[i].y;
  // Head point: nose + ears (more stable than the nose alone when the head turns).
  const hx = (X(LM.nose) * 2 + X(LM.leftEar) + X(LM.rightEar)) / 4;
  const hy = (Y(LM.nose) * 2 + Y(LM.leftEar) + Y(LM.rightEar)) / 4;
  const hipX = (X(LM.leftHip) + X(LM.rightHip)) / 2, hipY = (Y(LM.leftHip) + Y(LM.rightHip)) / 2;
  const shX = (X(LM.leftShoulder) + X(LM.rightShoulder)) / 2, shY = (Y(LM.leftShoulder) + Y(LM.rightShoulder)) / 2;
  const sw = Math.hypot(X(LM.leftShoulder) - X(LM.rightShoulder), Y(LM.leftShoulder) - Y(LM.rightShoulder));
  const torso = Math.max(Math.hypot(shX - hipX, shY - hipY), sw * 1.1, 0.02);
  return { p: { hx, hy, relX: hx - hipX, z: z ?? 0 }, torso };
}

export function classifyHeadMove(o: HeadOffset, latScore: number, dropScore: number, backScore: number): HeadMoveType | null {
  if (dropScore >= 1) return latScore >= 0.8 ? 'roll' : 'duck';
  if (latScore >= 1) {
    const dir = Math.abs(o.latRel) / HEAD_THRESHOLDS.slipRel >= Math.abs(o.lat) / HEAD_THRESHOLDS.slipAbs ? o.latRel : o.lat;
    return dir >= 0 ? 'slipLeft' : 'slipRight';
  }
  if (backScore >= 1) return 'pullBack';
  return null;
}

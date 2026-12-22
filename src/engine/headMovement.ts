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
  slipAbs: 0.3, // head shift sideways in the picture (lean + step)...
  slipMinLean: 0.1, // ...which only counts with some lean in it: a side step isn't a slip
  pull: 0.27, // head back (world z, shoulder widths)
  decideMs: 70, // once off the line, wait this long to see whether a slip turns into a roll
  // While a hand is out, the punch itself turns and leans the body: then it takes a clearer move.
  // (The shoulders turning in look just like a pull back, so that one isn't read at all then.)
  punchLat: 1.25, punchDrop: 1.4, punchBack: Infinity,
  punchDrift: 2, // and the neutral position follows this much faster, so the turn of a punch wears off
  sway: 0.5, // someone who sways from side to side all the time has to go this much further than their sway
  gapMs: 500, // not seen for this long: wherever you are now is the new neutral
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

/** `own` = head sideways from the hips along the person's own left–right axis (world landmarks) */
interface Pos { hx: number; hy: number; relX: number; own: number | null; z: number }
/** Two views of the same shift: believe only what both agree on. */
const agree = (a: number, b: number | null) => (b === null ? a : a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b);

export class HeadMovementDetector {
  private base: Pos | null = null;
  private scale = 0;
  private lastT = 0;
  private active = false;
  private activeSince = 0;
  private emitted = false;
  /** how far they sway without meaning anything by it (mean size, in slips) */
  private swaying = 0;
  private cur: HeadOffset | null = null;
  private peak = { lat: 0, minLat: 0, drop: 0, back: 0 };

  reset() { this.swaying = 0; this.base = null; this.active = false; this.cur = null; }

  /** Current offset from neutral (for live checks, e.g. "has the head moved off the line"). */
  offset(): HeadOffset | null { return this.cur; }

  update(frame: PoseFrame, worldBackZ: number | null, opts: { punching?: boolean } = {}): HeadMoveEvent | null {
    const im = frame.image;
    const t = frame.t;
    const pos = measure(im, frame.world, frame.aspect ?? 0.75, worldBackZ);
    if (!pos) return null;
    const { p, torso } = pos;
    if (this.lastT && (t - this.lastT > HEAD_THRESHOLDS.gapMs || t < this.lastT)) { this.base = null; this.active = false; }
    const dt = this.lastT ? Math.min(200, Math.max(1, t - this.lastT)) : 33;
    this.lastT = t;
    if (!this.base) { this.base = { ...p }; this.scale = torso; this.cur = { lat: 0, latRel: 0, drop: 0, back: 0 }; return null; }

    const s = this.scale || torso;
    // Person faces the camera: their left is image +x (camera frames are not mirrored).
    const o: HeadOffset = {
      lat: (p.hx - this.base.hx) / s,
      // The head sits in front of the hips, so just turning moves it sideways in the picture;
      // along the person's own axis turning does nothing. A slip shows in both.
      latRel: agree((p.relX - this.base.relX) / s, p.own === null || this.base.own === null ? null : p.own - this.base.own),
      drop: (p.hy - this.base.hy) / s,
      back: p.z - this.base.z,
    };
    this.cur = o;
    const T = HEAD_THRESHOLDS;
    const latScore = latScoreOf(o);
    const dropScore = o.drop / T.duck;
    const backScore = o.back / T.pull;

    if (!this.active) {
      // Baseline follows slowly (time constant ~1.2 s) so stance drift and stepping around don't count.
      const a = 1 - Math.exp((-dt / 1200) * (opts.punching ? T.punchDrift : 1));
      this.base = {
        hx: this.base.hx + a * (p.hx - this.base.hx),
        hy: this.base.hy + a * (p.hy - this.base.hy),
        relX: this.base.relX + a * (p.relX - this.base.relX),
        own: p.own === null || this.base.own === null ? p.own : this.base.own + a * (p.own - this.base.own),
        z: this.base.z + a * (p.z - this.base.z),
      };
      this.scale = this.scale + a * (torso - this.scale);
      const wide = 1 + T.sway * Math.min(0.5, this.swaying);
      this.swaying += (1 - Math.exp(-dt / 5000)) * (latScore - this.swaying);
      const [kl, kd, kb] = opts.punching ? [T.punchLat * wide, T.punchDrop, T.punchBack] : [wide, 1, 1];
      if (latScore >= kl || dropScore >= kd || backScore >= kb) {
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
      // A roll starts out looking like a slip or a duck; give it a moment to show.
      if (type && (type === 'roll' || t - this.activeSince >= T.decideMs)) {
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

function ownLateral(w: Landmark[] | undefined): number | null {
  if (!w || w.length < 33) return null;
  const a = (i: number, j: number, k: 'x' | 'y' | 'z') => (w[i][k] + w[j][k]) / 2;
  // left–right axis: hips and shoulders together (punching turns the shoulders, depth noise shakes the hips)
  const ax = w[LM.leftHip].x - w[LM.rightHip].x + 0.5 * (w[LM.leftShoulder].x - w[LM.rightShoulder].x);
  const az = w[LM.leftHip].z - w[LM.rightHip].z + 0.5 * (w[LM.leftShoulder].z - w[LM.rightShoulder].z);
  const l = Math.hypot(ax, az);
  const hx = a(LM.leftHip, LM.rightHip, 'x'), hy = a(LM.leftHip, LM.rightHip, 'y'), hz = a(LM.leftHip, LM.rightHip, 'z');
  const torso = Math.hypot(a(LM.leftShoulder, LM.rightShoulder, 'x') - hx, a(LM.leftShoulder, LM.rightShoulder, 'y') - hy, a(LM.leftShoulder, LM.rightShoulder, 'z') - hz);
  if (l < 0.05 || torso < 0.15) return null;
  return ((a(LM.leftEar, LM.rightEar, 'x') - hx) * ax + (a(LM.leftEar, LM.rightEar, 'z') - hz) * az) / l / torso;
}

function measure(im: Landmark[], world: Landmark[] | undefined, aspect: number, z: number | null): { p: Pos; torso: number } | null {
  if (!im || im.length < 33) return null;
  const X = (i: number) => im[i].x * aspect, Y = (i: number) => im[i].y;
  // Head point: nose + ears (more stable than the nose alone when the head turns).
  const hx = (X(LM.nose) * 2 + X(LM.leftEar) + X(LM.rightEar)) / 4;
  const hy = (Y(LM.nose) * 2 + Y(LM.leftEar) + Y(LM.rightEar)) / 4;
  const hipX = (X(LM.leftHip) + X(LM.rightHip)) / 2, hipY = (Y(LM.leftHip) + Y(LM.rightHip)) / 2;
  const shX = (X(LM.leftShoulder) + X(LM.rightShoulder)) / 2, shY = (Y(LM.leftShoulder) + Y(LM.rightShoulder)) / 2;
  const sw = Math.hypot(X(LM.leftShoulder) - X(LM.rightShoulder), Y(LM.leftShoulder) - Y(LM.rightShoulder));
  const torso = Math.max(Math.hypot(shX - hipX, shY - hipY), sw * 1.1, 0.02);
  return { p: { hx, hy, relX: hx - hipX, own: ownLateral(world), z: z ?? 0 }, torso };
}

/** How far off the line sideways, 1 = a slip. */
function latScoreOf(o: HeadOffset): number {
  const T = HEAD_THRESHOLDS, rel = Math.abs(o.latRel);
  const step = rel >= T.slipMinLean && Math.sign(o.latRel) === Math.sign(o.lat) ? Math.abs(o.lat) / T.slipAbs : 0;
  return Math.max(rel / T.slipRel, step);
}

export function classifyHeadMove(o: HeadOffset, latScore: number, dropScore: number, backScore: number): HeadMoveType | null {
  if (dropScore >= 1) return latScore >= 1.05 ? 'roll' : 'duck';
  if (latScore >= 1 && latScore >= backScore) {
    return o.latRel >= 0 ? 'slipLeft' : 'slipRight';
  }
  if (backScore >= 1) return 'pullBack';
  return null;
}

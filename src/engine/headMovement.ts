// Head-movement detection (slips, ducks, rolls, pull-backs) from nose displacement
// relative to the hips, against a slowly-updated neutral baseline.
import type { FrameFeatures } from './features';
import type { HeadMoveEvent, HeadMoveType, Vec3 } from './types';

const TRIGGER = 0.32; // sw
const RESET = 0.14;
const PULL_TRIGGER = 0.4;

export class HeadMovementDetector {
  private base: Vec3 | null = null;
  private active = false;
  private maxLat = 0; private minLat = 0; private maxDrop = 0; private maxBack = 0;
  private settledSince = 0;
  private last: Vec3 | null = null;

  constructor(neutral?: Vec3 | null) { if (neutral) this.base = { ...neutral }; }

  reset() { this.active = false; this.maxLat = this.minLat = this.maxDrop = this.maxBack = 0; }

  /** displacement from neutral in sw: x + = person's left, y + = down, z + = away from camera */
  offset(ff: FrameFeatures): Vec3 | null {
    if (!this.base) return null;
    return { x: ff.headHip.x - this.base.x, y: ff.headHip.y - this.base.y, z: ff.headHip.z - this.base.z };
  }

  update(ff: FrameFeatures, guardUp: boolean): HeadMoveEvent | null {
    const h = ff.headHip;
    const moving = this.last ? Math.hypot(h.x - this.last.x, h.y - this.last.y) > 0.03 : true;
    this.last = h;
    if (!this.base) { this.base = { ...h }; return null; }
    // Re-learn neutral slowly while settled in guard.
    if (!this.active && guardUp && !moving) {
      if (!this.settledSince) this.settledSince = ff.t;
      if (ff.t - this.settledSince > 500) {
        const a = 0.03;
        this.base = { x: this.base.x + a * (h.x - this.base.x), y: this.base.y + a * (h.y - this.base.y), z: this.base.z + a * (h.z - this.base.z) };
      }
    } else this.settledSince = 0;

    const o = this.offset(ff)!;
    const mag = Math.max(Math.abs(o.x), o.y, o.z * 0.8);
    if (!this.active) {
      if (Math.abs(o.x) > TRIGGER || o.y > TRIGGER || o.z > PULL_TRIGGER) {
        this.active = true;
        this.maxLat = Math.max(0, o.x); this.minLat = Math.min(0, o.x); this.maxDrop = Math.max(0, o.y); this.maxBack = Math.max(0, o.z);
      }
      return null;
    }
    this.maxLat = Math.max(this.maxLat, o.x); this.minLat = Math.min(this.minLat, o.x);
    this.maxDrop = Math.max(this.maxDrop, o.y); this.maxBack = Math.max(this.maxBack, o.z);
    if (mag < RESET) {
      this.active = false;
      const type = classifyHeadMove(this.maxLat, this.minLat, this.maxDrop, this.maxBack);
      const magnitude = Math.max(this.maxLat, -this.minLat, this.maxDrop, this.maxBack);
      this.reset();
      return type ? { kind: 'head', type, t: ff.t, magnitude } : null;
    }
    return null;
  }
}

export function classifyHeadMove(maxLat: number, minLat: number, drop: number, back: number): HeadMoveType | null {
  const lat = Math.max(maxLat, -minLat);
  const latRange = maxLat - minLat;
  if (drop > TRIGGER && latRange > 0.3 && drop > lat * 0.6) return 'roll';
  if (drop > TRIGGER && drop >= lat) return 'duck';
  if (lat > TRIGGER) return maxLat >= -minLat ? 'slipLeft' : 'slipRight';
  if (back > PULL_TRIGGER) return 'pullBack';
  return null;
}

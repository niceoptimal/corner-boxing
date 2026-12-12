// One Euro filter for landmarks: smooths jitter when still, stays responsive when moving fast.
// Jitter on a held-out arm was producing fake punches; this removes most of it with ~1 frame of lag.
import type { Landmark, PoseFrame } from './types';

class OneEuro {
  private x: number | null = null;
  private dx = 0;
  constructor(private minCutoff: number, private beta: number, private dCutoff = 1) {}
  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  /** `trust` 0..1 scales how responsive the filter is (1 = normal). */
  filter(v: number, dt: number, trust = 1): number {
    if (this.x === null || dt <= 0 || dt > 0.5) { this.x = v; this.dx = 0; return v; }
    const ad = OneEuro.alpha(this.dCutoff, dt);
    const d = (v - this.x) / dt;
    this.dx = this.dx + ad * (d - this.dx);
    const a = OneEuro.alpha((this.minCutoff + this.beta * Math.abs(this.dx)) * trust, dt);
    this.x = this.x + a * (v - this.x);
    return this.x;
  }
}

export const SMOOTH_OPTS = { depthTrust: true };
const depthTrust = (vis: number | undefined) => (vis === undefined ? 1 : 0.3 + 0.7 * Math.min(1, Math.max(0, (vis - 0.25) / 0.45)));

class LandmarkSetFilter {
  private f: OneEuro[] = [];
  constructor(private minCutoff: number, private beta: number) {}
  apply(lms: Landmark[], dt: number): Landmark[] {
    if (this.f.length !== lms.length * 3) this.f = Array.from({ length: lms.length * 3 }, () => new OneEuro(this.minCutoff, this.beta));
    return lms.map((p, i) => ({
      x: this.f[i * 3].filter(p.x, dt),
      y: this.f[i * 3 + 1].filter(p.y, dt),
      // Depth of a half-hidden point (far arm when side-on to the camera) is the noisiest number
      // the tracker gives; smooth it harder the less visible the point is. x/y stay fast.
      z: this.f[i * 3 + 2].filter(p.z, dt, SMOOTH_OPTS.depthTrust ? depthTrust(p.visibility) : 1),
      visibility: p.visibility,
    }));
  }
}

export class PoseSmoother {
  // World coords are metres: beta tuned so a punch (several m/s) passes nearly unfiltered.
  private world = new LandmarkSetFilter(3, 4);
  // Image coords are 0..1: same feel, scaled speeds.
  private image = new LandmarkSetFilter(3, 12);
  private lastT: number | null = null;

  reset() { this.world = new LandmarkSetFilter(3, 4); this.image = new LandmarkSetFilter(3, 12); this.lastT = null; }

  apply(frame: PoseFrame): PoseFrame {
    const dt = this.lastT === null ? 0 : (frame.t - this.lastT) / 1000;
    this.lastT = frame.t;
    return { ...frame, world: this.world.apply(frame.world, dt), image: this.image.apply(frame.image, dt) };
  }
}

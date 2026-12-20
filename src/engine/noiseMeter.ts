// How much are the landmarks shaking right now? Dim light, a far-away phone or a busy background
// make the pose tracker jitter, and jitter can look like a fist. The detector asks for more
// certainty while it lasts. It can only make the detector stricter, never looser.
import type { PoseFrame } from './types';
import { clamp } from './landmarks';

export const NOISE = {
  /** shake (thousandths of a shoulder width) up to which nothing changes */
  from: 10,
  /** ...and over how much more the full effect builds up */
  span: 12,
  /** log-odds added to the certainty a punch needs */
  max: 1.3,
};
const JOINTS = [0, 11, 12, 23, 24]; // head and torso: these hardly move within a tenth of a second
const WINDOW_MS = 2500, MIN_MS = 1200, UPDATE_MS = 400, MIN_N = 20, SIZE = 160;

export class NoiseMeter {
  /** how much surer than usual the detector should be (log-odds, 0..NOISE.max) */
  strictness = 0;
  /** latest measurement, thousandths of a shoulder width (0 = not known yet) */
  level = 0;
  private a: PoseFrame | null = null;
  private b: PoseFrame | null = null;
  private v = new Float64Array(SIZE);
  private at = new Float64Array(SIZE).fill(-Infinity);
  private sorted = new Float64Array(SIZE);
  private n = 0;
  private since = -1;
  private next = 0;

  /** Feed the raw (unsmoothed) pose. */
  update(raw: PoseFrame | null) {
    const A = this.a, B = this.b;
    this.a = B; this.b = raw;
    if (!A || !B || !raw || B.t <= A.t || raw.t <= B.t || raw.t - A.t > 250) return;
    const a = A.world, b = B.world, c = raw.world, u = (B.t - A.t) / (raw.t - A.t);
    const sw = Math.hypot(b[11].x - b[12].x, b[11].y - b[12].y, b[11].z - b[12].z);
    if (!(sw > 0.1)) return;
    // How far the middle of three frames sits off the line between its neighbours: shake, not movement.
    let s = 0;
    for (const j of JOINTS) s += Math.abs(b[j].x - a[j].x - (c[j].x - a[j].x) * u) + Math.abs(b[j].y - a[j].y - (c[j].y - a[j].y) * u);
    const k = this.n++ % SIZE;
    this.v[k] = (s * 100) / sw; this.at[k] = raw.t;
    if (this.since < 0 || raw.t < this.since) { this.since = raw.t; this.next = raw.t + MIN_MS; }
    if (raw.t < this.next) return;
    this.next = raw.t + UPDATE_MS;
    let m = 0;
    for (let i = 0; i < SIZE; i++) if (raw.t - this.at[i] < WINDOW_MS) this.sorted[m++] = this.v[i];
    if (m < MIN_N) return;
    this.level = this.sorted.subarray(0, m).sort()[m >> 1];
    const want = clamp((this.level - NOISE.from) / NOISE.span, 0, 1) * NOISE.max;
    this.strictness = this.strictness ? this.strictness + (want - this.strictness) * 0.5 : want;
  }
}

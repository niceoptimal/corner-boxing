// Keeps the drawn skeleton in step with the body between tracker results. Results arrive late (the
// tracker needs time) and less often than the screen refreshes, so each point is carried forward
// along its measured motion for a short, strictly limited time. Visual only: punch detection
// always gets the real measurements.
interface Pt { x: number; y: number; visibility?: number }

export const PREDICT = {
  /** never look further ahead than this (ms) */
  maxHorizon: 60,
  /** a fist speeds up and stops within a few frames: assume motion dies away over this long (ms) */
  persist: 40,
  /** prediction fades in between these speeds (picture heights or widths per second), so a still body doesn't shimmer */
  slow: 0.08, fast: 0.4,
  /** landmark jitter between results, as a fraction of the picture */
  noise: 0.002,
  /** share of a movement's speed believed on its first frame, or when it suddenly turns */
  onset: 0.7,
  /** furthest a point may be carried, as a fraction of the picture */
  maxShift: 0.1,
  /** how quickly a correction is blended in (ms): gentle when still (hides jitter), near-instant when moving */
  blendStill: 70, blendFast: 6,
  /** no prediction across gaps longer than this (ms) */
  maxGap: 250,
  /** when the body is lost: hold this long, then fade out over `fade` (ms) */
  hold: 180, fade: 220,
};

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (v: number, a: number, b: number) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

export class PosePredictor {
  /** x,y pairs from the latest sample() */
  readonly out: Float32Array;
  readonly vis: Float32Array;
  private pos: Float64Array;
  private vel: Float64Array; // per ms, at the newest measurement
  private raw: Float64Array; // last measured segment velocity, per ms
  private acc: Float64Array; // per ms², only ever slowing down
  private off: Float64Array; // remaining correction between what was shown and what is now known
  private tau: Float64Array;
  private tPose = 0;
  private interval = 33;
  private count = 0; // measurements since the last reset
  private shown = false;
  private corrected = true;
  private lastSample = 0;
  private lastSeen = -1e9;

  constructor(private n = 33) {
    this.out = new Float32Array(n * 2);
    this.vis = new Float32Array(n);
    this.pos = new Float64Array(n * 2); this.vel = new Float64Array(n * 2); this.raw = new Float64Array(n * 2);
    this.acc = new Float64Array(n * 2); this.off = new Float64Array(n * 2);
    this.tau = new Float64Array(n);
  }

  reset() { this.count = 0; this.shown = false; this.lastSeen = -1e9; }

  /** A tracker result. `t` = the stamp of the camera frame it came from, `now` = the current time. */
  push(lm: readonly Pt[] | null, t: number, now: number) {
    if (!lm) return; // sample() keeps showing the last pose briefly, then alpha() fades it
    const dt = t - this.tPose;
    if (this.count && dt <= 0) return;
    if (this.count && (dt > PREDICT.maxGap || now - this.lastSeen > PREDICT.hold + PREDICT.fade)) { this.count = 0; this.shown = false; }
    if (this.count) this.interval += 0.2 * (dt - this.interval);
    // The same measurement noise looks like more speed the closer together the results are.
    const noise = this.count ? PREDICT.noise * 1000 / dt : 0;
    const slow = PREDICT.slow + noise, fast = PREDICT.fast + noise;
    for (let i = 0; i < this.n; i++) {
      const p = lm[i], a = i * 2, b = a + 1;
      this.vis[i] = p.visibility ?? 1;
      if (!this.count) {
        this.pos[a] = p.x; this.pos[b] = p.y;
        this.vel[a] = this.vel[b] = this.raw[a] = this.raw[b] = this.acc[a] = this.acc[b] = 0;
        this.tau[i] = PREDICT.blendStill;
        continue;
      }
      const px = this.raw[a], py = this.raw[b];
      const vx = (p.x - this.pos[a]) / dt, vy = (p.y - this.pos[b]) / dt;
      const s = Math.hypot(vx, vy), ps = Math.hypot(px, py);
      // Agreement with the previous step: steady motion is trusted, a sudden jump or turn only partly.
      const cos = s > 1e-9 && ps > 1e-9 ? (vx * px + vy * py) / (s * ps) : 0;
      const g = smooth(s * 1000, slow, fast);
      const moving = smooth(ps * 1000, slow * 0.7, fast * 0.7);
      const trust = this.count < 2 ? PREDICT.onset : PREDICT.onset + (1 - PREDICT.onset) * clamp(cos, 0, 1) * moving;
      const k = g * trust * (0.4 + 0.6 * smooth(this.vis[i], 0.3, 0.6));
      // Slowing down (end of a punch)? Then carry on slowing, and never past the stopping point.
      let ax = 0, ay = 0, v0 = 1;
      if (this.count >= 2 && cos > 0 && s < ps) {
        const slowing = (s - ps) / dt; // negative, along the motion
        const now0 = Math.max(0, s + slowing * dt * 0.5); // speed at the newest point, not mid-step
        v0 = now0 / s;
        ax = (vx / s) * slowing; ay = (vy / s) * slowing;
      }
      this.vel[a] = vx * v0 * k; this.vel[b] = vy * v0 * k;
      this.acc[a] = ax * k; this.acc[b] = ay * k;
      this.raw[a] = vx; this.raw[b] = vy;
      this.pos[a] = p.x; this.pos[b] = p.y;
      const m = Math.max(g, moving);
      this.tau[i] = PREDICT.blendStill + (PREDICT.blendFast - PREDICT.blendStill) * m;
    }
    this.count++;
    this.tPose = t;
    this.lastSeen = now;
    this.corrected = false;
  }

  /** Fills `out` with where each point should be drawn. `target` = the moment to show, on the same
   * clock as push()'s `t`; `now` = the current time. Returns false if there is nothing to draw. */
  sample(target: number, now: number): boolean {
    if (!this.count) return false;
    const h = PREDICT.persist * (1 - Math.exp(-clamp(target - this.tPose, 0, PREDICT.maxHorizon) / PREDICT.persist));
    const step = this.shown ? Math.max(0, now - this.lastSample) : 0;
    this.lastSample = now;
    for (let i = 0; i < this.n; i++) {
      const a = i * 2, b = a + 1;
      const vx = this.vel[a], vy = this.vel[b], ax = this.acc[a], ay = this.acc[b];
      const v = Math.hypot(vx, vy), dec = Math.hypot(ax, ay);
      const hh = dec > 0 ? Math.min(h, v / dec) : h;
      let dx = vx * hh + 0.5 * ax * hh * hh, dy = vy * hh + 0.5 * ay * hh * hh;
      const d = Math.hypot(dx, dy);
      if (d > PREDICT.maxShift) { dx *= PREDICT.maxShift / d; dy *= PREDICT.maxShift / d; }
      const x = this.pos[a] + dx, y = this.pos[b] + dy;
      if (!this.shown) this.off[a] = this.off[b] = 0;
      else {
        if (!this.corrected) { this.off[a] = this.out[a] - x; this.off[b] = this.out[b] - y; }
        const keep = Math.exp(-step / this.tau[i]);
        this.off[a] *= keep; this.off[b] *= keep;
      }
      this.out[a] = x + this.off[a]; this.out[b] = y + this.off[b];
    }
    this.corrected = this.shown = true;
    return true;
  }

  /** 1 while tracked, held briefly when lost, then fading to 0. */
  alpha(now: number): number {
    if (!this.count) return 0;
    const hold = Math.max(PREDICT.hold, this.interval * 2);
    return clamp(1 - (now - this.lastSeen - hold) / PREDICT.fade, 0, 1);
  }
}

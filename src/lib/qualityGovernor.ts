// Decides how much the 3D picture may cost, from what is actually measured. Pose tracking always
// wins: if it falls behind, the picture gives way first. Steps down quickly, back up cautiously,
// and backs off longer each time stepping up turned out to be too much.
export interface QualityLevel { pixelRatio: number; /** shortest time between 3D frames, ms (0 = every display frame) */ minGap: number }

export const LEVELS: QualityLevel[] = [
  { pixelRatio: 2, minGap: 0 },
  { pixelRatio: 1.6, minGap: 0 },
  { pixelRatio: 1.6, minGap: 30 },
  { pixelRatio: 1.3, minGap: 30 },
  { pixelRatio: 1, minGap: 30 },
];

export interface GovernorInput {
  /** a session is tracking for real (not the simulator) */
  tracking: boolean;
  /** pose results per second, and what the camera delivers (0 = not known yet) */
  trackingFps: number;
  cameraFps: number;
}

const WINDOW = 1000;          // judge once a second
const BAD_TO_DROP = 2;        // bad seconds in a row before stepping down
const GOOD_TO_RAISE = 6;      // good seconds before trying a step up
const MAX_WAIT = 120;         // longest wait between attempts (s)
const ENOUGH = 27;            // tracking fps that is fine for punches
const TRIAL = 5;              // a step up must survive this many seconds
const SETTLE = 60;            // pause after finding out that the picture isn't the problem (s)

export class QualityGovernor {
  level = 0;
  /** highest quality allowed: 2 (3D at 30 fps) when tracking has to share the main thread */
  best = 0;
  private winT = 0;
  private gaps = 0;
  private n = 0;
  private bad = 0;
  private good = 0;
  private need = GOOD_TO_RAISE;
  private sinceRaise = Infinity;
  private hold = 0;
  private before: { why: 'frames' | 'tracking'; value: number } | null = null;
  /** display gap that is normal here (Low Power Mode caps the screen at 30 fps) */
  private normalGap = 1000 / 60;

  constructor(private levels: QualityLevel[] = LEVELS) {}
  get quality(): QualityLevel { return this.levels[this.level]; }

  /** Call every display frame with the time since the previous one. True if the level changed. */
  frame(now: number, gap: number, x: Readonly<GovernorInput>): boolean {
    if (this.level < this.best) { this.level = this.best; return true; }
    if (!this.winT || gap > 300) { this.winT = now; this.gaps = this.n = 0; return false; } // start-up or a pause says nothing
    this.gaps += gap; this.n++;
    if (now - this.winT < WINDOW) return false;
    const avg = this.gaps / this.n;
    this.winT = now; this.gaps = this.n = 0;
    return this.judge(avg, x);
  }

  private judge(avg: number, x: Readonly<GovernorInput>): boolean {
    this.sinceRaise++;
    // Never blame the picture for a camera that only delivers 15 fps in a dark room.
    const want = Math.min(ENOUGH, x.cameraFps * 0.85);
    const known = x.tracking && x.trackingFps > 0 && x.cameraFps > 0;
    const lateTracking = known && x.trackingFps < want;
    const lateFrames = avg > this.normalGap * 1.35;
    if (this.hold > 0) { this.hold--; return false; }
    if (lateTracking || lateFrames) {
      this.good = 0;
      if (++this.bad < BAD_TO_DROP) return false;
      this.bad = 0;
      if (this.sinceRaise <= TRIAL) this.need = Math.min(MAX_WAIT, this.need * 2);
      this.sinceRaise = Infinity;
      const why = lateTracking ? 'tracking' : 'frames';
      const value = lateTracking ? x.trackingFps : avg;
      this.before ??= { why, value };
      if (this.level < this.levels.length - 1) { this.level++; return true; }
      return this.bottom(avg, x);
    }
    this.bad = 0;
    this.before = null;
    const roomy = avg < this.normalGap * 1.12 && (!known || x.trackingFps >= Math.min(want * 1.05, ENOUGH * 1.05));
    if (!roomy || this.level <= this.best) { if (!roomy) this.good = 0; return false; }
    if (++this.good < this.need) return false;
    this.good = 0;
    this.level--;
    this.sinceRaise = 0;
    return true;
  }

  /** Lowest level and still behind. If giving up quality bought nothing, the picture isn't the cause. */
  private bottom(avg: number, x: Readonly<GovernorInput>): boolean {
    const b = this.before!;
    const gained = b.why === 'frames' ? avg < b.value * 0.9 : x.trackingFps > b.value * 1.1;
    this.before = null;
    if (gained) return false;
    this.hold = SETTLE;
    // A steady 30 fps is most likely the screen's own cap: accept it, so quality can climb from here.
    if (b.why === 'frames') this.normalGap = Math.max(this.normalGap, Math.min(avg, 34));
    this.level = Math.min(2, this.levels.length - 1);
    return true;
  }
}

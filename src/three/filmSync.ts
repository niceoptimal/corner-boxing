// Keeps the 3D on the video's clock, never the other way round: seeking is imprecise on phones, and the
// picture on screen is what the user judges by.

/** Media time between two decoded pictures: follows the pictures it is told about, smooth in between. */
export class FilmClock {
  private media = NaN; private wall = 0; private out = NaN;
  /** no picture lasts longer than this in the video (ms), so the 3D is never further ahead */
  constructor(private ahead = 42) {}
  reset() { this.media = this.out = NaN; }
  /** a picture with this media time (ms) is on screen since `wall` */
  seen(media: number, wall: number) {
    if (media === this.media) return;
    if (!(Math.abs(media - this.out) < 250)) this.out = media; // a jump: follow at once
    this.media = media; this.wall = wall;
  }
  /** true if the player is further on than the pictures it has told about */
  stale(cur: number) { return !Number.isNaN(this.media) && cur > this.media + this.ahead + 25; }
  /** media time to draw at `wall`; NaN before the first picture */
  at(wall: number, rate: number): number {
    if (Number.isNaN(this.media)) return NaN;
    const want = this.media + Math.min(this.ahead, Math.max(0, wall - this.wall) * rate);
    // never backwards by a picture's jitter; stands still until the video has caught up
    return this.out = Math.max(this.out, want);
  }
}

type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (f: (now: number, m: { mediaTime: number }) => void) => number; cancelVideoFrameCallback?: (id: number) => void };

export class FilmSync {
  clock = new FilmClock();
  failed = false;
  /** true once a picture of the right moment is there */
  shown = false;
  readonly video: HTMLVideoElement;
  private v: FrameVideo; private rvfc = 0; private wait = 0; private tail = false; private rate = 0; private playAt = 0;
  /** offsetMs: the video's time at script time 0 */
  constructor(v: HTMLVideoElement, private offsetMs: number) {
    this.video = v; this.v = v as FrameVideo;
    if (this.v.requestVideoFrameCallback) { const on = (now: number, m: { mediaTime: number }) => { if (!this.v.seeking) this.clock.seen(m.mediaTime * 1000, now); this.rvfc = this.v.requestVideoFrameCallback!(on); }; this.rvfc = this.v.requestVideoFrameCallback(on); }
  }
  pause() { this.v.pause(); }
  /** Jump to a script time. */
  seek(t: number) {
    this.clock.reset(); this.tail = false; this.shown = false; this.wait = 0; this.v.pause();
    this.v.currentTime = Math.max(0, (t + this.offsetMs) / 1000);
  }
  /** One screen frame: the script time to draw. `t` is the last one, `rate` how fast the story should run. */
  tick(now: number, dt: number, rate: number, playing: boolean, t: number): number {
    const v = this.v;
    if (v.error) { this.failed = true; return t; }
    if (this.tail) return playing ? t + dt * rate : t; // the video is over: the last picture stays, he finishes
    if (v.readyState < 2 || v.seeking) { if (playing && (this.wait += dt) > 6000) this.failed = true; return t; }
    this.wait = 0;
    if (playing && t + this.offsetMs < 0) { this.shown = true; return Math.min(-this.offsetMs, t + dt * rate); } // the story starts before the video does
    if (!playing) { if (!v.paused) { v.pause(); this.clock.reset(); } }
    else if (v.ended) { this.tail = true; return t; }
    else {
      const r = Math.max(0.1, Math.round(rate * 20) / 20); // few changes: each one can cost a phone a picture
      if (r !== this.rate) { this.rate = r; v.playbackRate = r; }
      if (v.paused && now - this.playAt > 250) { this.playAt = now; v.play().catch((e: unknown) => { if ((e as Error)?.name !== 'AbortError') this.failed = true; }); }
    }
    const cur = v.currentTime * 1000;
    if (this.rvfc && playing && this.clock.stale(cur)) this.clock.seen(cur - 12, now); // no word about new pictures for a while (busy phone): the player's own clock then
    let media = this.rvfc && playing ? this.clock.at(now, this.rate) : NaN;
    if (Number.isNaN(media)) { this.clock.seen(v.currentTime * 1000, now); media = this.rvfc || !playing ? v.currentTime * 1000 : this.clock.at(now, this.rate); }
    this.shown = true;
    return media - this.offsetMs;
  }
  dispose() { if (this.rvfc) this.v.cancelVideoFrameCallback?.(this.rvfc); this.v.pause(); }
}

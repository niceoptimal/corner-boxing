// The live pose loop: newest camera frame → tracker → result, one frame in flight at a time.
import type { PoseFrame } from '../engine/types';
import { replaceEngine, type PoseEngine } from './poseEngine';
import { setMetrics } from './trackingMetrics';

export type ModelVariant = 'lite' | 'full';
export { getPoseEngine, preloadPose } from './poseEngine';
export type { PoseEngine } from './poseEngine';
export { getTrackingMetrics, metricsLine, type TrackingMetrics } from './trackingMetrics';

interface FrameMeta { captureTime?: number }
type RvfcVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: FrameMeta) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};
const ema = (old: number, v: number) => (old ? old + 0.15 * (v - old) : v);
/** Shared by all loops: the tracker outlives a session and refuses stamps that go backwards. */
let lastStamp = 0;
const MAX_ERRORS = 3;
const NO_VIDEO_MS = 3000;

/** Runs detection on the newest video frame, as often as the tracker can keep up. */
export class PoseLoop {
  fps = 0;
  brightness: number | undefined;
  /** stamp of the frame the <video> is showing now (for drawing in step with it) */
  videoStamp = 0;
  private videoShownAt = 0;
  /** the camera stopped delivering frames while the app is in the foreground */
  onNoVideo: (() => void) | null = null;
  /** tracking broke and could not be restarted */
  onFatal: ((e: unknown) => void) | null = null;

  private running = false;
  private busy = false;
  private fresh = false; // a video frame the tracker hasn't seen yet
  private results = 0;
  private camFrames = 0;
  private winT = 0;
  private cameraFps = 0;
  private latency = 0;
  private infer = 0;
  private skipped = 0;
  private errors = 0;
  private goodSince = 0;
  private lastVideoTime = -1;
  private lumaT = 0;
  private rvfcId = 0;
  private rafId = 0;
  private timer = 0;

  constructor(private video: HTMLVideoElement, private engine: PoseEngine, private onFrame: (f: PoseFrame | null, t: number) => void) {}

  start() {
    if (this.running) return;
    this.running = true;
    this.winT = this.videoShownAt = performance.now();
    this.publish();
    this.timer = window.setInterval(() => this.everySecond(), 1000);
    this.listen();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.timer);
    const v = this.video as RvfcVideo;
    if (this.rvfcId) v.cancelVideoFrameCallback?.(this.rvfcId);
    cancelAnimationFrame(this.rafId);
    setMetrics({ active: false, fps: 0, cameraFps: 0 });
  }

  private listen() {
    if (!this.running) return;
    const v = this.video as RvfcVideo;
    if (v.requestVideoFrameCallback) this.rvfcId = v.requestVideoFrameCallback((now, meta) => { this.listen(); this.videoFrame(now, meta?.captureTime); });
    else this.rafId = requestAnimationFrame((now) => {
      this.listen();
      if (v.currentTime !== this.lastVideoTime) { this.lastVideoTime = v.currentTime; this.videoFrame(now); }
    });
  }

  private videoFrame(now: number, captureTime?: number) {
    if (!this.running) return;
    const wall = performance.now();
    // When the frame was captured (if the browser says), so punch speed isn't skewed by processing lag.
    const captured = !!captureTime && captureTime > wall - 250 && captureTime <= wall;
    const raw = captured ? captureTime : Math.min(now, wall);
    this.videoStamp = Math.max(raw, this.videoStamp + 1);
    this.videoShownAt = wall;
    this.camFrames++;
    if (this.camFrames === 1) setMetrics({ stampSource: captured ? 'capture' : 'arrival' });
    if (this.fresh) this.skipped++; // the one before was never looked at
    this.fresh = true;
    this.pump();
  }

  private pump() {
    const v = this.video;
    if (!this.running || this.busy || !this.fresh || v.readyState < 2 || !v.videoWidth) return;
    this.fresh = false;
    this.busy = true;
    const t = lastStamp = Math.max(this.videoStamp, lastStamp + 1); // MediaPipe needs strictly increasing stamps
    const wall = performance.now();
    const luma = wall - this.lumaT > 1000;
    if (luma) this.lumaT = wall;
    this.engine.detect(v, t, luma).then((r) => {
      this.busy = false;
      if (!this.running) return;
      const done = performance.now();
      this.errors = 0;
      if (!this.goodSince) this.goodSince = done;
      this.results++;
      this.infer = ema(this.infer, r.inferMs);
      this.latency = ema(this.latency, done - t);
      if (r.brightness !== undefined) this.brightness = r.brightness;
      try { this.onFrame(r.frame, t); } catch (e) { console.error(e); }
      this.pump(); // a newer frame may have arrived meanwhile
    }, (e) => this.failed(e));
  }

  private async failed(e: unknown) {
    if (!this.running) { this.busy = false; return; }
    console.warn('pose detection failed', e);
    if (!this.engine.dead && ++this.errors < MAX_ERRORS) { this.busy = false; return; }
    const worked = this.goodSince ? performance.now() - this.goodSince : 0;
    this.errors = 0; this.goodSince = 0;
    try {
      this.engine = await replaceEngine(this.engine, worked);
      this.busy = false;
      this.publish();
      this.pump();
    } catch (err) { if (this.running) this.onFatal?.(err); }
  }

  private everySecond() {
    const now = performance.now(), dt = now - this.winT;
    this.winT = now;
    if (dt > 1800) { this.results = this.camFrames = 0; this.videoShownAt = now; return; } // just back from the background
    this.fps = (this.results * 1000) / dt;
    this.cameraFps = (this.camFrames * 1000) / dt;
    this.results = this.camFrames = 0;
    this.publish();
    if (document.hidden) this.videoShownAt = now;
    else if (now - this.videoShownAt > NO_VIDEO_MS) { this.videoShownAt = now; this.onNoVideo?.(); }
  }

  private publish() {
    const e = this.engine;
    setMetrics({ active: this.running, simulated: false, fps: this.fps, cameraFps: this.cameraFps, inferMs: this.infer, latencyMs: this.latency, skipped: this.skipped, thread: e.thread, delegate: e.delegate, variant: e.variant });
    (window as unknown as { __delegate: string }).__delegate = e.delegate;
  }
}

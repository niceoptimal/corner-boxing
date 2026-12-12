// MediaPipe PoseLandmarker wrapper: self-hosted WASM + model, GPU with CPU fallback.
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { Landmark, PoseFrame } from '../engine/types';

export type ModelVariant = 'lite' | 'full';
const BASE = import.meta.env.BASE_URL;

export interface LoadedPose { variant: ModelVariant; lm: PoseLandmarker; delegate: 'GPU' | 'CPU' }
let cached: LoadedPose | null = null;
let loading: Promise<LoadedPose> | null = null;

export async function getPoseLandmarker(variant: ModelVariant = 'lite'): Promise<LoadedPose> {
  if (cached && cached.variant === variant) return cached;
  if (loading) { const r = await loading.catch(() => null); if (r && r.variant === variant) return r; }
  loading = (async (): Promise<LoadedPose> => {
    cached?.lm.close();
    cached = null;
    const fileset = await FilesetResolver.forVisionTasks(`${BASE}mediapipe/wasm`);
    let lastErr: unknown;
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const lm = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${BASE}models/pose_landmarker_${variant}.task`, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        const loaded: LoadedPose = { variant, lm, delegate };
        cached = loaded;
        return loaded;
      } catch (e) {
        console.warn(`PoseLandmarker ${delegate} failed`, e);
        lastErr = e;
      }
    }
    throw lastErr;
  })();
  try { return await loading; } finally { loading = null; }
}

export function detect(lm: PoseLandmarker, video: HTMLVideoElement, t: number): PoseFrame | null {
  const r = lm.detectForVideo(video, t);
  if (!r.landmarks?.length || !r.worldLandmarks?.length) return null;
  const conv = (a: { x: number; y: number; z: number; visibility?: number }[]): Landmark[] =>
    a.map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility ?? 1 }));
  const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 0.75;
  return { t, image: conv(r.landmarks[0]), world: conv(r.worldLandmarks[0]), aspect };
}

/** Runs detection on every new video frame. */
export class PoseLoop {
  fps = 0;
  brightness: number | undefined;
  private running = false;
  private frames = 0;
  private fpsT = 0;
  private lastVideoTime = -1;
  private rvfcId = 0;
  private rafId = 0;
  private lumaCanvas = document.createElement('canvas');
  private lumaT = 0;

  constructor(
    private video: HTMLVideoElement,
    private lm: PoseLandmarker,
    private onFrame: (f: PoseFrame | null, t: number) => void,
  ) {
    this.lumaCanvas.width = 32; this.lumaCanvas.height = 24;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.fpsT = performance.now();
    this.schedule();
  }

  stop() {
    this.running = false;
    const v = this.video as HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void };
    if (this.rvfcId && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(this.rvfcId);
    cancelAnimationFrame(this.rafId);
  }

  private schedule() {
    if (!this.running) return;
    const v = this.video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { captureTime?: number }) => void) => number };
    if (v.requestVideoFrameCallback) this.rvfcId = v.requestVideoFrameCallback((_n, meta) => this.tick(meta?.captureTime));
    else this.rafId = requestAnimationFrame(() => this.tick());
  }

  private lastStamp = 0;

  private tick(captureTime?: number) {
    if (!this.running) return;
    const v = this.video;
    const wall = performance.now();
    // When the frame was captured (if the browser says), so timing isn't skewed by processing lag.
    const cap = captureTime && captureTime > wall - 250 && captureTime <= wall ? captureTime : wall;
    const now = Math.max(cap, this.lastStamp + 1); // MediaPipe needs strictly increasing stamps
    this.lastStamp = now;
    if (v.readyState >= 2 && v.currentTime !== this.lastVideoTime && v.videoWidth > 0) {
      this.lastVideoTime = v.currentTime;
      let frame: PoseFrame | null = null;
      try { frame = detect(this.lm, v, now); } catch (e) { console.warn('detect failed', e); }
      if (wall - this.lumaT > 1000) { this.lumaT = wall; this.brightness = this.measureLuma(); }
      this.onFrame(frame, now);
      this.frames++;
    }
    if (wall - this.fpsT >= 1000) { this.fps = (this.frames * 1000) / (wall - this.fpsT); this.frames = 0; this.fpsT = wall; }
    this.schedule();
  }

  private measureLuma(): number | undefined {
    try {
      const ctx = this.lumaCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return undefined;
      ctx.drawImage(this.video, 0, 0, 32, 24);
      const d = ctx.getImageData(0, 0, 32, 24).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      return s / (d.length / 4);
    } catch { return undefined; }
  }
}

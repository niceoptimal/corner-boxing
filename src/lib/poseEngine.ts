// Where pose inference runs. Preferred: a Web Worker on the GPU, so tracking never blocks touch,
// React or the 3D picture (and they never hold up tracking). If that can't start, hangs, or stops
// answering mid-session, it steps down: worker on the CPU, then the main thread.
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type { PoseFrame } from '../engine/types';
import type { ModelVariant } from './pose';
import { packPose, unpackPose } from './posePack';
import { liveMetrics, setMetrics } from './trackingMetrics';

export type Delegate = 'GPU' | 'CPU';
export type ToWorker =
  | { type: 'init'; variant: ModelVariant; delegate: Delegate; base: string; t: number }
  | { type: 'frame'; id: number; t: number; frame: ImageBitmap | VideoFrame; luma: boolean };
export type FromWorker =
  | { type: 'boot' } | { type: 'fetched' } | { type: 'ready'; initMs: number } | { type: 'initError'; message: string }
  | { type: 'result'; id: number; pose: Float32Array | null; inferMs: number; brightness?: number }
  | { type: 'frameError'; id: number; message: string } | { type: 'lost' };

export interface PoseResult { frame: PoseFrame | null; inferMs: number; brightness?: number }
export interface PoseEngine {
  readonly variant: ModelVariant;
  readonly delegate: Delegate;
  readonly thread: 'worker' | 'main';
  /** One frame at a time. Rejects if the engine is broken. `t` must strictly increase. */
  detect(video: HTMLVideoElement, t: number, luma: boolean): Promise<PoseResult>;
  /** true once the engine can't be used any more */
  dead: boolean;
  /** it died because the system took the graphics context away, not through a fault of its own */
  contextLost?: boolean;
  close(): void;
}

const baseUrl = () => new URL(import.meta.env.BASE_URL, document.baseURI).href;
const withTimeout = <T,>(ms: number, what: string, run: (ok: (v: T) => void, fail: (e: Error) => void) => void) =>
  new Promise<T>((res, rej) => {
    const id = setTimeout(() => rej(new Error(`${what} timed out`)), ms);
    run((v) => { clearTimeout(id); res(v); }, (e) => { clearTimeout(id); rej(e); });
  });

// ---------------------------------------------------------------- frame grabbing

// Chrome hands over a VideoFrame without copying. WebKit's VideoFrame has a history of ignoring the
// camera's rotation (a sideways person in portrait), so there we take a bitmap of what is shown.
const isWebKit = () => typeof navigator !== 'undefined' && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Android/.test(navigator.userAgent);
let grabMode: 'videoframe' | 'bitmap' | 'canvas' | null = null;
let grabCanvas: OffscreenCanvas | null = null;

async function grab(video: HTMLVideoElement, t: number): Promise<ImageBitmap | VideoFrame> {
  grabMode ??= !isWebKit() && typeof VideoFrame !== 'undefined' ? 'videoframe' : typeof createImageBitmap === 'function' ? 'bitmap' : 'canvas';
  if (grabMode === 'videoframe') {
    try {
      const f = new VideoFrame(video, { timestamp: Math.round(t * 1000) });
      if (f.displayWidth > f.displayHeight === video.videoWidth > video.videoHeight) { setMetrics({ transfer: 'videoframe' }); return f; }
      f.close();
    } catch { /* fall through */ }
    grabMode = 'bitmap';
  }
  setMetrics({ transfer: 'bitmap' });
  if (grabMode === 'bitmap') {
    // Should this ever not answer, nothing would be tracked any more: then go the other way.
    const shot = createImageBitmap(video);
    let late = false, timer = 0;
    try {
      return await Promise.race([shot, new Promise<never>((_, no) => { timer = window.setTimeout(() => { late = true; no(new Error('no picture')); }, 1500); })]);
    } catch {
      grabMode = 'canvas';
      if (late) shot.then((b) => b.close(), () => {});
    } finally { clearTimeout(timer); }
  }
  const w = video.videoWidth, h = video.videoHeight;
  if (!grabCanvas || grabCanvas.width !== w || grabCanvas.height !== h) grabCanvas = new OffscreenCanvas(w, h);
  grabCanvas.getContext('2d')!.drawImage(video, 0, 0);
  return grabCanvas.transferToImageBitmap();
}

// ---------------------------------------------------------------- worker engine

/** Workers themselves don't run here (as opposed to the graphics part failing inside one). */
class NoWorkers extends Error {}

/** Budgets (ms). Downloading is allowed to be slow on a first web visit; starting up is not. */
export const LIMITS = { boot: 12_000, fetch: 90_000, start: 20_000, firstFrames: 6000, frame: 2500 };

class WorkerEngine implements PoseEngine {
  readonly thread = 'worker' as const;
  dead = false;
  contextLost = false;
  private seq = 0;
  private answered = 0;
  private waiting: { id: number; ok: (r: PoseResult) => void; fail: (e: Error) => void; t: number; aspect: number; timer: number } | null = null;

  private constructor(private w: Worker, readonly variant: ModelVariant, readonly delegate: Delegate) {
    w.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    w.onerror = (e) => this.kill(e.message || 'worker error');
  }

  static async create(variant: ModelVariant, delegate: Delegate): Promise<WorkerEngine> {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new NoWorkers('no worker support');
    let w: Worker;
    try { w = new Worker(new URL('./poseWorker.ts', import.meta.url), { type: 'module' }); } catch (e) { throw new NoWorkers(String(e)); }
    try {
      // Steps have their own time limits, so a hang is noticed quickly while a slow download is not punished.
      const step = (want: FromWorker['type'], ms: number, send?: ToWorker) => withTimeout<void>(ms, `worker ${want}`, (ok, fail) => {
        w.onmessage = (e: MessageEvent<FromWorker>) => {
          if (e.data.type === want) ok();
          else if (e.data.type === 'initError') fail(new Error(e.data.message));
          else if (e.data.type === 'lost') fail(new Error('graphics context lost'));
        };
        w.onerror = (e) => { e.preventDefault?.(); fail(new Error(e.message || 'worker failed to load')); };
        if (send) w.postMessage(send);
      });
      await step('boot', LIMITS.boot).catch((e: Error) => { throw new NoWorkers(e.message); });
      await step('fetched', LIMITS.fetch, { type: 'init', variant, delegate, base: baseUrl(), t: performance.now() });
      await step('ready', LIMITS.start);
      return new WorkerEngine(w, variant, delegate);
    } catch (e) { w.terminate(); throw e; }
  }

  async detect(video: HTMLVideoElement, t: number, luma: boolean): Promise<PoseResult> {
    if (this.dead) throw new Error('tracker stopped');
    if (this.waiting) throw new Error('tracker busy');
    const aspect = video.videoWidth / video.videoHeight || 0.75;
    const frame = await grab(video, t);
    if (this.dead) { frame.close(); throw new Error('tracker stopped'); }
    return new Promise<PoseResult>((ok, fail) => {
      const id = ++this.seq;
      const arm = (): number => window.setTimeout(() => {
        if (this.waiting?.id !== id) return;
        // A backgrounded app is frozen, not broken: give it a fresh allowance when it returns.
        if (document.hidden) { this.waiting.timer = arm(); return; }
        this.kill('tracker stopped answering');
      }, this.answered < 30 ? LIMITS.firstFrames : LIMITS.frame);
      this.waiting = { id, ok, fail, t, aspect, timer: arm() };
      try { this.w.postMessage({ type: 'frame', id, t, frame, luma } satisfies ToWorker, [frame]); } catch (e) { frame.close(); this.kill(String(e)); }
    });
  }

  private onMessage(m: FromWorker) {
    if (m.type === 'lost') { this.contextLost = true; this.kill('graphics context lost'); return; }
    if (m.type !== 'result' && m.type !== 'frameError') return;
    const q = this.waiting;
    if (!q || q.id !== m.id) return;
    clearTimeout(q.timer);
    this.waiting = null;
    if (m.type === 'frameError') { q.fail(new Error(m.message)); return; }
    this.answered++;
    q.ok({ frame: m.pose ? { t: q.t, ...unpackPose(m.pose), aspect: q.aspect } : null, inferMs: m.inferMs, brightness: m.brightness });
  }

  private kill(why: string) {
    if (this.dead) return;
    this.dead = true;
    this.w.terminate();
    const q = this.waiting;
    this.waiting = null;
    if (q) { clearTimeout(q.timer); q.fail(new Error(why)); }
    if (why !== 'closed') { console.warn('pose worker:', why); setMetrics({ lastProblem: why }); }
  }
  close() { this.kill('closed'); }
}

// ---------------------------------------------------------------- main-thread engine (fallback)

class MainEngine implements PoseEngine {
  readonly thread = 'main' as const;
  dead = false;
  contextLost = false;
  private lumaCtx: CanvasRenderingContext2D | null = null;
  private constructor(private lm: PoseLandmarker, readonly variant: ModelVariant, readonly delegate: Delegate) {}

  static async create(variant: ModelVariant): Promise<MainEngine> {
    const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
    const base = baseUrl();
    const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe/wasm`);
    let lastErr: unknown;
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const canvas = document.createElement('canvas');
        const lm = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${base}models/pose_landmarker_${variant}.task`, delegate },
          canvas,
          runningMode: 'VIDEO', numPoses: 1,
          minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
        });
        const eng = new MainEngine(lm, variant, delegate);
        canvas.addEventListener('webglcontextlost', () => { eng.dead = eng.contextLost = true; });
        return eng;
      } catch (e) { console.warn(`PoseLandmarker ${delegate} failed`, e); lastErr = e; }
    }
    throw lastErr;
  }

  async detect(video: HTMLVideoElement, t: number, luma: boolean): Promise<PoseResult> {
    if (this.dead) throw new Error('graphics context lost');
    setMetrics({ transfer: 'direct' });
    const t0 = performance.now();
    const r = this.lm.detectForVideo(video, t);
    const inferMs = performance.now() - t0;
    const pose = r.landmarks?.length && r.worldLandmarks?.length ? unpackPose(packPose(r.landmarks[0], r.worldLandmarks[0])) : null;
    return {
      frame: pose ? { t, ...pose, aspect: video.videoWidth / video.videoHeight || 0.75 } : null,
      inferMs, brightness: luma ? this.measureLuma(video) : undefined,
    };
  }

  private measureLuma(video: HTMLVideoElement): number | undefined {
    try {
      if (!this.lumaCtx) {
        const c = document.createElement('canvas'); c.width = 32; c.height = 24;
        this.lumaCtx = c.getContext('2d', { willReadFrequently: true });
      }
      const ctx = this.lumaCtx;
      if (!ctx) return undefined;
      ctx.drawImage(video, 0, 0, 32, 24);
      const d = ctx.getImageData(0, 0, 32, 24).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      return s / (d.length / 4);
    } catch { return undefined; }
  }
  close() { if (!this.dead) { this.dead = true; } try { this.lm.close(); } catch { /* already gone */ } }
}

// ---------------------------------------------------------------- choosing and replacing

const TIERS = ['worker-gpu', 'worker-cpu', 'main'] as const;
export type Tier = (typeof TIERS)[number];
const build = (t: Tier, v: ModelVariant): Promise<PoseEngine> =>
  t === 'main' ? MainEngine.create(v) : WorkerEngine.create(v, t === 'worker-gpu' ? 'GPU' : 'CPU');

/** Testing aid: ?pose=main or ?pose=worker-cpu starts further down the ladder. */
function firstTier(): number {
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('pose');
  return Math.max(0, TIERS.indexOf(q as Tier));
}

let tier = -1;
/** A slow start (busy phone, slow first download) isn't proof that workers are broken: one more try next session. */
let secondChance: 'unused' | 'due' | 'used' = 'unused';
let losses = 0;
let current: PoseEngine | null = null;
let loading: { variant: ModelVariant; p: Promise<PoseEngine> } | null = null;

async function load(variant: ModelVariant): Promise<PoseEngine> {
  if (tier < 0) tier = firstTier();
  current?.close();
  current = null;
  for (;;) {
    try {
      const e = await build(TIERS[tier], variant);
      current = e;
      setMetrics({ thread: e.thread, delegate: e.delegate, variant });
      return e;
    } catch (err) {
      console.warn(`pose tracking: ${TIERS[tier]} unavailable`, err);
      setMetrics({ lastProblem: `${TIERS[tier]}: ${(err as Error)?.message ?? err}` });
      if (secondChance === 'unused' && /timed out/.test(String(err))) secondChance = 'due';
      if (tier >= TIERS.length - 1) { tier = firstTier(); throw err; } // "Try again" starts from the top
      tier = err instanceof NoWorkers ? TIERS.length - 1 : tier + 1; // a second worker would fail the same way
    }
  }
}

/** The tracker, ready to use. Kept between sessions; a different model replaces it. */
export async function getPoseEngine(variant: ModelVariant = 'lite'): Promise<PoseEngine> {
  while (loading && loading.variant !== variant) await loading.p.catch(() => null);
  if (loading) return loading.p;
  if (current && secondChance === 'due') { secondChance = 'used'; tier = firstTier(); }
  else if (current && !current.dead && current.variant === variant) return current;
  const p = load(variant);
  loading = { variant, p };
  try { return await p; } finally { loading = null; }
}

/** Replace a tracker that broke mid-session. One that had been working gets a second chance in the
 * same place (e.g. iOS took the graphics context while backgrounded); otherwise step down. */
export async function replaceEngine(broken: PoseEngine, hadWorkedMs: number): Promise<PoseEngine> {
  if (broken === current) {
    setMetrics({ restarts: liveMetrics.restarts + 1 });
    broken.close();
    current = null;
    if (hadWorkedMs >= 10_000) losses = 0;
    const excused = hadWorkedMs >= 10_000 || (broken.contextLost && ++losses <= 2);
    if (!excused && tier < TIERS.length - 1) {
      tier++;
      if (secondChance === 'unused') secondChance = 'due'; // try the fast way again next session
    }
  }
  return getPoseEngine(broken.variant);
}

/** Start loading the tracker ahead of a session so it is ready when the camera opens. */
export function preloadPose(variant: ModelVariant = 'lite') { getPoseEngine(variant).catch(() => {}); }

// Pose tracking off the main thread. One landmarker per worker; the page sends at most one
// frame at a time and always gets exactly one answer per frame.
import './stayHome'; // first: before the library can keep a fetch of its own
import { PoseLandmarker } from '@mediapipe/tasks-vision';
import { packPose } from './posePack';
import type { ToWorker, FromWorker } from './poseEngine';

const scope = self as unknown as {
  postMessage: (m: FromWorker, transfer?: Transferable[]) => void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  ModuleFactory?: unknown;
};
let lm: PoseLandmarker | null = null;
let luma: OffscreenCanvasRenderingContext2D | null = null;

async function init(m: Extract<ToWorker, { type: 'init' }>) {
  const t0 = performance.now();
  const get = async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r;
  };
  const [loader, model] = await Promise.all([
    get(`${m.base}mediapipe/wasm/vision_wasm_internal.js`).then((r) => r.text()),
    get(`${m.base}models/pose_landmarker_${m.variant}.task`).then((r) => r.arrayBuffer()),
  ]);
  scope.postMessage({ type: 'fetched' });
  // MediaPipe's loader is a classic script, which a module worker can't importScripts(). Running our
  // own self-hosted copy in the global scope lets worker and main thread share one 15 MB binary.
  (0, eval)(`${loader}\n;globalThis.ModuleFactory = ModuleFactory;`);
  const canvas = new OffscreenCanvas(1, 1);
  canvas.addEventListener('webglcontextlost', () => scope.postMessage({ type: 'lost' }));
  lm = await PoseLandmarker.createFromOptions(
    { wasmLoaderPath: '', wasmBinaryPath: `${m.base}mediapipe/wasm/vision_wasm_internal.wasm` },
    {
      baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate: m.delegate },
      canvas,
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    },
  );
  // First runs compile shaders and allocate tensors: get that over with before a real frame waits on it.
  const blank = new OffscreenCanvas(64, 48);
  blank.getContext('2d')!.fillRect(0, 0, 64, 48);
  for (let i = 0; i < 2; i++) lm.detectForVideo(blank as unknown as ImageBitmap, m.t + i);
  scope.postMessage({ type: 'ready', initMs: performance.now() - t0 });
}

function measureLuma(src: CanvasImageSource): number | undefined {
  try {
    luma ??= new OffscreenCanvas(32, 24).getContext('2d', { willReadFrequently: true });
    if (!luma) return undefined;
    luma.drawImage(src, 0, 0, 32, 24);
    const d = luma.getImageData(0, 0, 32, 24).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return s / (d.length / 4);
  } catch { return undefined; }
}

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') {
    init(m).catch((err) => scope.postMessage({ type: 'initError', message: String((err as Error)?.message ?? err) }));
    return;
  }
  try {
    const t0 = performance.now();
    const r = lm!.detectForVideo(m.frame as ImageBitmap, m.t);
    const inferMs = performance.now() - t0;
    const brightness = m.luma ? measureLuma(m.frame) : undefined;
    const pose = r.landmarks?.length && r.worldLandmarks?.length ? packPose(r.landmarks[0], r.worldLandmarks[0]) : null;
    scope.postMessage({ type: 'result', id: m.id, pose, inferMs, brightness }, pose ? [pose.buffer] : []);
  } catch (err) {
    scope.postMessage({ type: 'frameError', id: m.id, message: String((err as Error)?.message ?? err) });
  } finally {
    m.frame.close();
  }
};
scope.postMessage({ type: 'boot' });

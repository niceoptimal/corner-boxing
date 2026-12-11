// Copies MediaPipe WASM from node_modules into public/ and downloads the pose
// model once, so the app self-hosts everything (no CDN at runtime).
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe/wasm');
mkdirSync(wasmDst, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  copyFileSync(join(wasmSrc, f), join(wasmDst, f));
}

const models = {
  'pose_landmarker_lite.task':
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  'pose_landmarker_full.task':
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
};
const modelDir = join(root, 'public/models');
mkdirSync(modelDir, { recursive: true });
for (const [name, url] of Object.entries(models)) {
  const p = join(modelDir, name);
  if (existsSync(p) && statSync(p).size > 100_000) continue;
  console.log(`Downloading ${name} ...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${name}: ${res.status}`);
  writeFileSync(p, Buffer.from(await res.arrayBuffer()));
}
console.log('Assets ready.');

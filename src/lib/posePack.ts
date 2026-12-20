// Compact pose encoding for the worker → main thread hop (one transferable buffer instead of
// cloning 66 objects). Layout: 33 × [x, y, z, visibility] image, then the same for world.
import type { Landmark } from '../engine/types';

type In = { x: number; y: number; z: number; visibility?: number };
export const POINTS = 33;
export const PACK_LEN = POINTS * 8;

export function packPose(image: In[], world: In[]): Float32Array {
  const out = new Float32Array(PACK_LEN);
  let k = 0;
  for (const set of [image, world]) {
    for (let i = 0; i < POINTS; i++) {
      const p = set[i];
      out[k++] = p.x; out[k++] = p.y; out[k++] = p.z; out[k++] = p.visibility ?? 1;
    }
  }
  return out;
}

export function unpackPose(a: Float32Array): { image: Landmark[]; world: Landmark[] } {
  const read = (from: number) => {
    const set: Landmark[] = new Array(POINTS);
    for (let i = 0, k = from; i < POINTS; i++, k += 4) set[i] = { x: a[k], y: a[k + 1], z: a[k + 2], visibility: a[k + 3] };
    return set;
  };
  return { image: read(0), world: read(POINTS * 4) };
}

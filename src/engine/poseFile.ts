// Joint positions of a whole round in one small text: 16-bit numbers, about a tenth of plain JSON.
// Exact to 0.0001, which is far finer than what the camera can see. Pure.
import type { Landmark, PoseFrame } from './types';

const POINTS = 33, PER = 7, ROW = POINTS * PER, SCALE = 10_000, VIS = 1000;
const i16 = (v: number) => (Number.isFinite(v) ? Math.max(-32768, Math.min(32767, Math.round(v))) : 0);

export interface PackedPoses { n: number; aspect: number; /** ms after the first frame, 0.1 exact */ t: number[]; t0: number; data: string }

export class PosePacker {
  private rows: Int16Array[] = [];
  private t: number[] = [];
  private t0 = 0;
  private aspect = 0.75;
  get length() { return this.rows.length; }
  add(f: PoseFrame) {
    if (f.image.length < POINTS || f.world.length < POINTS) return;
    if (!this.rows.length) this.t0 = f.t;
    if (f.aspect) this.aspect = f.aspect;
    const r = new Int16Array(ROW);
    for (let i = 0, k = 0; i < POINTS; i++) {
      const a = f.image[i], w = f.world[i];
      r[k++] = i16(a.x * SCALE); r[k++] = i16(a.y * SCALE); r[k++] = i16(a.z * SCALE); r[k++] = i16((a.visibility ?? 1) * VIS);
      r[k++] = i16(w.x * SCALE); r[k++] = i16(w.y * SCALE); r[k++] = i16(w.z * SCALE);
    }
    this.rows.push(r); this.t.push(Math.round((f.t - this.t0) * 10) / 10);
  }
  pack(): PackedPoses {
    const parts: string[] = [];
    // each row is 462 bytes = 154 groups of three, so the pieces can simply be joined
    for (const r of this.rows) parts.push(btoa(String.fromCharCode(...new Uint8Array(r.buffer))));
    return { n: this.rows.length, aspect: this.aspect, t: this.t, t0: this.t0, data: parts.join('') };
  }
}

export function unpackPoses(p: PackedPoses): PoseFrame[] {
  const bin = atob(p.data), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const a = new Int16Array(u.buffer), out: PoseFrame[] = [];
  if (a.length < p.n * ROW || p.t.length < p.n) throw new Error('This recording is damaged.');
  for (let f = 0, k = 0; f < p.n; f++) {
    const image: Landmark[] = [], world: Landmark[] = [];
    for (let i = 0; i < POINTS; i++, k += PER) {
      const visibility = a[k + 3] / VIS;
      image.push({ x: a[k] / SCALE, y: a[k + 1] / SCALE, z: a[k + 2] / SCALE, visibility });
      world.push({ x: a[k + 4] / SCALE, y: a[k + 5] / SCALE, z: a[k + 6] / SCALE, visibility });
    }
    out.push({ t: p.t0 + p.t[f], aspect: p.aspect, image, world });
  }
  return out;
}

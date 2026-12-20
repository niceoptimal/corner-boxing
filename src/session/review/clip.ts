// The last few seconds of movement, and how a piece of it is stored. Pure: no DOM, no storage.
//
// PoseRing is filled on every tracked frame during a session, so it only writes into arrays that
// already exist. A clip is cut from it once, about a second after a mistake.
import type { FrameFeatures } from '../../engine/features';
import type { PoseFrame } from '../../engine/types';

/** The landmarks worth keeping: nose, ears, mouth, arms, hips, legs, feet. */
export const CLIP_POINTS = [0, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
const N = CLIP_POINTS.length;
/** per point: image x, y, visibility, world x, y, z */
const PER = 6;
/** after the points: lead hand to chin (cm), rear hand to chin (cm) */
const EXTRA = 2;
const WIDTH = N * PER + EXTRA;
/** stored per frame: time, then everything above, as 16-bit numbers */
const STORED = WIDTH + 1;
const HEADER = 4;
const VERSION = 1;
const IMG = 8000, VIS = 1000, MM = 1000, CM = 50;
const i16 = (v: number) => (Number.isFinite(v) ? Math.max(-32768, Math.min(32767, Math.round(v))) : 0);

/** Frames closer together than this add size, not information (the replay interpolates). */
const MIN_GAP_MS = 24;

export class PoseRing {
  private data: Float32Array;
  private times: Float64Array;
  private head = 0;
  private count = 0;
  constructor(private cap = 360) {
    this.data = new Float32Array(cap * WIDTH);
    this.times = new Float64Array(cap);
  }

  get lastT() { return this.count ? this.times[(this.head + this.cap - 1) % this.cap] : -Infinity; }

  push(f: PoseFrame | null, ff: FrameFeatures | null) {
    if (!f || f.t - this.lastT < MIN_GAP_MS) return;
    const d = this.data;
    let k = this.head * WIDTH;
    for (let j = 0; j < N; j++) {
      const i = CLIP_POINTS[j], a = f.image[i], w = f.world[i];
      d[k++] = a.x; d[k++] = a.y; d[k++] = a.visibility ?? 1;
      d[k++] = w.x; d[k++] = w.y; d[k++] = w.z;
    }
    d[k++] = ff && ff.lead.visible ? ff.lead.guardDist * ff.sw * 100 : -1;
    d[k] = ff && ff.rear.visible ? ff.rear.guardDist * ff.sw * 100 : -1;
    this.times[this.head] = f.t;
    this.head = (this.head + 1) % this.cap;
    if (this.count < this.cap) this.count++;
  }

  /** Everything between two moments, packed. `null` if there isn't enough to show a movement. */
  cut(from: number, to: number, aspect: number): { clip: Int16Array; t0: number } | null {
    const at = (n: number) => (this.head - this.count + n + this.cap * 2) % this.cap;
    let a = 0;
    while (a < this.count && this.times[at(a)] < from) a++;
    let b = a;
    while (b < this.count && this.times[at(b)] <= to) b++;
    const n = b - a;
    if (n < 4) return null;
    const t0 = this.times[at(a)];
    const out = new Int16Array(HEADER + n * STORED);
    out[0] = VERSION; out[1] = n; out[2] = i16(aspect * 1000); out[3] = N;
    let k = HEADER;
    for (let m = a; m < b; m++) {
      const row = at(m);
      out[k++] = i16(this.times[row] - t0);
      let s = row * WIDTH;
      for (let j = 0; j < N; j++) {
        out[k++] = i16(this.data[s++] * IMG); out[k++] = i16(this.data[s++] * IMG); out[k++] = i16(this.data[s++] * VIS);
        out[k++] = i16(this.data[s++] * MM); out[k++] = i16(this.data[s++] * MM); out[k++] = i16(this.data[s++] * MM);
      }
      out[k++] = i16(this.data[s++] * CM); out[k++] = i16(this.data[s] * CM);
    }
    return { clip: out, t0 };
  }
}

export interface P2 { x: number; y: number; v: number }
export interface P3 { x: number; y: number; z: number }

/** Reads a stored clip; every lookup is by time, with frames blended in between (smooth slow motion). */
export class Clip {
  readonly n: number;
  readonly aspect: number;
  readonly durationMs: number;
  private constructor(private a: Int16Array) {
    this.n = a[1]; this.aspect = a[2] / 1000 || 0.75;
    this.durationMs = this.time(this.n - 1);
  }
  /** null for anything that isn't a clip this version can read */
  static read(a: unknown): Clip | null {
    if (!(a instanceof Int16Array) || a.length < HEADER + STORED || a[0] !== VERSION || a[3] !== N || a[1] < 1 || a.length < HEADER + a[1] * STORED) return null;
    return new Clip(a);
  }
  private row(f: number) { return HEADER + f * STORED; }
  time(f: number) { return this.a[this.row(f)]; }
  /** index of the last frame at or before `ms` */
  frameAt(ms: number) {
    let lo = 0, hi = this.n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.time(m) <= ms) lo = m; else hi = m - 1; }
    return lo;
  }
  private mix(ms: number): [number, number, number] {
    const f = this.frameAt(ms), g = Math.min(this.n - 1, f + 1), dt = this.time(g) - this.time(f);
    // across a gap (body lost for a moment) hold the last picture instead of sliding
    const u = dt > 0 && dt < 250 ? Math.max(0, Math.min(1, (ms - this.time(f)) / dt)) : 0;
    return [f, g, u];
  }
  private val(f: number, g: number, u: number, off: number) { const p = this.a[this.row(f) + off], q = this.a[this.row(g) + off]; return p + (q - p) * u; }
  image(ms: number): Record<number, P2> {
    const [f, g, u] = this.mix(ms), out: Record<number, P2> = {};
    for (let j = 0; j < N; j++) { const o = 1 + j * PER; out[CLIP_POINTS[j]] = { x: this.val(f, g, u, o) / IMG, y: this.val(f, g, u, o + 1) / IMG, v: this.val(f, g, u, o + 2) / VIS }; }
    return out;
  }
  world(ms: number): Record<number, P3> {
    const [f, g, u] = this.mix(ms), out: Record<number, P3> = {};
    for (let j = 0; j < N; j++) { const o = 1 + j * PER + 3; out[CLIP_POINTS[j]] = { x: this.val(f, g, u, o) / MM, y: this.val(f, g, u, o + 1) / MM, z: this.val(f, g, u, o + 2) / MM }; }
    return out;
  }
  /** hand to chin in cm, or null if that arm wasn't visible */
  handCm(role: 'lead' | 'rear', ms: number): number | null {
    const f = this.frameAt(ms), v = this.a[this.row(f) + 1 + N * PER + (role === 'lead' ? 0 : 1)];
    return v < 0 ? null : v / CM;
  }
}

export const clipBytes = (a: Int16Array | null | undefined) => a?.byteLength ?? 0;

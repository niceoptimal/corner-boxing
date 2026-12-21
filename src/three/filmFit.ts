// Where the camera of a recorded video stood, worked out from the body in the picture, and which part
// of the picture to show. Pure: numbers in, numbers out.
//
// Camera space here: x to the picture's right, y up, z towards the camera, in metres. The camera looks
// along -z. Pictures are the raw (unmirrored) ones; the page mirrors video and 3D together.
import type { CounterScript } from './counterTypes';

export interface P2 { x: number; y: number; v: number }
/** image landmarks 0..1 at a moment (ms, same clock as the script) */
export type ImageAt = (t: number) => Record<number, P2>;
/** the camera's place seen from the user's origin: a point p is seen at ((p.x+x)/(d-p.z), (p.y+y)/(d-p.z)) */
export interface FilmCam { x: number; y: number; d: number }

/** Focal length as a share of the picture's long side: a phone's front camera, about 64° along it. */
export const FOCAL = 0.8;
export const focalOf = (aspect: number) => FOCAL * Math.max(1, aspect); // in picture heights
/** 0..1 picture coordinates to tangents (x right, y up) and back */
export const toRay = (p: { x: number; y: number }, aspect: number) => ({ x: ((p.x - 0.5) * aspect) / focalOf(aspect), y: (0.5 - p.y) / focalOf(aspect) });
export const toImage = (r: { x: number; y: number }, aspect: number) => ({ x: 0.5 + (r.x * focalOf(aspect)) / aspect, y: 0.5 - r.y * focalOf(aspect) });

const WEIGHT: Record<number, number> = { 0: 2, 7: 1.5, 8: 1.5, 11: 2, 12: 2, 23: 1, 24: 1 };

/** Least squares for one picture: body points (camera space) against where they appear. `d` given = only the shift is solved. */
export function fitCamera(body: Record<number, { x: number; y: number; z: number }>, img: Record<number, P2>, aspect: number, d?: number): FilmCam | null {
  // u*(D - z) = x + X  ->  X - u*D = -(x + u*z), the same for y
  let n = 0, su = 0, sv = 0, sq = 0, bx = 0, by = 0, bq = 0;
  for (const key in WEIGHT) {
    const i = +key, p = body[i], q = img[i]; if (!p || !q || q.v < 0.4) continue;
    const w = WEIGHT[i], r = toRay(q, aspect), ex = -(p.x + r.x * p.z), ey = -(p.y + r.y * p.z);
    n += w; su += w * r.x; sv += w * r.y; sq += w * (r.x * r.x + r.y * r.y); bx += w * ex; by += w * ey; bq -= w * (r.x * ex + r.y * ey);
  }
  if (n < 5) return null;
  // the shift drops out: D*(sq - su²/n - sv²/n) = bq + su*bx/n + sv*by/n
  const det = sq - (su * su + sv * sv) / n; if (d === undefined && det < 1e-5) return null;
  const D = d ?? (bq + (su * bx + sv * by) / n) / det; if (!(D > 0.5 && D < 12)) return null;
  return { x: (bx + su * D) / n, y: (by + sv * D) / n, d: D };
}

/** The camera over a stretch of time. The other man stands in this space, so it must not tremble: distance is
 * one value for the whole clip with only slow changes, and the shift is smoothed too. */
export function filmTrack(body: (t: number) => Record<number, { x: number; y: number; z: number }>, img: ImageAt, aspect: number, from: number, to: number): ((t: number) => FilmCam) | null {
  const STEP = 33, n = Math.max(2, Math.ceil((to - from) / STEP) + 1), raw: (FilmCam | null)[] = [];
  for (let k = 0; k < n; k++) raw.push(fitCamera(body(from + k * STEP), img(from + k * STEP), aspect));
  const ds = raw.filter((c): c is FilmCam => !!c).map((c) => c.d).sort((a, b) => a - b); if (ds.length < 3) return null;
  const mid = ds[ds.length >> 1];
  const d = blur(raw.map((c) => Math.max(mid * 0.88, Math.min(mid * 1.12, c?.d ?? mid))), 400 / STEP);
  let last: FilmCam | null = null;
  const at = d.map((dd, k) => (last = fitCamera(body(from + k * STEP), img(from + k * STEP), aspect, dd) ?? last));
  const first = at.find((c) => c)!; const all = at.map((c) => c ?? first);
  const x = blur(all.map((c) => c.x), 200 / STEP), y = blur(all.map((c) => c.y), 260 / STEP);
  return (t) => { const f = Math.max(0, Math.min(n - 1.001, (t - from) / STEP)), k = Math.floor(f), u = f - k, m = (a: number[]) => a[k] + (a[k + 1] - a[k]) * u; return { x: m(x), y: m(y), d: m(d) }; };
}
function blur(a: number[], sigma: number): number[] {
  const r = Math.ceil(sigma * 2.5), w = Array.from({ length: r + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2));
  return a.map((_, k) => { let s = 0, m = 0; for (let i = -r; i <= r; i++) { const g = w[Math.abs(i)]; s += g * a[Math.max(0, Math.min(a.length - 1, k + i))]; m += g; } return s / m; });
}

const mix = (a: P2, b: P2, k: number): P2 => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, v: Math.min(a.v, b.v) });
/** Where a spot of the body is in the picture (0..1). Same names as the script's openSpot. */
export function spotInImage(p: Record<number, P2>, name: CounterScript['openSpot'], aspect: number): P2 | null {
  const side = name.endsWith('Left') ? 0 : name.endsWith('Right') ? 1 : -1;
  if (name.startsWith('body')) {
    const s = side < 0 ? mix(p[11], p[12], 0.5) : p[11 + side], h = side < 0 ? mix(p[23], p[24], 0.5) : p[23 + side], o = side < 0 ? s : mix(p[11], p[12], 0.5);
    return mix(mix(s, h, 0.58), mix(o, mix(p[23], p[24], 0.5), 0.58), side < 0 ? 0 : 0.25);
  }
  const mouth = mix(p[9], p[10], 0.5), nose = p[0], ear = side < 0 ? null : p[7 + side], far = side < 0 ? null : p[8 - side]; if (nose.v < 0.3) return null;
  // "down the face" from nose to mouth, in square units; a chin is about as far again below the mouth
  const dx = (mouth.x - nose.x) * aspect, dy = mouth.y - nose.y, down = Math.max(1e-4, Math.hypot(dx, dy));
  const go = (q: P2, k: number): P2 => ({ x: q.x + (dx * k) / aspect, y: q.y + dy * k, v: q.v });
  if (name.startsWith('temple')) {
    // on a turned head the ear on the far side is hidden: never go past the face's outline
    const e = mix(nose, ear!, 0.8), wide = Math.abs((ear!.x - far!.x) * aspect); return go(e, wide > down ? -0.75 : -0.6);
  }
  const chin = go(mouth, 0.95);
  return ear ? go({ ...mix(chin, ear, 0.36) }, 0.1) : chin;
}

export interface Crop { /** picture height on screen (px) */ h: number; w: number; left: number; top: number }
/**
 * Which part of the picture fills a W×H view: the person's head, hands and hips over the whole story, with
 * room on the side the other man comes from. The picture always covers the view, unless that would cut off
 * something that matters; then it gets smaller and leaves a border.
 */
export function cropFor(img: ImageAt, times: number[], aspect: number, W: number, H: number, room: { left: number; right: number }): Crop {
  let l = 1, r = 0, t = 1, b = 0;
  for (const at of times) { const p = img(at); for (const i of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) { const q = p[i]; if (!q || q.v < 0.4) continue; l = Math.min(l, q.x); r = Math.max(r, q.x); t = Math.min(t, q.y); b = Math.max(b, q.y); } }
  if (r <= l || b <= t) { l = 0.2; r = 0.8; t = 0.1; b = 0.8; }
  const tall = b - t, wide = (r - l) * aspect; // in picture heights
  t -= tall * 0.24; b += tall * 0.06; l -= (room.left * tall) / aspect; r += (room.right * tall) / aspect;
  l = Math.max(0, l); r = Math.min(1, r); t = Math.max(0, t); b = Math.min(1, b);
  const cover = Math.max(H, W / aspect), need = Math.min(H / (b - t), W / ((r - l) * aspect)), must = Math.min(H / Math.max(0.1, tall * 1.12), W / Math.max(0.1, wide * 1.12));
  const h = Math.max(Math.min(H, W / aspect), Math.min(cover * 1.9, need >= cover ? need : Math.min(cover, must)));
  const w = h * aspect, put = (view: number, size: number, c: number) => (size <= view ? (view - size) / 2 : Math.max(view - size, Math.min(0, view / 2 - c * size)));
  return { h, w, left: put(W, w, (l + r) / 2), top: put(H, h, (t + b) / 2) };
}

/** The recorded body in the picture's own axes, from the script's clip. */
export function bodyAt(clip: CounterScript['clip']): (t: number) => Record<number, { x: number; y: number; z: number }> {
  return (t) => {
    let i = 0; while (i < clip.length - 2 && clip[i + 1].t <= t) i++;
    const a = clip[i], b = clip[Math.min(i + 1, clip.length - 1)], k = b === a ? 0 : Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1))), out: Record<number, { x: number; y: number; z: number }> = {};
    for (const j in WEIGHT) { const p = a.world[j], q = b.world[j]; out[j] = { x: p.x + (q.x - p.x) * k, y: -(p.y + (q.y - p.y) * k), z: -(p.z + (q.z - p.z) * k) }; }
    return out;
  };
}

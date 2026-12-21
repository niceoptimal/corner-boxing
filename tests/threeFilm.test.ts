// The counter on the user's own video: camera worked out from the body, the glove's place in the picture,
// the crop, and the video as the only clock.
import { describe, expect, it } from 'vitest';
import { cropFor, bodyAt, filmTrack, fitCamera, focalOf, spotInImage, toImage, toRay, type P2 } from '../src/three/filmFit';
import { FilmClock, FilmSync } from '../src/three/filmSync';
import { scenario, SCENARIOS } from './tools/counterClips';

type V = { x: number; y: number; z: number };
/** a phone somewhere in the room, with its own lens and tilt; points are in the body's axes (x right, y up, z to the camera) */
const phone = (o: { x?: number; y?: number; d?: number; f?: number; pitch?: number; aspect?: number } = {}) => {
  const { x = 0.15, y = 0.2, d = 2.6, f = 0.86, pitch = 0.05, aspect = 0.75 } = o, F = f * Math.max(1, aspect), c = Math.cos(pitch), s = Math.sin(pitch);
  return (p: V): P2 => { const X = p.x - x, Y = p.y - y, Z = p.z - d, yy = Y * c + Z * s, zz = Z * c - Y * s; return { x: 0.5 + ((X / -zz) * F) / aspect, y: 0.5 - (yy / -zz) * F, v: 1 }; };
};
/** nose, ears, mouth and the rest of a standing person in guard */
const BODY: Record<number, V> = { 0: { x: 0, y: 0.62, z: 0.2 }, 7: { x: 0.075, y: 0.64, z: 0.09 }, 8: { x: -0.075, y: 0.64, z: 0.09 }, 9: { x: 0.025, y: 0.575, z: 0.18 }, 10: { x: -0.025, y: 0.575, z: 0.18 },
  11: { x: 0.18, y: 0.45, z: 0.05 }, 12: { x: -0.18, y: 0.45, z: -0.05 }, 13: { x: 0.2, y: 0.25, z: 0.15 }, 14: { x: -0.2, y: 0.25, z: 0.1 }, 15: { x: 0.08, y: 0.5, z: 0.3 }, 16: { x: -0.1, y: 0.1, z: 0.25 }, 23: { x: 0.1, y: 0, z: 0 }, 24: { x: -0.1, y: 0, z: 0 } };
const CHIN = { x: 0, y: 0.535, z: 0.17 };
const see = (cam: (p: V) => P2, b = BODY) => Object.fromEntries(Object.entries(b).map(([i, p]) => [i, cam(p)])) as Record<number, P2>;

describe('film: where the phone stood', () => {
  it('goes from the picture to a ray and back', () => {
    for (const a of [0.5625, 0.75, 1.33, 1.78]) { const q = toImage(toRay({ x: 0.31, y: 0.77 }, a), a); expect(q.x).toBeCloseTo(0.31, 6); expect(q.y).toBeCloseTo(0.77, 6); }
  });
  it('finds a camera with our lens exactly', () => {
    const c = fitCamera(BODY, see(phone({ f: 0.8, pitch: 0 })), 0.75)!;
    expect(c.d).toBeCloseTo(2.6, 3); expect(c.x).toBeCloseTo(-0.15, 3); expect(c.y).toBeCloseTo(-0.2, 3);
  });
  it('puts the body where the picture has it, also with another lens, tilt or format', () => {
    for (const o of [{ f: 0.7 }, { f: 1.05, pitch: 0.15 }, { pitch: -0.12, d: 1.8 }, { d: 4 }, { aspect: 1.33 }, { aspect: 0.5625, x: -0.3 }]) {
      const asp = o.aspect ?? 0.75, im = see(phone(o)), c = fitCamera(BODY, im, asp)!;
      for (const i of [0, 7, 8, 11, 12, 23, 24]) { const p = BODY[i], q = toImage({ x: (p.x + c.x) / (c.d - p.z), y: (p.y + c.y) / (c.d - p.z) }, asp); expect(Math.hypot((q.x - im[i].x) * asp, q.y - im[i].y), `${JSON.stringify(o)} ${i}`).toBeLessThan(0.025); }
    }
  });
  it('ignores points the camera did not see, and gives up without a body', () => {
    const im = see(phone({ f: 0.8, pitch: 0 })); im[23] = { x: 0, y: 0, v: 0.1 };
    expect(fitCamera(BODY, im, 0.75)!.d).toBeCloseTo(2.6, 3);
    for (const i in im) im[i].v = 0.1; expect(fitCamera(BODY, im, 0.75)).toBeNull();
  });
  it('is steady on a trembling recording, for every scenario', () => {
    for (const name of SCENARIOS) {
      const s = scenario(name), body = bodyAt(s.clip), cam = phone(); let r = 5; const n = () => { r = (r * 16807) % 2147483647; return (r / 2147483647 - 0.5) * 0.008; };
      const cache = new Map<number, Record<number, P2>>(), img = (t: number) => { const k = Math.round(t / 33); if (!cache.has(k)) { const im = see(cam, body(t) as Record<number, V>); for (const i in im) { im[i].x += n(); im[i].y += n(); } cache.set(k, im); } return cache.get(k)!; };
      const at = filmTrack(body, img, 0.75, s.clip[0].t, s.clip[s.clip.length - 1].t)!; expect(at, name).toBeTruthy();
      let last = at(-800); for (let t = -784; t < 1200; t += 16) { const c = at(t); expect(Math.hypot(c.x - last.x, c.y - last.y), `${name} ${t}`).toBeLessThan(0.02); expect(Math.abs(c.d - last.d)).toBeLessThan(0.03); last = c; }
    }
  });
});

describe('film: where the glove belongs in the picture', () => {
  it('finds the chin within 2 % of the picture height', () => {
    for (const o of [{}, { d: 1.8 }, { d: 3.5, f: 0.7 }, { pitch: 0.15 }, { aspect: 1.33 }]) {
      const cam = phone(o), a = (o as { aspect?: number }).aspect ?? 0.75, q = spotInImage(see(cam), 'chinFront', a)!, want = cam(CHIN);
      expect(Math.hypot((q.x - want.x) * a, q.y - want.y), JSON.stringify(o)).toBeLessThan(0.02);
    }
  });
  it('puts left and right on the right sides, temples above the chin, body shots on the body', () => {
    const p = see(phone()), at = (n: Parameters<typeof spotInImage>[1]) => spotInImage(p, n, 0.75)!;
    expect(at('chinLeft').x).toBeGreaterThan(at('chinFront').x); expect(at('chinRight').x).toBeLessThan(at('chinFront').x); // unmirrored: own left is picture right
    expect(at('templeRight').y).toBeLessThan(p[0].y); expect(at('templeRight').x).toBeLessThan(p[0].x);
    for (const n of ['bodyLeft', 'bodyFront', 'bodyRight'] as const) { expect(at(n).y).toBeGreaterThan(p[11].y); expect(at(n).y).toBeLessThan(p[23].y); }
  });
  it('has no answer when the face is not in the picture', () => { const p = see(phone()); p[0].v = 0.1; expect(spotInImage(p, 'chinFront', 0.75)).toBeNull(); });
});

describe('film: the crop', () => {
  const img = () => see(phone());
  it('fills the view and keeps head, hands and hips in it', () => {
    for (const [W, H, a] of [[360, 354, 0.75], [354, 197, 0.75], [360, 354, 0.5625], [360, 354, 1.33], [700, 250, 1.33]]) {
      const im = () => see(phone({ aspect: a })), c = cropFor(im, [0, 100], a, W, H, { left: 0.8, right: 0.1 }); void img;
      for (const i of [0, 11, 12, 15, 16]) { const p = im()[i], x = c.left + p.x * c.w, y = c.top + p.y * c.h; expect(x, `${W}x${H} ${a} ${i}`).toBeGreaterThan(0); expect(x).toBeLessThan(W); expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(H); }
      expect(c.w / c.h).toBeCloseTo(a, 5); // never stretched
      if (c.w >= W) { expect(c.left).toBeLessThanOrEqual(0); expect(c.left + c.w).toBeGreaterThanOrEqual(W - 0.01); }
    }
  });
  it('the canvas shows the same part: focal length and crop agree', () => { expect(focalOf(0.75)).toBeCloseTo(0.8); expect(focalOf(1.5)).toBeCloseTo(1.2); });
});

describe('film: the video is the clock', () => {
  it('runs smoothly between pictures, never backwards and never more than a picture ahead', () => {
    const c = new FilmClock(); let last = -1;
    for (let wall = 0; wall < 2000; wall += 16) { const pic = Math.floor((wall * 0.25) / 33.3) * 33.3; c.seen(pic, wall - ((wall * 0.25) % 33.3) / 0.25); const t = c.at(wall, 0.25); expect(t).toBeGreaterThanOrEqual(last); expect(t - pic).toBeLessThanOrEqual(42); expect(t).toBeGreaterThanOrEqual(pic - 0.01); last = t; }
  });
  it('waits when the video stalls and follows when it jumps', () => {
    const c = new FilmClock(); c.seen(1000, 0); expect(c.at(5000, 1)).toBe(1042); c.seen(3000, 5000); expect(c.at(5000, 1)).toBe(3000); c.seen(200, 5016); expect(c.at(5016, 1)).toBe(200);
  });

  const fake = (over: object = {}) => ({ currentTime: 0, paused: true, ended: false, seeking: false, readyState: 4, playbackRate: 1, error: null, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; }, ...over });
  const OFF = 1650; // script time 0 is 1.65 s into the video
  it('shows the script time that belongs to the picture, with the offset, whatever the wall clock did', () => {
    const v = fake(), s = new FilmSync(v as unknown as HTMLVideoElement, OFF); s.seek(-900); expect(v.currentTime).toBeCloseTo(0.75, 6);
    let t = -900, wall = 0;
    for (let i = 0; i < 300; i++) { const dt = i % 40 === 0 ? 180 : 16; wall += dt; t = s.tick(wall, Math.min(50, dt), 0.4, true, t); if (!v.paused) v.currentTime += (dt / 1000) * v.playbackRate * (i % 7 ? 1 : 0.6); expect(Math.abs(t + OFF - v.currentTime * 1000)).toBeLessThan(80); }
    expect(v.playbackRate).toBeCloseTo(0.4, 6); expect(t).toBeGreaterThan(-300);
  });
  it('holds the story while the video seeks, and reports a video that never comes', () => {
    const v = fake({ seeking: true }), s = new FilmSync(v as unknown as HTMLVideoElement, OFF); expect(s.tick(16, 16, 1, true, -500)).toBe(-500); expect(s.shown).toBe(false);
    for (let i = 0; i < 200; i++) s.tick(i * 50, 50, 1, true, -500); expect(s.failed).toBe(true);
  });
  it('stands on the exact picture when paused', () => { const v = fake({ currentTime: 2 }), s = new FilmSync(v as unknown as HTMLVideoElement, OFF); expect(s.tick(0, 16, 1, false, 0)).toBeCloseTo(350, 6); expect(s.tick(500, 16, 1, false, 0)).toBeCloseTo(350, 6); });
  it('finishes the story on the last picture when the video ends early', () => { const v = fake({ currentTime: 2, ended: true }), s = new FilmSync(v as unknown as HTMLVideoElement, OFF); let t = s.tick(0, 16, 1, true, 350); t = s.tick(16, 16, 1, true, t); expect(t).toBeCloseTo(366, 6); });
});

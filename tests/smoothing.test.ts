// The landmark clean-up: steady at rest, hardly any lag on a punch, and tracker glitches
// (arms swapped, a wrist snapping to the face, dropped frames) repaired instead of passed on.
import { describe, expect, it } from 'vitest';
import { PoseSmoother } from '../src/engine/smoothing';
import { guardPose, punchSequence, toFrame } from '../src/engine/synthPose';
import { LM } from '../src/engine/landmarks';
import type { PoseFrame } from '../src/engine/types';
import { rng } from './fightSim';

const rms = (a: number[]) => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); };
const jabs = (fps: number) => punchSequence('jab', { fps, noise: 0, outMs: 160, pre: Math.round(fps / 2) });

describe('smoothing', () => {
  for (const fps of [15, 30, 60]) {
    it(`${fps} fps: at least halves jitter at rest at 30+ fps and never adds any`, () => {
      const s = new PoseSmoother(), r = rng(3), raw: number[] = [], out: number[] = [];
      for (let i = 0; i < fps * 6; i++) {
        const f = toFrame(guardPose(), (i * 1000) / fps, r, 0.006);
        const o = s.apply(f);
        if (i > fps) { raw.push(f.world[LM.leftWrist].x); out.push(o.world[LM.leftWrist].x); }
      }
      expect(rms(out)).toBeLessThan(rms(raw) * (fps >= 30 ? 0.55 : 0.85));
    });
    it(`${fps} fps: a jab keeps its reach and lags less than 20 ms on the way out`, () => {
      const s = new PoseSmoother(), fr = jabs(fps), z = (f: PoseFrame) => f.world[LM.leftWrist].z;
      const raw = fr.map(z), out = fr.map((f) => z(s.apply(f)));
      const travel = raw[0] - Math.min(...raw);
      expect(raw[0] - Math.min(...out)).toBeGreaterThan(travel * 0.93);
      // time at which each is half way out
      const half = raw[0] - travel / 2;
      const cross = (a: number[]) => { const i = a.findIndex((v) => v < half); return fr[i - 1].t + ((a[i - 1] - half) / (a[i - 1] - a[i])) * (fr[i].t - fr[i - 1].t); };
      expect(cross(out) - cross(raw)).toBeLessThan(20);
    });
  }
  it('arms swapped left/right for three frames come out the right way round', () => {
    const s = new PoseSmoother();
    let worst = 0;
    jabs(30).forEach((f, i) => {
      const g = structuredClone(f);
      if (i >= 19 && i < 22) for (const set of [g.world, g.image]) for (const [a, b] of [[13, 14], [15, 16], [17, 18], [19, 20], [21, 22]]) { const x = set[a]; set[a] = set[b]; set[b] = x; }
      const o = s.apply(g);
      worst = Math.max(worst, Math.abs(o.world[LM.rightWrist].z - f.world[LM.rightWrist].z));
    });
    expect(worst).toBeLessThan(0.08);
  });
  it('an extended wrist that snaps to the face for two frames stays out; a real move is accepted', () => {
    const s = new PoseSmoother(), p = guardPose();
    p[LM.leftWrist] = { x: 0.1, y: -0.45, z: -0.6 }; p[LM.leftElbow] = { x: 0.16, y: -0.42, z: -0.3 };
    let t = 0, o!: PoseFrame;
    const feed = (snap: boolean) => { const f = toFrame(p, t); if (snap) { f.world[LM.leftWrist] = { ...f.world[LM.nose] }; f.image[LM.leftWrist] = { ...f.image[LM.nose] }; } o = s.apply(f); t += 33; return o.world[LM.leftWrist].z; };
    for (let i = 0; i < 15; i++) feed(false);
    expect(feed(true)).toBeLessThan(-0.55);
    expect(feed(true)).toBeLessThan(-0.55);
    for (let i = 0; i < 12; i++) feed(true);
    expect(o.world[LM.leftWrist].z).toBeGreaterThan(-0.15);
  });
  it('a dropped frame keeps its history, a long absence starts afresh', () => {
    const s = new PoseSmoother(), r = rng(5);
    for (let i = 0; i < 30; i++) s.apply(toFrame(guardPose(), i * 33, r, 0.006));
    s.miss(30 * 33);
    const bumped = toFrame(guardPose(), 31 * 33); bumped.world[LM.nose].x += 0.02;
    expect(s.apply(bumped).world[LM.nose].x).toBeLessThan(0.016);
    s.miss(3000);
    const back = toFrame(guardPose(), 3033); back.world[LM.nose].x += 0.3;
    expect(s.apply(back).world[LM.nose].x).toBeCloseTo(0.3, 5);
  });
});

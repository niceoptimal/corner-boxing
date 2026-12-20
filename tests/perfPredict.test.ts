import { describe, expect, it } from 'vitest';
import { PosePredictor, PREDICT } from '../src/lib/posePredict';

/** One point that punches out and back along x: still, 150 ms out (25% of the picture), 30 ms hold, 200 ms back, still. */
const punchX = (t: number) => {
  const e = (k: number) => k * k * (3 - 2 * k);
  if (t < 600) return 0.3;
  if (t < 750) return 0.3 + 0.25 * e((t - 600) / 150);
  if (t < 780) return 0.55;
  if (t < 980) return 0.55 - 0.25 * e((t - 780) / 200);
  return 0.3;
};
const noise = (seed: number) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s / 2147483647 - 0.5) * 2; }; };

/** Simulates tracker results arriving `latency` late while the screen draws at 60 Hz. */
function play(f: (t: number) => number, o: { fps: number; latency: number; noise?: number; until?: number }) {
  const p = new PosePredictor(1), r = noise(7);
  const err: number[] = [], errHold: number[] = [], shown: number[] = [];
  const dt = 1000 / o.fps;
  let next = 0, held = f(0), started = false;
  for (let now = 0; now < (o.until ?? 1500); now += 1000 / 60) {
    while (next * dt + o.latency <= now) {
      const t = next++ * dt;
      held = f(t) + (o.noise ?? 0) * r();
      p.push([{ x: held, y: 0.5, visibility: 1 }], t, now);
      started = true;
    }
    if (!started) continue;
    p.sample(now, now);
    shown.push(p.out[0]);
    err.push(Math.abs(p.out[0] - f(now))); errHold.push(Math.abs(held - f(now)));
  }
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  return { mean: mean(err), meanHold: mean(errHold), max: Math.max(...err), maxHold: Math.max(...errHold), shown };
}

describe('skeleton prediction', () => {
  // Realistic for a worker tracker: results 30-60 times a second, 20-40 ms old.
  for (const [fps, latency] of [[60, 20], [60, 30], [30, 25], [30, 40]] as const) {
    it(`follows a punch closer than showing the last result (${fps} fps, ${latency} ms late)`, () => {
      const r = play(punchX, { fps, latency, noise: 0.002, until: 1100 });
      console.info(`punch ${fps} fps/${latency} ms: mean error ${(r.mean * 100).toFixed(2)}% vs ${(r.meanHold * 100).toFixed(2)}% held; worst ${(r.max * 100).toFixed(1)}% vs ${(r.maxHold * 100).toFixed(1)}%`);
      expect(r.mean).toBeLessThan(r.meanHold * 0.75);
      expect(r.max).toBeLessThan(r.maxHold);
    });
    it(`barely overshoots the end of a punch (${fps} fps, ${latency} ms late)`, () => {
      const r = play(punchX, { fps, latency });
      expect(Math.max(...r.shown)).toBeLessThan(0.55 + 0.25 * 0.15);
      expect(Math.min(...r.shown)).toBeGreaterThan(0.3 - 0.25 * 0.15);
    });
    it(`stays with ordinary movement: swaying, stepping (${fps} fps, ${latency} ms late)`, () => {
      const r = play((t) => 0.5 + 0.12 * Math.sin((t / 1000) * 2 * Math.PI * 0.8), { fps, latency, noise: 0.002, until: 4000 });
      console.info(`sway  ${fps} fps/${latency} ms: mean error ${(r.mean * 100).toFixed(2)}% vs ${(r.meanHold * 100).toFixed(2)}% held`);
      expect(r.mean).toBeLessThan(r.meanHold * 0.75);
    });
  }
  it('is no worse than the last result when the tracker is slow (15 fps, 80 ms late)', () => {
    const r = play(punchX, { fps: 15, latency: 80, noise: 0.002, until: 1100 });
    expect(r.mean).toBeLessThan(r.meanHold * 1.05);
  });

  it('is calmer than the raw tracker when you stand still', () => {
    const r = play(() => 0.5, { fps: 30, latency: 40, noise: 0.004, until: 5000 });
    expect(r.mean).toBeLessThan(r.meanHold * 0.75);
    expect(r.max).toBeLessThan(0.004);
  });

  it('never carries a point further than the limits', () => {
    const p = new PosePredictor(1);
    for (let i = 0; i < 6; i++) p.push([{ x: i * 0.4, y: 0, visibility: 1 }], i * 33, i * 33); // absurd speed
    for (let now = 165; now < 900; now += 16) p.sample(now, now);
    expect(Math.abs(p.out[0] - 2)).toBeLessThanOrEqual(PREDICT.maxShift + 1e-6);
  });

  it('one wild measurement is not followed off the body', () => {
    const p = new PosePredictor(1);
    for (let i = 0; i < 10; i++) { p.push([{ x: 0.5, y: 0.5 }], i * 33, i * 33); p.sample(i * 33, i * 33); }
    p.push([{ x: 0.6, y: 0.5 }], 330, 330);
    let far = 0;
    for (let now = 330; now < 363; now += 8) { p.sample(now + 30, now); far = Math.max(far, p.out[0]); }
    expect(far).toBeLessThan(0.68);
  });

  it('holds, then fades when the body is lost, and starts clean when it returns', () => {
    const p = new PosePredictor(1);
    for (let i = 0; i < 5; i++) { p.push([{ x: 0.2 + i * 0.02, y: 0.5 }], i * 33, i * 33); p.sample(i * 33, i * 33); }
    const lost = 4 * 33;
    expect(p.alpha(lost + 100)).toBe(1);
    const mid = p.alpha(lost + PREDICT.hold + PREDICT.fade / 2);
    expect(mid).toBeGreaterThan(0.2); expect(mid).toBeLessThan(0.8);
    expect(p.alpha(lost + 1000)).toBe(0);
    p.push(null, lost + 1000, lost + 1000);
    p.push([{ x: 0.9, y: 0.1 }], lost + 1100, lost + 1100);
    p.sample(lost + 1110, lost + 1110);
    expect(p.out[0]).toBeCloseTo(0.9, 5); // no sweep across the screen from the old position
    expect(p.alpha(lost + 1110)).toBe(1);
  });

  it('ignores results that arrive out of order', () => {
    const p = new PosePredictor(1);
    p.push([{ x: 0.5, y: 0.5 }], 100, 100); p.push([{ x: 0.9, y: 0.5 }], 90, 110);
    p.sample(110, 110);
    expect(p.out[0]).toBeCloseTo(0.5, 5);
  });
});

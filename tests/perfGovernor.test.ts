import { describe, expect, it } from 'vitest';
import { LEVELS, QualityGovernor } from '../src/lib/qualityGovernor';
import { packPose, PACK_LEN, unpackPose } from '../src/lib/posePack';

/** Runs `sec` seconds; `world(level)` says how the phone copes at that quality. */
function run(g: QualityGovernor, sec: number, world: (level: number) => { gap: number; fps?: number; cam?: number }, t0 = 1) {
  let now = t0, changes = 0;
  const end = now + sec * 1000;
  while (now < end) {
    const w = world(g.level);
    now += w.gap;
    if (g.frame(now, w.gap, { tracking: w.fps !== undefined, trackingFps: w.fps ?? 0, cameraFps: w.cam ?? 60 })) changes++;
  }
  return { now, changes };
}
const DISPLAY = 1000 / 60;

describe('3D quality governor', () => {
  it('stays at full quality when everything keeps up', () => {
    const g = new QualityGovernor();
    expect(run(g, 60, () => ({ gap: DISPLAY, fps: 45 })).changes).toBe(0);
    expect(g.level).toBe(0);
  });
  it('gives way within a few seconds when tracking falls behind, even if the picture is smooth', () => {
    const g = new QualityGovernor();
    run(g, 5, (l) => ({ gap: DISPLAY, fps: 18 + l * 6 }));
    expect(g.level).toBeGreaterThanOrEqual(2);
  });
  it('settles on the best level the phone can hold, without flapping', () => {
    const g = new QualityGovernor();
    const r = run(g, 600, (l) => ({ gap: l >= 2 ? DISPLAY : 30, fps: 32 }));
    expect(r.changes).toBeLessThan(20); // ten minutes
    expect(g.level).toBeGreaterThanOrEqual(1);
  });
  it('steps back up when the load goes away', () => {
    const g = new QualityGovernor();
    const a = run(g, 20, (l) => ({ gap: DISPLAY, fps: l < 3 ? 20 : 32 }));
    expect(g.level).toBeGreaterThanOrEqual(2);
    run(g, 120, () => ({ gap: DISPLAY, fps: 40 }), a.now);
    expect(g.level).toBe(0);
  });
  it('does not blame the picture for a slow camera in a dark room', () => {
    const g = new QualityGovernor();
    run(g, 30, () => ({ gap: DISPLAY, fps: 14.5, cam: 15 }));
    expect(g.level).toBe(0);
  });
  it('recognises a screen capped at 30 fps (Low Power Mode) and returns to a sharp picture', () => {
    const g = new QualityGovernor();
    run(g, 120, () => ({ gap: 1000 / 30, fps: 40 }));
    expect(g.level).toBe(0);
  });
  it('does not mistake a badly overloaded phone for a capped screen', () => {
    const g = new QualityGovernor();
    const a = run(g, 100, () => ({ gap: 90, fps: 30 }));
    run(g, 30, () => ({ gap: 60, fps: 30 }), a.now);
    expect(g.level).toBeGreaterThanOrEqual(2);
  });
  it('never exceeds the ceiling set when tracking shares the main thread', () => {
    const g = new QualityGovernor(); g.best = 2;
    run(g, 120, () => ({ gap: DISPLAY, fps: 40 }));
    expect(g.level).toBe(2);
    expect(LEVELS[g.level].minGap).toBeGreaterThan(0);
  });
});

describe('pose packing', () => {
  it('survives the trip to the main thread', () => {
    const mk = (k: number) => Array.from({ length: 33 }, (_, i) => ({ x: i / 40 + k, y: -i / 50, z: i / 99, visibility: i / 33 }));
    const a = packPose(mk(0), mk(1));
    expect(a.length).toBe(PACK_LEN);
    const b = unpackPose(a);
    expect(b.image).toHaveLength(33); expect(b.world).toHaveLength(33);
    for (const [got, want] of [[b.image, mk(0)], [b.world, mk(1)]] as const) got.forEach((p, i) => {
      expect(p.x).toBeCloseTo(want[i].x, 5); expect(p.y).toBeCloseTo(want[i].y, 5); expect(p.z).toBeCloseTo(want[i].z, 5); expect(p.visibility).toBeCloseTo(want[i].visibility, 5);
    });
  });
});

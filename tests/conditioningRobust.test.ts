// Conditioning reps under realistic filming: landscape and portrait phones, 12-60 fps, tracking
// noise, arms that never read fully straight, depth under-read from the front. Plus things that
// must NOT count, and the hands-free gestures around them.
import { describe, expect, it } from 'vitest';
import { makeCounter, PlankTimer, type ExerciseId } from '../src/engine/repCounters';
import { GestureTracker } from '../src/engine/gestures';
import { assessFrame, QualityFilter } from '../src/engine/frameQuality';
import { checkForm, FormFilter } from '../src/engine/formChecks';
import { computeFeatures } from '../src/engine/features';
import { guardPose, toFrame } from '../src/engine/synthPose';
import { LM } from '../src/engine/landmarks';
import { Tracker } from '../src/engine/tracker';
import type { Landmark, PoseFrame, Vec3 } from '../src/engine/types';
import { rng } from './fightSim';

type Joints = Record<number, Vec3>;
const V = (x: number, y: number, z = 0): Vec3 => ({ x, y, z });
interface Cam { aspect: number; fps: number; noise: number; depth: number }
const CAMS: Cam[] = [
  { aspect: 1.778, fps: 30, noise: 0.006, depth: 0.6 }, { aspect: 0.5625, fps: 24, noise: 0.008, depth: 0.6 },
  { aspect: 1.333, fps: 12, noise: 0.004, depth: 0.5 }, { aspect: 0.75, fps: 60, noise: 0.01, depth: 0.7 },
];

/** Metric joints (x right, y down with the floor at 0, z away) → a tracked frame. */
function film(j: Joints, t: number, c: Cam, r: () => number, hide: Record<number, number> = {}): PoseFrame {
  const width = Math.max(2.4, 2.4 * c.aspect), height = width / c.aspect;
  const hip = V((j[23].x + j[24].x) / 2, (j[23].y + j[24].y) / 2, (j[23].z + j[24].z) / 2);
  const world: Landmark[] = [], image: Landmark[] = [];
  for (let i = 0; i < 33; i++) {
    const p = j[i] ?? j[0], n = () => (r() - 0.5) * 2 * c.noise, visibility = hide[i] ?? 0.95;
    const x = p.x + n(), y = p.y + n();
    world.push({ x: x - hip.x, y: y - hip.y, z: (p.z - hip.z) * c.depth + n() * 2, visibility });
    image.push({ x: 0.5 + x / width, y: 0.94 + y / height, z: 0, visibility });
  }
  return { t, world, image, aspect: c.aspect };
}
/** Elbow or knee between two points, bent toward `side`. */
function bend(a: Vec3, b: Vec3, l1: number, l2: number, side: Vec3): Vec3 {
  const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, D = Math.min(l1 + l2 - 1e-4, Math.hypot(d.x, d.y, d.z));
  const u = { x: d.x / D, y: d.y / D, z: d.z / D }, k = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - k * k));
  const dot = side.x * u.x + side.y * u.y + side.z * u.z, p = { x: side.x - u.x * dot, y: side.y - u.y * dot, z: side.z - u.z * dot }, pl = Math.hypot(p.x, p.y, p.z) || 1;
  return V(a.x + u.x * k + (p.x / pl) * h, a.y + u.y * k + (p.y / pl) * h, a.z + u.z * k + (p.z / pl) * h);
}
/** Side view, head left. reach = shoulder height over the hands (0.52 locked out, ~0.2 chest low). */
function pushup(reach: number, sag = 0): Joints {
  const sh = V(-0.7, -0.04 - reach), an = V(0.72, -0.1), hand = V(-0.68, -0.04);
  const hip = V(-0.16, sh.y + (an.y - sh.y) * 0.38 + sag), knee = V(0.28, (hip.y + an.y) / 2), el = bend(sh, hand, 0.28, 0.26, V(1, 0, 0));
  const o: Joints = { 0: V(-0.9, sh.y - 0.02) };
  for (const [l, p] of [[11, sh], [13, el], [15, hand], [23, hip], [25, knee], [27, an]] as const) { o[l] = p; o[l + 1] = { ...p, z: 0.3 }; }
  return o;
}
/** Front view squat; drop = how far the hips come down (m). */
function squat(drop: number): Joints {
  const o: Joints = { 0: V(0, -1.62 + drop, -0.1) };
  for (const s of [1, -1]) {
    const i = s > 0 ? 0 : 1, hip = V(0.1 * s, -0.92 + drop, drop * 0.45), an = V(0.17 * s, -0.08, 0);
    o[23 + i] = hip; o[27 + i] = an; o[25 + i] = bend(hip, an, 0.425, 0.425, V(0.35 * s, 0, -1));
    o[11 + i] = V(0.18 * s, -1.42 + drop, drop * 0.1); o[13 + i] = V(0.2 * s, -1.3 + drop, -0.2); o[15 + i] = V(0.1 * s, -1.4 + drop, -0.3);
  }
  return o;
}
function standing(elbowBend = 0): Joints {
  const o = squat(0);
  for (const i of [0, 1]) { const sh = o[11 + i]; o[15 + i] = V(sh.x, sh.y + 0.53 - 0.35 * elbowBend, sh.z - 0.2 * elbowBend); o[13 + i] = bend(sh, o[15 + i], 0.28, 0.26, V(0, 0, 1)); }
  return o;
}
function play(id: ExerciseId, at: (s: number) => Joints, sec: number, c: Cam, hide?: Record<number, number>, seed = 1) {
  const counter = makeCounter(id), r = rng(seed), tr = new Tracker({ stance: 'orthodox', calib: null, boxing: false, needFullBody: true }), verdicts: string[] = [], gestures: string[] = [];
  for (let t = 0; t < sec * 1000; t += 1000 / c.fps) {
    const o = tr.process(film(at(t / 1000), t, c, r, hide), t);
    gestures.push(...o.gestures);
    for (const e of counter.update(o.frame!).events) verdicts.push(e.verdict.reason ?? e.verdict.status);
  }
  return { counter, verdicts, gestures };
}
/** 0→1→0 once per `period`, for `reps`, after a second of rest. */
const wave = (s: number, period: number, reps: number) => (s < 1 || s > 1 + period * reps ? 0 : (1 - Math.cos((2 * Math.PI * (s - 1)) / period)) / 2);

describe('reps under realistic filming', () => {
  for (const c of CAMS) {
    const name = `aspect ${c.aspect}, ${c.fps} fps`;
    it(`push-ups: ${name}`, () => {
      expect(play('pushup', (s) => pushup(0.52 - 0.32 * wave(s, 1.4, 6)), 11, c).verdicts).toEqual(Array(6).fill('clean'));
    });
    it(`push-ups by someone whose arms never read straight: ${name}`, () => {
      expect(play('pushup', (s) => pushup(0.485 - 0.29 * wave(s, 1.2, 5)), 9, c).verdicts).toEqual(Array(5).fill('clean'));
    });
    it(`a straight body isn't called sagging, a sagging one is: ${name}`, () => {
      expect(play('pushup', (s) => pushup(0.52 - 0.32 * wave(s, 1.4, 3), 0.05), 6, c).verdicts).toEqual(Array(3).fill('clean'));
      expect(play('pushup', (s) => pushup(0.52 - 0.32 * wave(s, 1.4, 3), 0.2), 6, c).verdicts).toEqual(Array(3).fill('hips sagging'));
    });
    it(`squats: deep ones count, half ones say go deeper: ${name}`, () => {
      expect(play('squat', (s) => squat(0.42 * wave(s, 1.6, 5)), 10, c).verdicts).toEqual(Array(5).fill('clean'));
      expect(play('squat', (s) => squat(0.17 * wave(s, 1.6, 3)), 7, c).verdicts).toEqual(Array(3).fill('go deeper'));
    });
    it(`jump rope: ${name}`, () => {
      const n = play('jumpRope', (s) => { const h = 0.05 * Math.max(0, Math.sin(2 * Math.PI * 2.1 * s)); const j = standing(0.6); for (const k of Object.keys(j)) j[+k] = { ...j[+k], y: j[+k].y - h }; return j; }, 12, c).verdicts.length;
      expect(Math.abs(n - 25)).toBeLessThanOrEqual(2);
    });
  }

  it('counts the small hops of someone who skips well, at any pace', () => {
    for (const c of CAMS) for (const hz of [1.6, 2.1]) {
      const n = play('jumpRope', (s) => { const h = 0.02 * Math.max(0, Math.sin(2 * Math.PI * hz * s)), j = standing(0.6); for (const k of Object.keys(j)) j[+k] = { ...j[+k], y: j[+k].y - h }; return j; }, 12, c, undefined, 3).verdicts.length;
      expect(Math.abs(n - hz * 12)).toBeLessThanOrEqual(2);
    }
  });
  it('slow squats are not skipping', () => {
    for (const c of CAMS) expect(play('jumpRope', (s) => squat(0.2 * wave(s, 2, 8)), 18, c).verdicts).toEqual([]);
  });
  it('standing still does not count as skipping', () => {
    for (const c of CAMS) expect(play('jumpRope', () => standing(0.6), 10, c).verdicts.length).toBeLessThanOrEqual(1);
  });
  it('bending the elbows while standing is not a push-up', () => {
    expect(play('pushup', (s) => standing(wave(s, 1, 6)), 8, CAMS[0]).verdicts).toEqual([]);
  });
  it('very slow reps count once', () => {
    const slow = (s: number) => (1 - Math.cos(s * 0.15 * 2 * Math.PI)) / 2;
    for (const c of CAMS) for (const seed of [1, 2]) {
      if (c.aspect > 1) expect(play('pushup', (s) => pushup(0.52 - 0.32 * slow(s)), 33.4, c, undefined, seed).verdicts, `push-ups ${c.fps} fps`).toEqual(Array(5).fill('clean'));
      expect(play('squat', (s) => squat(0.42 * slow(s)), 33.4, c, undefined, seed).verdicts, `squats ${c.fps} fps`).toEqual(Array(5).fill('clean'));
    }
  });
  it('lying flat is not a plank; propped up is', () => {
    expect((play('plank', () => pushup(0.04), 5, CAMS[0]).counter as PlankTimer).heldMs).toBeLessThan(300);
    expect((play('plank', () => pushup(0.5), 5, CAMS[0]).counter as PlankTimer).heldMs).toBeGreaterThan(4500);
  });
  it('fast burpees, straight from the jump into the next one, all count', () => {
    const up = standing(), air: Joints = {};
    for (const k of Object.keys(up)) air[+k] = { ...up[+k], y: up[+k].y - 0.25 };
    air[15] = V(0.2, -2.1); air[16] = V(-0.2, -2.1);
    const mixJ = (a: Joints, b: Joints, u: number) => { const o: Joints = {}; for (const k of Object.keys(a)) { const p = a[+k], q = b[+k] ?? b[0]; o[+k] = V(p.x + (q.x - p.x) * u, p.y + (q.y - p.y) * u, p.z + (q.z - p.z) * u); } return o; };
    const floor = pushup(0.4);
    const at = (s: number) => {
      if (s < 1) return up;
      const u = ((s - 1) % 2) / 2, live = s < 1 + 2 * 5;
      if (!live) return up;
      return u < 0.2 ? mixJ(up, floor, u / 0.2) : u < 0.5 ? floor : u < 0.7 ? mixJ(floor, up, (u - 0.5) / 0.2) : u < 0.9 ? mixJ(up, air, Math.sin(((u - 0.7) / 0.2) * Math.PI)) : up;
    };
    expect(play('burpee', at, 13, CAMS[0]).verdicts).toEqual(Array(5).fill('clean'));
  });
  it('a set of push-ups side-on, face and far shoulder hidden, does not auto-pause', () => {
    const r = play('pushup', (s) => pushup(0.52 - 0.32 * wave(s, 1.4, 6)), 11, CAMS[0], { [LM.nose]: 0.3, [LM.rightShoulder]: 0.3, [LM.rightElbow]: 0.2, [LM.rightWrist]: 0.2 });
    expect(r.gestures).toEqual([]);
    expect(r.verdicts.length).toBe(6);
  });
});

describe('hands-free gestures survive real tracking', () => {
  const loop = (from: number, to: number, fn: (t: number) => void) => { for (let t = from; t < to; t += 33) fn(t); };
  it('a dropped frame does not restart the gassed hold, and it fires once per raise', () => {
    const g = new GestureTracker(), ev: string[] = [];
    loop(0, 8000, (t) => ev.push(...g.update({ t, present: t % 660 !== 0, handsUp: t % 495 !== 0, guardUp: false }).events));
    expect(ev).toEqual(['gassed']);
    loop(8000, 8600, (t) => ev.push(...g.update({ t, present: true, handsUp: false, guardUp: true }).events));
    loop(8600, 11000, (t) => ev.push(...g.update({ t, present: true, handsUp: true, guardUp: false }).events));
    expect(ev).toEqual(['gassed', 'gassed']);
  });
  it('a ghost detection for one frame does not stop the auto-pause', () => {
    const g = new GestureTracker(), ev: string[] = [];
    loop(0, 4200, (t) => ev.push(...g.update({ t, present: t % 990 === 0, handsUp: false, guardUp: false }).events));
    expect(ev).toEqual(['pause']);
  });
  it('a camera stall is not a 2 s hold', () => {
    const g = new GestureTracker();
    g.update({ t: 0, present: true, handsUp: true, guardUp: false });
    expect(g.update({ t: 5000, present: true, handsUp: true, guardUp: false }).events).toEqual([]);
  });
});

describe('framing messages', () => {
  it('do not flicker: one bad frame shows nothing, a lasting problem shows once', () => {
    const f = new QualityFilter(), good = assessFrame(toFrame(guardPose(), 0).image, false), none = assessFrame(null, false);
    const shown: (string | null)[] = [];
    for (let t = 0; t < 6000; t += 33) { const q = f.update(t < 3000 ? (t % 330 === 0 && t ? none : good) : none, t); if (q.message !== shown[shown.length - 1]) shown.push(q.message); }
    expect(shown).toEqual([null, 'Step into view']);
  });
  it('blame the framing, not the light, when the body is outside the picture', () => {
    const im = toFrame(guardPose(), 0).image.map((l) => ({ ...l, x: l.x - 0.55, visibility: l.x - 0.55 < 0 ? 0.1 : 0.95 }));
    expect(assessFrame(im, false).issue).not.toBe('lowLight');
    const dim = toFrame(guardPose(), 0, undefined, 0, false, 0.3).image;
    expect(assessFrame(dim, false, 150).issue).not.toBe('lowLight');
    expect(assessFrame(dim, false, 60).issue).toBe('lowLight');
  });
});

describe('stance', () => {
  it('feet level gives no opinion instead of flickering; turned side-on the lead foot still leads', () => {
    const p = guardPose();
    p[LM.leftAnkle] = { x: 0.2, y: 0.85, z: 0.01 }; p[LM.rightAnkle] = { x: -0.2, y: 0.85, z: 0 };
    expect(checkForm(computeFeatures(toFrame(p, 0), 'orthodox')!, null).leadFootForward).toBeNull();
    const side = guardPose();
    for (const k of Object.keys(side)) { const q = side[+k]; side[+k] = { x: q.z, y: q.y, z: -q.x }; } // a quarter turn
    const f = checkForm(computeFeatures(toFrame(side, 0), 'orthodox')!, null);
    expect(f.leadFootForward).toBe(true);
    expect(f.stanceWidth).toBe('ok');
  });
  it('the red legs do not flash while the feet cross for a step', () => {
    const ff = new FormFilter(), ok = checkForm(computeFeatures(toFrame(guardPose(), 0), 'orthodox')!, null), np = guardPose();
    np[LM.leftAnkle] = { x: 0.03, y: 0.85, z: -0.02 }; np[LM.rightAnkle] = { x: -0.03, y: 0.85, z: 0.02 };
    const bad = checkForm(computeFeatures(toFrame(np, 0), 'orthodox')!, null);
    expect(bad.stanceWidth).toBe('narrow');
    let flashes = 0, t = 0;
    for (; t < 6000; t += 33) if (ff.update(t % 1500 > 1250 ? bad : ok, t).bad.includes('legs')) flashes++;
    expect(flashes).toBe(0);
    for (; t < 7500; t += 33) ff.update(bad, t);
    expect(ff.update(bad, t).cue).toBe('Widen your stance');
  });
});

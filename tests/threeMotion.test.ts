// The 3D fighters' motion: no pops, limbs keep their length, feet stay planted, both stances match.
import { describe, expect, it } from 'vitest';
import { LM } from '../src/engine/landmarks';
import { FORE, UPPER, type Pose } from '../src/engine/synthPose';
import type { AttackCue, BotCombo, Cue, MittCue } from '../src/engine/padBot';
import type { Vec3 } from '../src/engine/types';
import { botFrame, type BotScene } from '../src/session/botDraw';
import { sampleMove } from '../src/three/technique';
import type { DemoMove } from '../src/ui/StickFigure';

const MOVES: DemoMove[] = ['guard', 'jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut', 'jabBody', 'crossBody', 'leadHookBody', 'rearHookBody', 'slipLeft', 'slipRight', 'roll', 'duck', 'pullBack', 'pivot', 'stepBack'];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const limbs = (p: Pose, name: string) => {
  for (const [a, b, l] of [[LM.leftShoulder, LM.leftElbow, UPPER], [LM.rightShoulder, LM.rightElbow, UPPER], [LM.leftElbow, LM.leftWrist, FORE], [LM.rightElbow, LM.rightWrist, FORE], [LM.leftHip, LM.leftKnee, 0.43], [LM.rightHip, LM.rightKnee, 0.43], [LM.leftKnee, LM.leftAnkle, 0.45], [LM.rightKnee, LM.rightAnkle, 0.45]] as const) {
    expect(Math.abs(dist(p[a], p[b]) - l), `${name} ${a}-${b}`).toBeLessThan(0.012);
  }
};
const jump = (a: Pose, b: Pose) => Math.max(...Object.keys(a).map((k) => dist(a[+k], b[+k])));

describe('lesson moves', () => {
  it.each(MOVES)('%s: continuous, limbs intact, returns to the start', (m) => {
    let prev = sampleMove(m, 0);
    for (let u = 0.01; u <= 2.0001; u += 0.01) {
      const p = sampleMove(m, u);
      limbs(p, `${m} ${u.toFixed(2)}`);
      expect(jump(prev, p), `${m} jumps at ${u.toFixed(2)}`).toBeLessThan(0.05);
      prev = p;
    }
    expect(jump(prev, sampleMove(m, 0))).toBeLessThan(0.002);
  });
  it('southpaw is the exact mirror', () => {
    for (const m of MOVES) {
      if (m.startsWith('slip')) continue;
      const a = sampleMove(m, 0.8), b = sampleMove(m, 0.8, true);
      for (const [l, r] of [[LM.leftWrist, LM.rightWrist], [LM.leftElbow, LM.rightElbow], [LM.leftFoot, LM.rightFoot]]) {
        expect(a[l].x).toBeCloseTo(-b[r].x); expect(a[l].y).toBeCloseTo(b[r].y); expect(a[l].z).toBeCloseTo(b[r].z);
      }
    }
  });
  it('slips go to the named side in both stances, as the engine grades them', () => {
    for (const south of [false, true]) {
      const x = (m: DemoMove, u: number) => sampleMove(m, u, south)[LM.nose].x;
      expect(x('slipLeft', 1) - x('slipLeft', 0)).toBeGreaterThan(0.1); // the fighter's left is +x
      expect(x('slipRight', 1) - x('slipRight', 0)).toBeLessThan(-0.1);
    }
  });
  it('power punches start from the hips, the jab from the hand', () => {
    const moved = (m: DemoMove, i: number) => dist(sampleMove(m, 0.25)[i], sampleMove(m, 0)[i]) / dist(sampleMove(m, 1)[i], sampleMove(m, 0)[i]);
    expect(moved('cross', LM.rightHip)).toBeGreaterThan(moved('cross', LM.rightWrist));
    expect(moved('jab', LM.leftWrist)).toBeGreaterThan(0.08);
  });
  it('the other hand stays by the face during a punch', () => {
    for (const [m, w] of [['jab', LM.rightWrist], ['cross', LM.leftWrist], ['leadHook', LM.rightWrist], ['rearHook', LM.leftWrist]] as const) {
      const p = sampleMove(m, 1);
      expect(dist(p[w], p[LM.nose]), m).toBeLessThan(0.28);
    }
  });
});

const scene = (cues: Cue[], over: Partial<BotScene> = {}): BotScene => ({ stance: 'orthodox', beatMs: 600, combo: cues.length ? ({ cues } as unknown as BotCombo) : null, tellAmp: 1, labelTells: false, taggedAt: -1e9, banner: null, resting: false, ...over });
const mitt = (at: number, base: 'jab' | 'cross' = 'jab'): MittCue => ({ kind: 'mitt', token: { num: 1, base, target: 'head' } as unknown as MittCue['token'], hand: 'lead', at });
function run(sc: BotScene, from: number, to: number, each: (p: Pose, now: number, prev: Pose | null) => void, dt = 1000 / 60) {
  let prev: Pose | null = null;
  for (let now = from; now <= to; now += dt) { const p = botFrame(sc, now).pose; each(p, now, prev); prev = p; }
}

describe('pad holder', () => {
  it('never pops or stretches, idle, on cues and while swinging', () => {
    for (const tell of ['shoulder', 'cock', 'elbow', 'weight', 'dip', 'eyes', 'step'] as const) for (const attack of ['jab', 'cross', 'leadHook', 'rearHook'] as const) {
      const c = mitt(2000), a: AttackCue = { kind: 'attack', attack, tell, feint: false, tellAt: 3000, at: 3600 };
      run(scene([c, a]), 0, 6000, (p, now, prev) => {
        if (!c.grade && now >= 2000) { c.grade = 'perfect'; c.resolvedAt = now; }
        limbs(p, `${attack}/${tell} ${now.toFixed(0)}`);
        if (prev) expect(jump(prev, p), `${attack}/${tell} at ${now.toFixed(0)}`).toBeLessThan(0.16);
      });
    }
  });
  it('a foot on the floor does not slide', () => {
    run(scene([]), 0, 30000, (p, _n, prev) => {
      for (const i of [LM.leftFoot, LM.rightFoot]) if (prev && Math.abs(p[i].y - prev[i].y) < 1e-9) expect(dist(p[i], prev[i])).toBeLessThan(1e-6);
    });
  });
  it('a harder hit knocks the pad further back', () => {
    const push = (power: number) => {
      const c = mitt(2000), sc = scene([c]);
      let z0 = 0, max = 0;
      run(sc, 0, 2300, (p, now) => {
        if (now < 2000) z0 = p[LM.leftWrist].z;
        else { if (!sc.hit) { sc.hit = { side: 1, power, t: now }; c.grade = 'good'; c.resolvedAt = now; } max = Math.max(max, p[LM.leftWrist].z - z0); }
      });
      return max;
    };
    expect(push(1)).toBeGreaterThan(push(0.2) + 0.015);
    expect(push(1)).toBeGreaterThan(0.04);
  });
  it('the swing arrives on time', () => {
    const a: AttackCue = { kind: 'attack', attack: 'cross', tell: 'cock', feint: false, tellAt: 1500, at: 2000 };
    let best = 0, when = 0;
    run(scene([a]), 0, 2600, (p, now) => { const r = -p[LM.rightWrist].z; if (r > best) { best = r; when = now; } }, 4);
    expect(Math.abs(when - 2000)).toBeLessThan(70);
  });
});

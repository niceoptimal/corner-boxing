// Synthetic "recordings" of typical mistakes for the counter replay: a real move with the mistake put
// in, sampled at 30 fps, hips at the origin, with camera-like jitter (more of it in depth).
import type { Pose } from '../../src/engine/synthPose';
import type { ClipFrame, CounterScript } from '../../src/three/counterTypes';
import { sampleMove } from '../../src/three/technique';
import type { DemoMove } from '../../src/ui/StickFigure';

const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function clip(move: DemoMove, south: boolean, out: number, back: number, edit: (p: Pose, t: number) => void, heading = 0.25): ClipFrame[] {
  let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 2; };
  const frames: ClipFrame[] = [], c = Math.cos(heading), s = Math.sin(heading);
  for (let t = -900; t <= 1300; t += 33.3) {
    const u = t < -out ? 0 : t < 0 ? (t + out) / out : t < 60 ? 1 : Math.min(2, 1 + (t - 60) / back);
    const p = sampleMove(move, u, south); edit(p, t);
    const hx = (p[23].x + p[24].x) / 2, hy = (p[23].y + p[24].y) / 2, hz = (p[23].z + p[24].z) / 2;
    frames.push({ t, world: Array.from({ length: 33 }, (_, i) => { const q = p[i] ?? p[0], x = q.x - hx, z = q.z - hz; return { x: x * c - z * s + noise() * 0.006, y: q.y - hy + noise() * 0.006, z: x * s + z * c + noise() * 0.016, visibility: i > 24 ? 0.7 : 0.95 }; }) });
  }
  return frames;
}
/** drop a hand: its wrist and elbow sink by `dy` metres between a and b, and stay there until c..d */
const sink = (right: boolean, dy: number, a: number, b: number, c: number, d: number) => (p: Pose, t: number) => {
  const k = ss(a, b, t) * (1 - ss(c, d, t)); const ids = right ? [14, 16, 18, 20, 22] : [13, 15, 17, 19, 21];
  ids.forEach((i, j) => { p[i] = { x: p[i].x, y: p[i].y + dy * k * (j ? 1 : 0.35), z: p[i].z + 0.04 * k }; });
};

export function scenario(name: string, stance: 'orthodox' | 'southpaw' = 'orthodox', over: Partial<CounterScript> = {}): CounterScript {
  const S = stance === 'southpaw', rearRight = !S, rear = rearRight ? 'rightArm' : 'leftArm', lead = rearRight ? 'leftArm' : 'rightArm', rs = rearRight ? 'Right' : 'Left', ls = rearRight ? 'Left' : 'Right';
  const hookTo = (side: string) => (side === 'Right' ? 'leadHook' as const : 'rearHook' as const), base = { userStance: stance, defenceAtMs: 0 };
  const all: Record<string, () => CounterScript> = {
    droppedCross: () => ({ ...base, clip: clip('cross', S, 300, 620, sink(rearRight, 0.34, 40, 280, 800, 1150)), openFromMs: 170, openToMs: 820, defence: 'stepBack', counter: [{ punch: hookTo(rs), target: 'head' }], openSpot: `chin${rs}` as 'chinRight', guiltyPart: rear }),
    droppedJab: () => ({ ...base, clip: clip('jab', S, 240, 520, sink(!rearRight, 0.3, 30, 240, 700, 1000)), openFromMs: 140, openToMs: 700, defence: 'slipOutside', counter: [{ punch: 'cross', target: 'head' }], openSpot: `chin${ls}` as 'chinLeft', guiltyPart: lead }),
    slowHook: () => ({ ...base, clip: clip('leadHook', S, 420, 1050, () => undefined), openFromMs: 190, openToMs: 780, defence: 'duck', counter: [{ punch: 'cross', target: 'head' }], openSpot: `chin${ls}` as 'chinLeft', guiltyPart: lead }),
    otherHandLow: () => ({ ...base, clip: clip('jab', S, 240, 420, sink(rearRight, 0.3, -700, -300, 1200, 1300)), openFromMs: -100, openToMs: 600, defence: 'parry', counter: [{ punch: hookTo(rs), target: 'head' }], openSpot: `chin${rs}` as 'chinRight', guiltyPart: rear }),
    wideHook: () => ({ ...base, clip: clip('rearHook', S, 460, 620, (p, t) => { const k = ss(-420, -200, t) * (1 - ss(40, 360, t)), d = rearRight ? -1 : 1; for (const i of rearRight ? [14, 16, 18, 20, 22] : [13, 15, 17, 19, 21]) p[i] = { ...p[i], x: p[i].x + d * 0.14 * k }; }), openFromMs: -260, openToMs: 420, defence: 'duck', counter: [{ punch: 'jab', target: 'head' }], openSpot: 'chinFront', guiltyPart: rear }),
    leaning: () => ({ ...base, clip: clip('cross', S, 300, 700, (p, t) => { const k = ss(-200, 0, t) * (1 - ss(420, 900, t)); for (let i = 0; i < 23; i++) p[i] = { ...p[i], z: p[i].z - 0.16 * k * (i < 11 ? 1.25 : 1), y: p[i].y + 0.06 * k }; }), openFromMs: -20, openToMs: 620, defence: 'slipOutside', counter: [{ punch: 'rearUppercut', target: 'head' }], openSpot: 'chinFront', guiltyPart: 'torso' }),
    square: () => ({ ...base, clip: clip('jab', S, 240, 420, (p) => { const a = S ? -0.62 : 0.62, c = Math.cos(a), s = Math.sin(a); for (const i of [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]) p[i] = { x: p[i].x * c - p[i].z * s, y: p[i].y, z: p[i].x * s + p[i].z * c }; }), openFromMs: 60, openToMs: 650, defence: 'catch', counter: [{ punch: 'cross', target: 'body' }], openSpot: 'bodyFront', guiltyPart: 'legs' }),
  };
  return { ...all[name](), ...over };
}
export const SCENARIOS = ['droppedCross', 'droppedJab', 'slowHook', 'otherHandLow', 'wideHook', 'leaning', 'square'];

import { describe, expect, it } from 'vitest';
import { makeCounter, PlankTimer, type ExerciseId } from '../src/engine/repCounters';
import { LM } from '../src/engine/landmarks';
import type { Landmark, PoseFrame } from '../src/engine/types';

// Side-view push-up: build image + world landmarks from a 2D stick figure (x right, y down).
function pt(x: number, y: number): Landmark { return { x, y, z: 0, visibility: 0.95 }; }
function frameFrom(parts: Record<number, [number, number]>, t: number): PoseFrame {
  const image: Landmark[] = [], world: Landmark[] = [];
  for (let i = 0; i < 33; i++) {
    const [x, y] = parts[i] ?? parts[LM.nose] ?? [0.5, 0.5];
    image.push(pt(x, y));
    world.push({ x: (x - 0.5) * 2, y: (y - 0.5) * 2, z: 0, visibility: 0.95 });
  }
  return { t, image, world };
}

function pushupPose(depth: number, sag = 0) {
  // depth 0 = arms straight, 1 = chest at floor. Body from shoulder (x=.3) to ankle (x=.8).
  const shY = 0.55 + depth * 0.15, ankY = 0.85;
  const hipY = (shY + ankY) / 2 + sag;
  const wrist: [number, number] = [0.3, 0.86];
  // elbow placed so the elbow angle shrinks with depth
  const elbow: [number, number] = [0.3 - 0.02 - depth * 0.1, (shY + 0.86) / 2];
  const p: Record<number, [number, number]> = {
    [LM.nose]: [0.24, shY - 0.03], [LM.leftShoulder]: [0.3, shY], [LM.rightShoulder]: [0.3, shY],
    [LM.leftElbow]: elbow, [LM.rightElbow]: elbow, [LM.leftWrist]: wrist, [LM.rightWrist]: wrist,
    [LM.leftHip]: [0.55, hipY], [LM.rightHip]: [0.55, hipY], [LM.leftKnee]: [0.68, (hipY + ankY) / 2], [LM.rightKnee]: [0.68, (hipY + ankY) / 2],
    [LM.leftAnkle]: [0.8, ankY], [LM.rightAnkle]: [0.8, ankY],
  };
  return p;
}

function runCycles(id: ExerciseId, poseAt: (phase: number, rep: number) => Record<number, [number, number]>, reps: number, framesPerRep = 40) {
  const c = makeCounter(id);
  const verdicts: string[] = [];
  let t = 0;
  for (let r = 0; r < reps; r++) for (let i = 0; i < framesPerRep; i++) {
    const phase = (1 - Math.cos((2 * Math.PI * i) / framesPerRep)) / 2; // 0 -> 1 -> 0
    for (const e of c.update(frameFrom(poseAt(phase, r), t)).events) verdicts.push(e.verdict.status + (e.verdict.reason ? `:${e.verdict.reason}` : ''));
    t += 33;
  }
  for (let i = 0; i < 10; i++) { c.update(frameFrom(poseAt(0, reps), t)); t += 33; }
  return { c, verdicts };
}

describe('rep counters', () => {
  it('counts clean push-ups and rejects shallow ones', () => {
    const { verdicts } = runCycles('pushup', (ph, r) => pushupPose(ph * (r === 2 ? 0.45 : 1)), 4);
    expect(verdicts.length).toBe(4);
    expect(verdicts.filter((v) => v === 'clean').length).toBe(3);
    expect(verdicts[2]).toBe('flawed:go lower');
  });
  it('flags sagging hips on push-ups', () => {
    const { verdicts } = runCycles('pushup', (ph) => pushupPose(ph, 0.09 * ph), 2);
    expect(verdicts).toEqual(['flawed:hips sagging', 'flawed:hips sagging']);
  });

  const squatPose = (ph: number, depth = 1) => {
    // front view, knees bend by moving hips down and knees forward (z) -> use world z via image-free trick:
    const hipY = 0.5 + ph * depth * 0.2;
    const kneeX = 0.03;
    return {
      [LM.nose]: [0.5, hipY - 0.35], [LM.leftShoulder]: [0.58, hipY - 0.28], [LM.rightShoulder]: [0.42, hipY - 0.28],
      [LM.leftHip]: [0.55, hipY], [LM.rightHip]: [0.45, hipY],
      // knee pushed sideways (as seen) to model bend in 2D; world mirrors image here
      [LM.leftKnee]: [0.55 + kneeX + ph * depth * 0.16, 0.7 + ph * depth * 0.02], [LM.rightKnee]: [0.45 - kneeX - ph * depth * 0.16, 0.7 + ph * depth * 0.02],
      [LM.leftAnkle]: [0.6, 0.9], [LM.rightAnkle]: [0.4, 0.9],
      [LM.leftWrist]: [0.56, hipY - 0.2], [LM.rightWrist]: [0.44, hipY - 0.2], [LM.leftElbow]: [0.6, hipY - 0.15], [LM.rightElbow]: [0.4, hipY - 0.15],
    } as Record<number, [number, number]>;
  };
  it('counts squats and rejects shallow ones', () => {
    const { verdicts } = runCycles('squat', (ph, r) => squatPose(ph, r === 1 ? 0.5 : 1), 3);
    expect(verdicts.length).toBe(3);
    expect(verdicts[1]).toBe('flawed:go deeper');
    expect(verdicts[0]).toBe('clean');
  });

  const jackPose = (ph: number, arms = 1) => {
    const armY = 0.55 - ph * arms * 0.5; // wrists from hip level to above head
    const feet = 0.06 + ph * 0.14;
    return {
      [LM.nose]: [0.5, 0.2], [LM.leftShoulder]: [0.56, 0.3], [LM.rightShoulder]: [0.44, 0.3],
      [LM.leftElbow]: [0.62, (0.3 + armY) / 2], [LM.rightElbow]: [0.38, (0.3 + armY) / 2],
      [LM.leftWrist]: [0.64, armY], [LM.rightWrist]: [0.36, armY],
      [LM.leftHip]: [0.54, 0.55], [LM.rightHip]: [0.46, 0.55], [LM.leftKnee]: [0.5 + feet * 0.8, 0.72], [LM.rightKnee]: [0.5 - feet * 0.8, 0.72],
      [LM.leftAnkle]: [0.5 + feet, 0.9], [LM.rightAnkle]: [0.5 - feet, 0.9],
    } as Record<number, [number, number]>;
  };
  it('counts jumping jacks and flags arms not overhead', () => {
    const { verdicts } = runCycles('jumpingJack', (ph, r) => jackPose(ph, r === 1 ? 0.45 : 1), 3);
    expect(verdicts).toEqual(['clean', 'flawed:arms all the way overhead', 'clean']);
  });

  it('counts jump rope bounces from hip oscillation', () => {
    const c = makeCounter('jumpRope');
    let n = 0;
    const jumps = 40, fps = 30, hz = 2.2;
    for (let i = 0; i < Math.round((jumps / hz) * fps); i++) {
      const t = (i * 1000) / fps;
      const h = Math.max(0, Math.sin(2 * Math.PI * hz * (t / 1000))) * 0.025 + (Math.random() - 0.5) * 0.002;
      const pose = jackPose(0);
      for (const k of Object.keys(pose)) pose[+k] = [pose[+k][0], pose[+k][1] - h];
      n += c.update(frameFrom(pose, t)).events.length;
    }
    expect(Math.abs(n - jumps)).toBeLessThanOrEqual(2);
  });

  it('plank timer only runs with a straight body line', () => {
    const c = new PlankTimer();
    let t = 0;
    for (let i = 0; i < 60; i++) { c.update(frameFrom(pushupPose(0.3), t)); t += 33; }
    const good = c.heldMs;
    for (let i = 0; i < 60; i++) { const u = c.update(frameFrom(pushupPose(0.3, 0.12), t)); t += 33; if (i === 59) expect(u.cue).toBe('Hips up'); }
    expect(good).toBeGreaterThan(1800);
    expect(c.heldMs - good).toBeLessThan(100);
  });
});

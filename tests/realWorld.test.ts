// Real-world conditions that used to make punches get missed on the phone: MediaPipe
// underestimating depth for punches thrown at the camera, the punching wrist's visibility
// dropping mid-punch (motion blur), lower frame rates, short punches, and legs / feet out of
// shot because of where the phone is propped. All must still count, exactly once.
import { describe, expect, it } from 'vitest';
import { Tracker } from '../src/engine/tracker';
import { LM } from '../src/engine/landmarks';
import { blend, guardPose, punchSequence, punchTarget, toFrame, type PunchKind } from '../src/engine/synthPose';
import type { PoseFrame, PunchEvent } from '../src/engine/types';

const KINDS: PunchKind[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
const ARM = (k: PunchKind) => (k === 'jab' || k === 'leadHook' || k === 'leadUppercut'
  ? [LM.leftWrist, LM.leftElbow] : [LM.rightWrist, LM.rightElbow]);
const LEGS = [LM.leftKnee, LM.rightKnee, LM.leftAnkle, LM.rightAnkle, 29, 30, 31, 32];

const HAND = (k: PunchKind) => (k === 'jab' || k === 'leadHook' || k === 'leadUppercut' ? 'lead' : 'rear');
/** Counted exactly once, on the right hand. (Hook-vs-uppercut can blur in bad conditions; pads
 * only reject a punch the tracker is confident was a different one.) */
const once = (ev: PunchEvent[], k: PunchKind) => {
  expect(ev.length).toBe(1);
  expect(ev[0].hand).toBe(HAND(k));
  if (k === 'jab' || k === 'cross') expect(ev[0].base).toBe(k);
};

function run(frames: PoseFrame[]) {
  const tr = new Tracker({ stance: 'orthodox', calib: null });
  const out: PunchEvent[] = [];
  for (const f of frames) out.push(...tr.process(f, f.t).punches);
  return out;
}
const map = (frames: PoseFrame[], fn: (f: PoseFrame, i: number) => void) =>
  frames.map((f, i) => { const c = structuredClone(f); fn(c, i); return c; });

/** MediaPipe flattens depth: keep only `k` of the arm's travel toward the camera. */
function flattenDepth(frames: PoseFrame[], kind: PunchKind, k: number) {
  const g = toFrame(guardPose(), 0);
  return map(frames, (f) => { for (const i of ARM(kind)) f.world[i].z = g.world[i].z + (f.world[i].z - g.world[i].z) * k; });
}
/** Legs out of shot (phone propped low / close): knees and feet below the image, unseen. */
function noLegs(frames: PoseFrame[]) {
  return map(frames, (f) => { for (const i of LEGS) { f.image[i].y = 1.15; f.image[i].visibility = 0.05; f.world[i].visibility = 0.05; } });
}

describe('real-world conditions', () => {
  for (const k of KINDS) {
    it(`${k}: counted with the legs and feet out of shot`, () => {
      once(run(noLegs(punchSequence(k, { seed: 3 }))), k);
    });
    it(`${k}: counted when the wrist's visibility drops mid-punch`, () => {
      const frames = punchSequence(k, { seed: 4 });
      const blurred = map(frames, (f, i) => { if (i >= 17 && i <= 23) for (const j of ARM(k)) { f.image[j].visibility = 0.4; f.world[j].visibility = 0.4; } });
      once(run(blurred), k);
    });
    it(`${k}: counted at 15 fps`, () => {
      once(run(punchSequence(k, { seed: 5, fps: 15 })), k);
    });
  }
  for (const k of ['jab', 'cross'] as PunchKind[]) {
    it(`${k}: counted when the camera reads only 40% of the forward travel`, () => {
      const ev = run(flattenDepth(punchSequence(k, { seed: 6 }), k, 0.4));
      once(ev, k);
      expect(ev[0].verdict.status).not.toBe('unclear');
    });
    it(`${k}: a short, snappy ${k} (not fully extended) still counts`, () => {
      const g = guardPose(), t = blend(g, punchTarget(k), 0.8);
      const frames: PoseFrame[] = [];
      let time = 0;
      for (let i = 0; i < 15; i++, time += 33) frames.push(toFrame(g, time));
      for (let i = 1; i <= 4; i++, time += 33) frames.push(toFrame(blend(g, t, i / 4), time));
      for (let i = 1; i <= 5; i++, time += 33) frames.push(toFrame(blend(t, g, i / 5), time));
      for (let i = 0; i < 20; i++, time += 33) frames.push(toFrame(g, time));
      expect(run(frames).length).toBe(1);
    });
  }
});

describe('framing without feet', () => {
  it('calibration and boxing accept head-to-hips framing', async () => {
    const { assessFrame } = await import('../src/engine/frameQuality');
    const f = noLegs([toFrame(guardPose(), 0)])[0];
    const q = assessFrame(f.image, false);
    expect(q.issue).toBe('ok');
    expect(q.torsoOk).toBe(true);
    expect(q.fullBodyOk).toBe(false);
  });
});

describe('side-on to the camera', () => {
  it('still counts you as in frame while the far arm is hidden and the punching arm blurs', async () => {
    const { assessFrame } = await import('../src/engine/frameQuality');
    const f = toFrame(guardPose(), 0);
    for (const i of [LM.rightWrist, LM.rightElbow, LM.leftWrist, LM.leftElbow]) f.image[i] = { ...f.image[i], visibility: 0.3 };
    expect(assessFrame(f.image, false).upperBodyOk).toBe(true);
  });
});

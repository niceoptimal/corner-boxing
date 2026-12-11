// Conditioning rep counters with per-rep verdicts (clean / flawed + reason / unclear).
import { LM, angle, dist2d, mid, vis } from './landmarks';
import type { Landmark, PoseFrame, RepVerdict } from './types';

export type ExerciseId = 'pushup' | 'squat' | 'burpee' | 'jumpingJack' | 'plank' | 'jumpRope';

export interface ExerciseInfo {
  id: ExerciseId;
  name: string;
  kind: 'reps' | 'hold';
  placement: string;
  view: 'side' | 'front';
  needFullBody: boolean;
  honesty: string;
}

export const EXERCISES: Record<ExerciseId, ExerciseInfo> = {
  pushup: { id: 'pushup', name: 'Push-ups', kind: 'reps', view: 'side', needFullBody: true,
    placement: 'Put the phone on the floor 2 m to your side, landscape, so it sees you side-on from head to feet.',
    honesty: 'Depth and body line are judged from the side. Hand width isn’t checked.' },
  squat: { id: 'squat', name: 'Squats', kind: 'reps', view: 'front', needFullBody: true,
    placement: 'Phone at knee-to-waist height, 2.5 m in front, portrait, full body in frame.',
    honesty: 'Depth from knee angle; knee tracking only from the front. Heels aren’t checked.' },
  burpee: { id: 'burpee', name: 'Burpees', kind: 'reps', view: 'side', needFullBody: true,
    placement: 'Phone on the floor 2.5–3 m to your side, landscape, so it sees you standing and lying.',
    honesty: 'Counts floor → stand → jump. Chest-to-floor depth isn’t judged.' },
  jumpingJack: { id: 'jumpingJack', name: 'Jumping jacks', kind: 'reps', view: 'front', needFullBody: true,
    placement: 'Phone 2.5 m in front at waist height, portrait, arms and feet in frame.',
    honesty: 'Arms must pass overhead and feet must spread wider than your shoulders.' },
  plank: { id: 'plank', name: 'Plank', kind: 'hold', view: 'side', needFullBody: true,
    placement: 'Phone on the floor 2 m to your side, landscape.',
    honesty: 'The timer only runs while your body line is straight.' },
  jumpRope: { id: 'jumpRope', name: 'Jump rope', kind: 'reps', view: 'front', needFullBody: true,
    placement: 'Phone 3 m in front at waist height, portrait, feet in frame. Clear the ceiling!',
    honesty: 'Jumps are counted from your hip bounce. The rope itself isn’t tracked, so misses aren’t detected.' },
};

export interface RepEvent { t: number; verdict: RepVerdict }
export interface RepUpdate { events: RepEvent[]; cue: string | null; phase: string; /** for holds: seconds held */ held?: number }

const ok = (l?: Landmark) => !!l && vis(l) > 0.5;

/** Choose the better-visible side for side-view exercises. */
function sideLms(im: Landmark[]) {
  const l = vis(im[LM.leftShoulder]) + vis(im[LM.leftHip]) + vis(im[LM.leftAnkle]) + vis(im[LM.leftElbow]);
  const r = vis(im[LM.rightShoulder]) + vis(im[LM.rightHip]) + vis(im[LM.rightAnkle]) + vis(im[LM.rightElbow]);
  return l >= r
    ? { s: LM.leftShoulder, e: LM.leftElbow, w: LM.leftWrist, h: LM.leftHip, k: LM.leftKnee, a: LM.leftAnkle }
    : { s: LM.rightShoulder, e: LM.rightElbow, w: LM.rightWrist, h: LM.rightHip, k: LM.rightKnee, a: LM.rightAnkle };
}

/** Signed hip offset from the shoulder–ankle line in image space: + = hips below line (sag). */
function hipOffset(im: Landmark[], s: number, h: number, a: number) {
  const S = im[s], H = im[h], A = im[a];
  const dx = A.x - S.x, dy = A.y - S.y;
  const L = Math.hypot(dx, dy) || 1;
  // cross product sign relative to direction, normalised by body length; image y is down
  const cross = (dx * (H.y - S.y) - dy * (H.x - S.x)) / L;
  return (dx >= 0 ? cross : -cross) / L;
}

export abstract class RepCounter {
  clean = 0; flawed = 0; unclear = 0;
  abstract update(f: PoseFrame): RepUpdate;
  protected emit(t: number, verdict: RepVerdict): RepEvent {
    if (verdict.status === 'clean') this.clean++;
    else if (verdict.status === 'flawed') this.flawed++;
    else this.unclear++;
    return { t, verdict };
  }
}

export class PushUpCounter extends RepCounter {
  private phase: 'up' | 'down' = 'up';
  private minElbow = 180; private maxSag = 0; private minSag = 0; private lowVis = 0; private frames = 0;
  update(f: PoseFrame): RepUpdate {
    const im = f.image, w = f.world;
    const sd = sideLms(im);
    if (!ok(im[sd.s]) || !ok(im[sd.e]) || !ok(im[sd.w])) { this.lowVis++; return { events: [], cue: 'I can’t see your arm', phase: this.phase }; }
    const el = angle(w[sd.s], w[sd.e], w[sd.w]);
    const sag = ok(im[sd.a]) && ok(im[sd.h]) ? hipOffset(im, sd.s, sd.h, sd.a) : 0;
    const events: RepEvent[] = [];
    this.frames++;
    if (this.phase === 'up') {
      if (el < 125) { this.phase = 'down'; this.minElbow = el; this.maxSag = sag; this.minSag = sag; this.lowVis = 0; this.frames = 0; }
    } else {
      this.minElbow = Math.min(this.minElbow, el);
      this.maxSag = Math.max(this.maxSag, sag); this.minSag = Math.min(this.minSag, sag);
      if (el > 150) {
        this.phase = 'up';
        let v: RepVerdict = { status: 'clean' };
        if (this.lowVis > this.frames * 0.4) v = { status: 'unclear', code: 'lowConfidence' };
        else if (this.minElbow > 100) v = { status: 'flawed', reason: 'go lower', code: 'shallow' };
        else if (this.maxSag > 0.09) v = { status: 'flawed', reason: 'hips sagging', code: 'hipsSag' };
        else if (this.minSag < -0.12) v = { status: 'flawed', reason: 'hips too high', code: 'hipsHigh' };
        events.push(this.emit(f.t, v));
      }
    }
    const cue = sag > 0.09 ? 'Hips up' : sag < -0.12 ? 'Hips down' : null;
    return { events, cue, phase: this.phase };
  }
}

export class SquatCounter extends RepCounter {
  private phase: 'up' | 'down' = 'up';
  private minKnee = 180; private maxLean = 0; private minKneeRatio = 9;
  update(f: PoseFrame): RepUpdate {
    const im = f.image, w = f.world;
    if (![LM.leftHip, LM.rightHip, LM.leftKnee, LM.rightKnee, LM.leftAnkle, LM.rightAnkle].every((i) => ok(im[i])))
      return { events: [], cue: 'Show me your legs', phase: this.phase };
    const knee = (angle(w[LM.leftHip], w[LM.leftKnee], w[LM.leftAnkle]) + angle(w[LM.rightHip], w[LM.rightKnee], w[LM.rightAnkle])) / 2;
    const sm = mid(w[LM.leftShoulder], w[LM.rightShoulder]), hm = mid(w[LM.leftHip], w[LM.rightHip]);
    const lean = (Math.atan2(Math.hypot(sm.x - hm.x, sm.z - hm.z), hm.y - sm.y) * 180) / Math.PI;
    const kneeW = Math.abs(im[LM.leftKnee].x - im[LM.rightKnee].x);
    const ankleW = Math.abs(im[LM.leftAnkle].x - im[LM.rightAnkle].x) || 1e-3;
    const events: RepEvent[] = [];
    if (this.phase === 'up') {
      if (knee < 125) { this.phase = 'down'; this.minKnee = knee; this.maxLean = lean; this.minKneeRatio = kneeW / ankleW; }
    } else {
      this.minKnee = Math.min(this.minKnee, knee);
      this.maxLean = Math.max(this.maxLean, lean);
      if (knee < 115) this.minKneeRatio = Math.min(this.minKneeRatio, kneeW / ankleW);
      if (knee > 160) {
        this.phase = 'up';
        let v: RepVerdict = { status: 'clean' };
        if (this.minKnee > 100) v = { status: 'flawed', reason: 'go deeper', code: 'shallow' };
        else if (this.maxLean > 55) v = { status: 'flawed', reason: 'chest up', code: 'leanForward' };
        else if (this.minKneeRatio < 0.7) v = { status: 'flawed', reason: 'knees caving in', code: 'kneesIn' };
        events.push(this.emit(f.t, v));
      }
    }
    return { events, cue: this.phase === 'down' && lean > 55 ? 'Chest up' : null, phase: this.phase };
  }
}

export class JumpingJackCounter extends RepCounter {
  private inCycle = false;
  private bestArms = 9; private bestFeet = 0;
  update(f: PoseFrame): RepUpdate {
    const im = f.image;
    if (![LM.leftWrist, LM.rightWrist, LM.leftAnkle, LM.rightAnkle, LM.leftShoulder, LM.rightShoulder].every((i) => ok(im[i])))
      return { events: [], cue: 'Arms and feet in frame', phase: 'closed' };
    const sw = Math.abs(im[LM.leftShoulder].x - im[LM.rightShoulder].x) || 0.05;
    const shY = (im[LM.leftShoulder].y + im[LM.rightShoulder].y) / 2;
    const headH = Math.max(0.03, shY - im[LM.nose].y);
    // arms: wrist height above shoulders in head-heights (bigger = higher)
    const arms = (shY - Math.max(im[LM.leftWrist].y, im[LM.rightWrist].y)) / headH;
    const feet = Math.abs(im[LM.leftAnkle].x - im[LM.rightAnkle].x) / sw;
    const events: RepEvent[] = [];
    if (!this.inCycle) {
      if (arms > 0.3 || feet > 1.35) { this.inCycle = true; this.bestArms = arms; this.bestFeet = feet; }
    } else {
      this.bestArms = Math.max(this.bestArms, arms);
      this.bestFeet = Math.max(this.bestFeet, feet);
      if (arms < -0.8 && feet < 1.2) {
        this.inCycle = false;
        let v: RepVerdict = { status: 'clean' };
        if (this.bestArms < 1.3) v = { status: 'flawed', reason: 'arms all the way overhead', code: 'armsNotOverhead' };
        else if (this.bestFeet < 1.5) v = { status: 'flawed', reason: 'feet wider', code: 'feetNotWide' };
        events.push(this.emit(f.t, v));
      }
    }
    return { events, cue: null, phase: this.inCycle ? 'open' : 'closed' };
  }
}

export class BurpeeCounter extends RepCounter {
  private state: 'stand' | 'floor' | 'rising' = 'stand';
  private standHipY = 0; private riseAt = 0; private jumped = false;
  update(f: PoseFrame): RepUpdate {
    const im = f.image;
    if (![LM.leftHip, LM.rightHip, LM.leftShoulder, LM.rightShoulder].every((i) => ok(im[i]) || vis(im[i]) > 0.3))
      return { events: [], cue: 'Stay in frame', phase: this.state };
    const sm = mid(im[LM.leftShoulder], im[LM.rightShoulder]), hm = mid(im[LM.leftHip], im[LM.rightHip]);
    const torsoAngle = (Math.atan2(Math.abs(hm.y - sm.y), Math.abs(hm.x - sm.x)) * 180) / Math.PI; // 90 = upright
    const upright = torsoAngle > 60, horizontal = torsoAngle < 35;
    const bodyH = Math.max(0.1, dist2d(sm, hm) * 2.6);
    const events: RepEvent[] = [];
    const handsUp = im[LM.leftWrist].y < im[LM.nose].y && im[LM.rightWrist].y < im[LM.nose].y;
    if (this.state === 'stand') {
      if (upright) this.standHipY = this.standHipY ? this.standHipY * 0.9 + hm.y * 0.1 : hm.y;
      if (horizontal) this.state = 'floor';
    } else if (this.state === 'floor') {
      if (upright) { this.state = 'rising'; this.riseAt = f.t; this.jumped = false; }
    } else {
      if (handsUp || (this.standHipY && this.standHipY - hm.y > bodyH * 0.05)) this.jumped = true;
      if (horizontal) this.state = 'floor';
      else if (f.t - this.riseAt > 1200) {
        this.state = 'stand';
        events.push(this.emit(f.t, this.jumped ? { status: 'clean' } : { status: 'flawed', reason: 'jump at the top', code: 'noJump' }));
      }
    }
    return { events, cue: null, phase: this.state };
  }
}

export class PlankTimer extends RepCounter {
  heldMs = 0; private lastT = 0; private good = false;
  update(f: PoseFrame): RepUpdate {
    const im = f.image;
    const sd = sideLms(im);
    const dt = this.lastT ? Math.min(200, f.t - this.lastT) : 0;
    this.lastT = f.t;
    if (!ok(im[sd.s]) || !ok(im[sd.h]) || !(ok(im[sd.a]) || ok(im[sd.k]))) { this.good = false; return { events: [], cue: 'I can’t see you side-on', phase: 'off', held: this.heldMs / 1000 }; }
    const end = ok(im[sd.a]) ? sd.a : sd.k;
    const sm = im[sd.s], A = im[end];
    const horizontal = Math.abs(A.y - sm.y) < Math.abs(A.x - sm.x) * 0.6;
    const off = hipOffset(im, sd.s, sd.h, end);
    let cue: string | null = null;
    if (!horizontal) cue = 'Get into your plank';
    else if (off > 0.08) cue = 'Hips up';
    else if (off < -0.11) cue = 'Hips down';
    this.good = cue === null;
    if (this.good) this.heldMs += dt;
    return { events: [], cue, phase: this.good ? 'holding' : 'fix', held: this.heldMs / 1000 };
  }
}

export class JumpRopeCounter extends RepCounter {
  private ema: number | null = null;
  private armed = true;
  private amp = 0.02;
  private lastCount = 0;
  private lastSeen = 0;
  update(f: PoseFrame): RepUpdate {
    const im = f.image;
    if (!ok(im[LM.leftHip]) || !ok(im[LM.rightHip]) || !ok(im[LM.nose])) return { events: [], cue: 'Stay in frame', phase: 'lost' };
    const hipY = (im[LM.leftHip].y + im[LM.rightHip].y) / 2;
    const ankleY = ok(im[LM.leftAnkle]) && ok(im[LM.rightAnkle]) ? (im[LM.leftAnkle].y + im[LM.rightAnkle].y) / 2 : null;
    const bodyH = Math.max(0.15, (ankleY ?? hipY + 0.3) - im[LM.nose].y);
    const y = ankleY !== null ? hipY * 0.6 + ankleY * 0.4 : hipY;
    if (this.ema === null || f.t - this.lastSeen > 1000) this.ema = y;
    this.lastSeen = f.t;
    this.ema = this.ema * 0.85 + y * 0.15;
    const s = (this.ema - y) / bodyH; // + when above the running mean (in the air)
    const hi = Math.max(0.012, this.amp * 0.45), lo = hi * 0.2;
    const events: RepEvent[] = [];
    if (this.armed && s > hi && f.t - this.lastCount > 170) {
      this.armed = false; this.lastCount = f.t;
      this.amp = this.amp * 0.8 + s * 0.2;
      events.push(this.emit(f.t, { status: 'clean' }));
    } else if (!this.armed && s < lo) this.armed = true;
    if (!this.armed) this.amp = Math.max(this.amp, s * 0.9);
    return { events, cue: null, phase: this.armed ? 'ground' : 'air' };
  }
}

export function makeCounter(id: ExerciseId): RepCounter {
  switch (id) {
    case 'pushup': return new PushUpCounter();
    case 'squat': return new SquatCounter();
    case 'burpee': return new BurpeeCounter();
    case 'jumpingJack': return new JumpingJackCounter();
    case 'plank': return new PlankTimer();
    case 'jumpRope': return new JumpRopeCounter();
  }
}

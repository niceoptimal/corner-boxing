// Conditioning rep counters with per-rep verdicts (clean / flawed + reason / unclear).
import { LM, angle, dist2d, mid, vis } from './landmarks';
import type { Landmark, PoseFrame, RepVerdict, Vec3 } from './types';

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

type SideIdx = { s: number; e: number; w: number; h: number; k: number; a: number };
const L_SIDE: SideIdx = { s: LM.leftShoulder, e: LM.leftElbow, w: LM.leftWrist, h: LM.leftHip, k: LM.leftKnee, a: LM.leftAnkle };
const R_SIDE: SideIdx = { s: LM.rightShoulder, e: LM.rightElbow, w: LM.rightWrist, h: LM.rightHip, k: LM.rightKnee, a: LM.rightAnkle };

/** The better-visible side for side-view exercises. Sticks to its choice: hopping between the
 * near and the far arm every few frames would look like movement. */
class SidePicker {
  private cur: SideIdx | null = null;
  pick(im: Landmark[]): SideIdx {
    const score = (d: SideIdx) => vis(im[d.s]) + vis(im[d.h]) + vis(im[d.a]) + vis(im[d.e]);
    const l = score(L_SIDE), r = score(R_SIDE);
    if (!this.cur || (this.cur === L_SIDE ? r > l + 0.5 : l > r + 0.5)) this.cur = l >= r ? L_SIDE : R_SIDE;
    return this.cur;
  }
}

/** Image points in the same unit both ways: x is 0..1 of the WIDTH, so on a landscape phone raw
 * x distances come out 1.8 times too short and every body angle too steep. */
const iso = (f: PoseFrame, i: number) => ({ x: f.image[i].x * (f.aspect ?? 1), y: f.image[i].y });

/** Signed hip offset from the shoulder–ankle line in image space: + = hips below line (sag). */
function hipOffset(f: PoseFrame, s: number, h: number, a: number) {
  const S = iso(f, s), H = iso(f, h), A = iso(f, a);
  const dx = A.x - S.x, dy = A.y - S.y;
  const L = Math.hypot(dx, dy) || 1;
  // cross product sign relative to direction, normalised by body length; image y is down
  const cross = (dx * (H.y - S.y) - dy * (H.x - S.x)) / L;
  return (dx >= 0 ? cross : -cross) / L;
}
/** Body line lying down rather than standing (shoulder to ankle, or to the knee if that's all there is). */
function isProne(f: PoseFrame, d: SideIdx, slope = 0.75) {
  const end = ok(f.image[d.a]) ? d.a : ok(f.image[d.k]) ? d.k : d.h;
  const S = iso(f, d.s), A = iso(f, end);
  return Math.abs(A.y - S.y) < Math.abs(A.x - S.x) * slope;
}

/** Follows a joint that bends and straightens, and finds the reps in it. The straight end is
 * learned (trackers rarely read a locked elbow as 180°), and a rep ends when most of the bend has
 * been undone, not at a fixed angle some people never reach. */
class BendCycle {
  bent = false;
  min = 180;
  private top = 0;
  /** straightest since the last rep. In a very slow one the joint hovers around the limit, and noise alone would start another */
  private since = 180;
  private cur = 0;
  private lastT = 0;
  constructor(private readonly startDrop: number, private readonly startBelow: number, private readonly fallbackTop: number) {}
  update(raw: number, t: number): 'start' | 'end' | null {
    // a touch of smoothing (50 ms): at 60 fps, noise alone can reach a turning point early
    this.cur = this.cur ? this.cur + (raw - this.cur) * (1 - Math.exp(-Math.max(0, t - this.lastT) / 50)) : raw;
    const decay = (Math.min(200, Math.max(0, t - this.lastT)) / 1000) * 4.5; // deg
    this.lastT = t;
    const angleDeg = this.cur;
    if (!this.bent) {
      this.top = Math.max(angleDeg, this.top - decay);
      this.since = Math.max(this.since, angleDeg);
      if (angleDeg < Math.min(this.startBelow, Math.max(this.top, this.fallbackTop) - this.startDrop, this.since - 20)) { this.bent = true; this.min = angleDeg; return 'start'; }
      return null;
    }
    this.min = Math.min(this.min, angleDeg);
    const top = Math.max(this.top, this.fallbackTop);
    if (angleDeg > this.min + 0.72 * (top - this.min) && angleDeg > this.min + 18) { this.bent = false; this.since = angleDeg; this.top = Math.max(angleDeg, this.top - 5); return 'end'; }
    return null;
  }
  cancel() { this.bent = false; }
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
  private cycle = new BendCycle(28, 128, 152);
  private side = new SidePicker();
  private maxSag = 0; private minSag = 0; private lowVis = 0; private frames = 0; private upSince = 0;
  update(f: PoseFrame): RepUpdate {
    const im = f.image, w = f.world;
    const sd = this.side.pick(im);
    const phase = () => (this.cycle.bent ? 'down' : 'up');
    if (!ok(im[sd.s]) || !ok(im[sd.e]) || !ok(im[sd.w])) { this.lowVis++; return { events: [], cue: 'I can’t see your arm', phase: phase() }; }
    // Standing up, kneeling or stretching the arms isn't a push-up.
    if (!isProne(f, sd)) {
      if (!this.upSince) this.upSince = f.t;
      if (f.t - this.upSince > 150) this.cycle.cancel();
      return { events: [], cue: 'Get into position', phase: phase() };
    }
    this.upSince = 0;
    const el = angle(w[sd.s], w[sd.e], w[sd.w]);
    const sag = ok(im[sd.a]) && ok(im[sd.h]) ? hipOffset(f, sd.s, sd.h, sd.a) : 0;
    const events: RepEvent[] = [];
    this.frames++;
    const step = this.cycle.update(el, f.t);
    if (step === 'start') { this.maxSag = sag; this.minSag = sag; this.lowVis = 0; this.frames = 0; }
    if (this.cycle.bent || step === 'end') { this.maxSag = Math.max(this.maxSag, sag); this.minSag = Math.min(this.minSag, sag); }
    if (step === 'end') {
      let v: RepVerdict = { status: 'clean' };
      if (this.lowVis > this.frames * 0.4) v = { status: 'unclear', code: 'lowConfidence' };
      else if (this.cycle.min > 100) v = { status: 'flawed', reason: 'go lower', code: 'shallow' };
      else if (this.maxSag > 0.09) v = { status: 'flawed', reason: 'hips sagging', code: 'hipsSag' };
      else if (this.minSag < -0.12) v = { status: 'flawed', reason: 'hips too high', code: 'hipsHigh' };
      events.push(this.emit(f.t, v));
    }
    const cue = sag > 0.09 ? 'Hips up' : sag < -0.12 ? 'Hips down' : null;
    return { events, cue, phase: phase() };
  }
}

export class SquatCounter extends RepCounter {
  private cycle = new BendCycle(38, 128, 162);
  private maxLean = 0; private minKneeRatio = 9; private standing = 0; private lastT = 0;
  update(f: PoseFrame): RepUpdate {
    const im = f.image, w = f.world;
    const phase = () => (this.cycle.bent ? 'down' : 'up');
    if (![LM.leftHip, LM.rightHip, LM.leftKnee, LM.rightKnee, LM.leftAnkle, LM.rightAnkle].every((i) => ok(im[i])))
      return { events: [], cue: 'Show me your legs', phase: phase() };
    const seen = (angle(w[LM.leftHip], w[LM.leftKnee], w[LM.leftAnkle]) + angle(w[LM.rightHip], w[LM.rightKnee], w[LM.rightAnkle])) / 2;
    // From the front the knees bend straight at the camera, which is exactly the direction it
    // reads worst. How far the hips came down doesn't have that problem: with thigh and shin about
    // equal, hip height fixes the knee angle. Believe the average of the two.
    const height = (im[LM.leftAnkle].y + im[LM.rightAnkle].y) / 2 - (im[LM.leftHip].y + im[LM.rightHip].y) / 2;
    if (!this.cycle.bent) this.standing = Math.max(height, this.standing - (0.015 * Math.min(200, Math.max(0, f.t - this.lastT))) / 1000);
    this.lastT = f.t;
    const fromHeight = this.standing > 0.05 ? (2 * Math.asin(Math.max(0, Math.min(1, height / this.standing))) * 180) / Math.PI : seen;
    const knee = (seen + Math.max(fromHeight, 50)) / 2;
    const sm = mid(w[LM.leftShoulder], w[LM.rightShoulder]), hm = mid(w[LM.leftHip], w[LM.rightHip]);
    const lean = (Math.atan2(Math.hypot(sm.x - hm.x, sm.z - hm.z), hm.y - sm.y) * 180) / Math.PI;
    const kneeW = Math.abs(im[LM.leftKnee].x - im[LM.rightKnee].x);
    const ankleW = Math.abs(im[LM.leftAnkle].x - im[LM.rightAnkle].x) || 1e-3;
    const events: RepEvent[] = [];
    const step = this.cycle.update(knee, f.t);
    if (step === 'start') { this.maxLean = lean; this.minKneeRatio = kneeW / ankleW; }
    if (this.cycle.bent) {
      this.maxLean = Math.max(this.maxLean, lean);
      if (knee < 115) this.minKneeRatio = Math.min(this.minKneeRatio, kneeW / ankleW);
    }
    if (step === 'end') {
      let v: RepVerdict = { status: 'clean' };
      if (this.cycle.min > 100) v = { status: 'flawed', reason: 'go deeper', code: 'shallow' };
      else if (this.maxLean > 55) v = { status: 'flawed', reason: 'chest up', code: 'leanForward' };
      else if (this.minKneeRatio < 0.7) v = { status: 'flawed', reason: 'knees caving in', code: 'kneesIn' };
      events.push(this.emit(f.t, v));
    }
    return { events, cue: this.cycle.bent && lean > 55 ? 'Chest up' : null, phase: phase() };
  }
}

export class JumpingJackCounter extends RepCounter {
  private inCycle = false;
  private bestArms = 9; private bestFeet = 0; private since = 0;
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
      if (arms > 0.3 || feet > 1.35) { this.inCycle = true; this.since = f.t; this.bestArms = arms; this.bestFeet = feet; }
    } else {
      this.bestArms = Math.max(this.bestArms, arms);
      this.bestFeet = Math.max(this.bestFeet, feet);
      // Standing around with the feet apart or scratching your head isn't a jack in progress.
      if (f.t - this.since > 4000) this.inCycle = false;
      else if (arms < -0.8 && feet < 1.2) {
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
  private standHipY = 0; private riseAt = 0; private jumped = false; private lastT = 0;
  update(f: PoseFrame): RepUpdate {
    const im = f.image;
    if (![LM.leftHip, LM.rightHip, LM.leftShoulder, LM.rightShoulder].every((i) => ok(im[i]) || vis(im[i]) > 0.3))
      return { events: [], cue: 'Stay in frame', phase: this.state };
    const pt = (i: number): Vec3 => ({ ...iso(f, i), z: 0 });
    const sm = mid(pt(LM.leftShoulder), pt(LM.rightShoulder)), hm = mid(pt(LM.leftHip), pt(LM.rightHip));
    const k = 1 - Math.exp(-Math.min(200, f.t - this.lastT) / 300);
    this.lastT = f.t;
    const torsoAngle = (Math.atan2(Math.abs(hm.y - sm.y), Math.abs(hm.x - sm.x)) * 180) / Math.PI; // 90 = upright
    const upright = torsoAngle > 60, horizontal = torsoAngle < 35;
    const bodyH = Math.max(0.1, dist2d(sm, hm) * 2.6);
    const events: RepEvent[] = [];
    const handsUp = im[LM.leftWrist].y < im[LM.nose].y && im[LM.rightWrist].y < im[LM.nose].y;
    if (this.state === 'stand') {
      if (upright) this.standHipY = this.standHipY ? this.standHipY + (hm.y - this.standHipY) * k : hm.y;
      if (horizontal) this.state = 'floor';
    } else if (this.state === 'floor') {
      if (upright) { this.state = 'rising'; this.riseAt = f.t; this.jumped = false; }
    } else {
      if (handsUp || (this.standHipY && this.standHipY - hm.y > bodyH * 0.05)) this.jumped = true;
      // Straight into the next one is still a finished rep (it used to vanish). Getting up needs
      // at least this long; anything shorter is a wobble on the way down.
      const again = horizontal && (this.jumped || f.t - this.riseAt > 500);
      if (horizontal && !again) this.state = 'floor';
      else if (again || f.t - this.riseAt > 1200) {
        this.state = again ? 'floor' : 'stand';
        events.push(this.emit(f.t, this.jumped ? { status: 'clean' } : { status: 'flawed', reason: 'jump at the top', code: 'noJump' }));
      }
    }
    return { events, cue: null, phase: this.state };
  }
}

export class PlankTimer extends RepCounter {
  heldMs = 0; private lastT = 0; private good = false;
  private side = new SidePicker();
  update(f: PoseFrame): RepUpdate {
    const im = f.image;
    const sd = this.side.pick(im);
    const dt = this.lastT ? Math.min(200, f.t - this.lastT) : 0;
    this.lastT = f.t;
    if (!ok(im[sd.s]) || !ok(im[sd.h]) || !(ok(im[sd.a]) || ok(im[sd.k]))) { this.good = false; return { events: [], cue: 'I can’t see you side-on', phase: 'off', held: this.heldMs / 1000 }; }
    const end = ok(im[sd.a]) ? sd.a : sd.k;
    const S = iso(f, sd.s), A = iso(f, end), len = Math.hypot(A.x - S.x, A.y - S.y);
    const horizontal = Math.abs(A.y - S.y) < Math.abs(A.x - S.x) * 0.6;
    // Lying flat is a perfectly straight line too: the shoulders must be held up over the elbows.
    const propped = !ok(im[sd.e]) || im[sd.e].y - S.y > 0.09 * len;
    const off = hipOffset(f, sd.s, sd.h, end);
    const slack = this.good ? 0.012 : 0; // don't flip between holding and not on the borderline
    let cue: string | null = null;
    if (!horizontal || !propped) cue = 'Get into your plank';
    else if (off > 0.08 + slack) cue = 'Hips up';
    else if (off < -0.11 - slack) cue = 'Hips down';
    this.good = cue === null;
    if (this.good) this.heldMs += dt;
    return { events: [], cue, phase: this.good ? 'holding' : 'fix', held: this.heldMs / 1000 };
  }
}

/** Skipping is a steady rhythm, which tells small hops from tracking noise and from squats or steps. */
const HOP_GAP = [200, 950] as const; // ms between two hops
const SMALL_HOP = 0.0032, CLEAR_HOP = 0.0085; // of body height, above the running mean

export class JumpRopeCounter extends RepCounter {
  private ema: number | null = null;
  private armed = true;
  private amp = SMALL_HOP;
  private top = 0;
  private lastSeen = 0;
  /** hops seen but not counted yet, because there's no rhythm so far: when, and how high */
  private waiting: { t: number; h: number }[] = [];
  private inRhythm = false;
  private last = -Infinity;
  update(f: PoseFrame): RepUpdate {
    const im = f.image;
    if (!ok(im[LM.leftHip]) || !ok(im[LM.rightHip]) || !ok(im[LM.nose])) return { events: [], cue: 'Stay in frame', phase: 'lost' };
    const hipY = (im[LM.leftHip].y + im[LM.rightHip].y) / 2;
    const ankleY = ok(im[LM.leftAnkle]) && ok(im[LM.rightAnkle]) ? (im[LM.leftAnkle].y + im[LM.rightAnkle].y) / 2 : null;
    const bodyH = Math.max(0.15, (ankleY ?? hipY + 0.3) - im[LM.nose].y);
    const y = ankleY !== null ? hipY * 0.6 + ankleY * 0.4 : hipY;
    if (this.ema === null || f.t - this.lastSeen > 1000) { this.ema = y; this.lastSeen = f.t; }
    this.ema += (y - this.ema) * (1 - Math.exp(-(f.t - this.lastSeen) / 200)); // same at 15 and 60 fps
    this.lastSeen = f.t;
    const s = (this.ema - y) / bodyH; // + when above the running mean (in the air)
    if (f.t - this.last > HOP_GAP[1]) { this.inRhythm = false; this.waiting = []; this.amp = SMALL_HOP; }
    const hi = Math.max(SMALL_HOP, this.amp * 0.45), lo = hi * 0.2;
    const events: RepEvent[] = [];
    if (this.armed && s > hi && f.t - this.last > HOP_GAP[0] - 30) { this.armed = false; this.top = s; this.hop(f.t, events); }
    else if (!this.armed) {
      this.top = Math.max(this.top, s);
      if (this.waiting.length) this.waiting[this.waiting.length - 1].h = this.top;
      if (s < lo) { this.armed = true; this.amp = this.amp * 0.7 + this.top * 0.3; }
    }
    return { events, cue: null, phase: this.armed ? 'ground' : 'air' };
  }

  private hop(t: number, events: RepEvent[]) {
    this.last = t;
    if (this.inRhythm) { events.push(this.emit(t, { status: 'clean' })); return; }
    const w = this.waiting;
    w.push({ t, h: this.top });
    // Clear hops need three in a row, tiny ones five very even ones. Then they all count.
    for (const [n, h, even] of [[3, CLEAR_HOP, 0.45], [5, 0, 0.22]] as const) {
      if (w.length < n) continue;
      const l = w.slice(-n), gaps = l.slice(1).map((x, i) => x.t - l[i].t), mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      if (gaps.some((g) => Math.abs(g - mean) > even * mean) || l.slice(0, -1).some((x) => x.h < h)) continue;
      this.inRhythm = true;
      for (const x of l) events.push(this.emit(x.t, { status: 'clean' }));
      this.waiting = [];
      return;
    }
    if (w.length > 5) w.shift();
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

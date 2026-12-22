// Punch detection + classification from wrist/elbow trajectories.
//
// How it works, per arm and per frame:
//  1. STROKE. Fists move in strokes: they speed up and slow down. Whenever a hand has been fast
//     and is now braking (or turning round), the stroke that just ended is looked up: from the
//     point the hand set off from to the furthest point it reached. No fixed "guard" is needed, so
//     a long guard, a low lead hand or the second jab of a double jab all start fine.
//  2. GATES. Physical minimums (speed, travel, not both hands at once...) throw out most of it.
//  3. MODEL. A very small network (punchModel.ts) says straight / hook / uppercut / not a punch
//     from the shape of the stroke. The person's own calibration punches then vote on the type.
//  4. IMPACT is reported immediately, at the moment the fist brakes. The same punch is reported
//     again as a finished event once the hand is home (or clearly isn't coming home).
// All timing is in ms and all distances in shoulder widths (sw).
import { clamp } from './landmarks';
import { yawDiff, type ArmFeatures, type FrameFeatures } from './features';
import { Knn } from './knn';
import { runPunchModel } from './punchModel';
import type { StrokeAdjuster } from './personalModel';
import type { CalibrationProfile, HandRole, PunchBase, PunchEvent, RepVerdict, Thresholds, Vec3 } from './types';
import { DEFAULT_THRESHOLDS } from './types';

export interface Sample {
  t: number;
  /** wrist and elbow in the torso frame; the lead side is always +x (southpaws are mirrored) */
  rel: Vec3;
  elbowRel: Vec3;
  /** shoulder→wrist in the world's own axes: unlike `rel` it doesn't shake when the torso estimate does */
  arm: Vec3;
  elbowAngle: number;
  forearmUp: number;
  ext: number;
  guardDist: number;
  /** wrist & shoulder-mid heights in the image, and the image torso length (level changes) */
  img: { x: number; y: number };
  imgY: number; shImgY: number; torsoImg: number;
  shoulderYaw: number;
  hipYaw: number;
  headPitch: number;
  /** fist speed at this moment, sw/s */
  speed: number;
  /** 1 = this arm just swung across the body hard enough to confuse the pose model, −1 = the other did */
  crossed: number;
  /** the other hand in the same frame */
  other: Sample | null;
}

interface Live {
  ev: PunchEvent;
  start: Sample;
  pre: Sample;
  path: Sample[];
  peak: Sample;
  peakReach: number;
  probs: Float64Array;
  /** the moments before it set off */
  before: Sample[];
  /** least reach since the landing: how far the hand has come back so far */
  low: number;
  /** still close enough to the landing to move the peak */
  open: boolean;
  quietSince: number;
  /** when the hand was first home again (0 = not yet) */
  homeAt: number;
  /** since when the fist has been back where this hand usually rests, without a break */
  nearSince?: number;
}
/** Where this person holds this hand when nothing is going on (side view: + = outside, y down). */
export interface Rest { x: number; y: number; ex: number; ey: number; guard: number; n: number;
  /** how far they stand turned away from the camera, degrees (0 = chest to the camera, 90 = side-on) */
  yaw: number }
interface ArmState {
  history: Sample[];
  rest: Rest;
  /** strokes may only start after this (the last punch's landing) */
  notBefore: number;
  live: Live | null;
  /** a stroke that was still speeding up in the last frame. At 15 fps that frame can be the landing. */
  hot: { start: Sample; peak: Sample; reach: number } | null;
  /** this arm just swung across so fast that the pose model saw a back for a moment (`crossed`), and
   * the likeliest punch in it that wasn't sure enough to count */
  flip: { from: number; last: number; best: Live | null } | null;
}

export const PUNCH_LABELS: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];

const HISTORY_MS = 700;
const GAP_MS = 400; // tracking lost this long: start afresh
export const GATES = {
  peakSpeed: 2.2, // sw/s: the fist must get this fast
  reach: 0.28, // sw (incl. change of arm shape): and get this far from where it set off
  late: 2, // sw/s: a punch is still this fast in its last moments; a hand settling somewhere isn't
  lateMax: 5, // ...rising to at most this for people who punch fast:
  lateShare: 0.35, // this share of their own usual landing speed
  brake: 0.62, // evaluated once the speed is below this share of the stroke's top speed
  accept: 0.62, // model probability that this is a punch
  acceptUpper: 0.5, // ...for uppercuts, the rarest and shortest: same evidence, lower prior
  acceptOther: 0.9, // ...for the other hand at that same moment
  acceptCrossed: 0.45, // ...when the arm swung across so hard that the pose model got confused (`crossed`)
  flip: 0.2, // ...once that confusion is over and nothing was counted: it hardly ever happens without a punch
  flipSpeed: 11, // sw/s: the fist must really have whipped across
  flipMs: 200, // unless it lasts: then they really turned
  flipWait: 60, // ms after it to wait for the ordinary way
  acceptRoll: 0.9, // ...while the whole body goes down or comes up: rolling under with the hands at home looks like a cross
  roll: 0.17, // how far the shoulders move up or down for that (torso lengths)
  rollHome: 0.3, // ...and how little the fist's distance from the chin changes (shoulder widths): a dip into a body shot sends it out
  acceptSlow: 0.8, // ...and for strokes slower than this person's punches usually are (`late` below)
  acceptFinal: 0.35, // ...and when looked at again with the whole stroke known
};
const CROSS_MS = 70; // "the same moment" as a swing across the body
const LATE_MS = 100; // what "its last moments" are
const RELOAD = 0.25; // share of its reach a hand must give back before it can throw again
const MIN_REPEAT_MS = 230; // one hand can't land twice faster than this: it's a wind-up and its punch
const PEAK_WINDOW = 130; // ms after the first impact report in which the furthest point may still move
const MAX_RETURN_WAIT = 1200; // landing → give up waiting for the hand to come home
const HOME_DIST = 0.2; // sw: this close to where the hand usually rests, it's home
const QUIET_MS = 280; // hand parked away from the chin this long: it isn't coming home
/** A body shot lands this far below the STANDING shoulder line (torso lengths): aimed down, or level after bending the knees. */
const BODY_DEPTH = 0.2;
const SW_PER_TORSO = 0.75; // shoulder width in torso lengths
const ROLES: HandRole[] = ['lead', 'rear'];

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const gauss = (x: number, mu: number, s: number) => Math.exp(-0.5 * ((x - mu) / s) ** 2);

/** Stored with every punch (and in saved calibrations: never reorder or redefine these 11). */
export function trajectoryFeatures(start: Sample, samples: Sample[], peak: Sample, role: HandRole): number[] {
  // lateral sign: + = toward the body midline from the punching side.
  const inward = (x: number) => (role === 'lead' ? -x : x);
  const d = { x: peak.rel.x - start.rel.x, y: peak.rel.y - start.rel.y, z: peak.rel.z - start.rel.z };
  let maxOut = 0, lowest = start.rel.y;
  for (const s of samples) {
    if (s.t > peak.t) break;
    maxOut = Math.max(maxOut, -inward(s.rel.x - start.rel.x));
    lowest = Math.max(lowest, s.rel.y);
  }
  const rise = lowest - peak.rel.y; // dip-and-drive: rise from the lowest point to the peak
  return [
    peak.elbowAngle / 180, // 0 elbow angle at peak
    -d.z, // 1 forward travel (out of the chest)
    -d.y, // 2 upward travel
    inward(d.x), // 3 travel toward midline
    peak.elbowRel.y, // 4 elbow height vs shoulder line (+ = below)
    peak.ext, // 5 arm extension ratio
    peak.rel.y, // 6 wrist height vs shoulder line at peak (+ = below)
    maxOut, // 7 outward arc excursion
    rise, // 8 rise from the lowest point of the path to the peak
    peak.forearmUp, // 9 forearm upright (uppercut) vs level (hook)
    (peak.elbowAngle - start.elbowAngle) / 180, // 10 how much the elbow opened
  ];
}
const N_STORED = 11;
/** how long before the landing the fist and the elbow are looked at */
const WAY_MS = [240, 170, 100, 45];
const NO_REST: Rest = { x: 0.1, y: 0, ex: 0.55, ey: 0.5, guard: 0.6, n: 0, yaw: 0 };
const REST_SPEED = 1.5; // sw/s: slower than this the hand is just being held there
const REST_SEC = 2; // how much of such time is remembered

/** Highest point of the hand in the moments before a stroke (the stroke's own start if it didn't dip). */
function beforeDip(h: Sample[], fi: number): Sample {
  let pre = h[fi];
  for (let i = fi - 1; i >= 0 && h[fi].t - h[i].t < DIP_MS; i--) if (h[i].rel.y < pre.rel.y) pre = h[i];
  return pre;
}
const DIP_MS = 350;

/** Top speed over the moments up to the landing. */
function lateSpeed(h: Sample[], peak: Sample): number {
  let v = 0;
  for (let i = h.length - 1; i >= 0 && peak.t - h[i].t <= LATE_MS; i--) if (h[i].t <= peak.t) v = Math.max(v, h[i].speed);
  return v;
}

const ownCrossed = (path: Sample[], peak: Sample) => path.some((x) => x.crossed === 1 && Math.abs(x.t - peak.t) < 2 * CROSS_MS);
/** The body went down or came up a lot around this stroke while the fist stayed by the chin: a roll or a duck. */
export const rolling = (h: Pick<Sample, 't' | 'shImgY' | 'torsoImg' | 'guardDist'>[], peak: Pick<Sample, 't' | 'torsoImg'>) => {
  let lo = Infinity, hi = -Infinity, near = Infinity, out = -Infinity;
  for (const x of h) if (peak.t - x.t < 350) {
    lo = Math.min(lo, x.shImgY); hi = Math.max(hi, x.shImgY);
    near = Math.min(near, x.guardDist); out = Math.max(out, x.guardDist);
  }
  return out - near < GATES.rollHome && (hi - lo) / Math.max(0.02, peak.torsoImg) >= GATES.roll;
};
const otherCrossed = (path: Sample[], peak: Sample) => path.some((x) => x.crossed === -1 && Math.abs(x.t - peak.t) <= CROSS_MS);

/** The full description of a stroke that the model reads: the 11 stored features plus speed,
 * timing, what the other hand and the shoulders did, and the same motion seen in the image. */
export function strokeFeatures(start: Sample, path: Sample[], peak: Sample, now: Sample, role: HandRole, pre: Sample, before: Sample[] = [], rest: Rest = NO_REST): number[] {
  const f = trajectoryFeatures(start, path, peak, role);
  const side = role === 'lead' ? 1 : -1;
  let top = 0, length = 0, prev = start, crossed = 0, otherTop = 0, topT = start.t;
  const late = lateSpeed(path, peak);
  for (const s of path) {
    if (s.speed > top) { top = s.speed; topT = s.t; }
    if (s.crossed) crossed = s.crossed;
    if (s.other) otherTop = Math.max(otherTop, s.other.speed);
    if (s.t <= peak.t) { length += dist3(s.arm, prev.arm); prev = s; }
  }
  const o0 = start.other, o1 = peak.other;
  const dArm = dist3(peak.arm, start.arm), dRel = dist3(peak.rel, start.rel);
  const turn = yawDiff(peak.shoulderYaw, start.shoulderYaw) * side;
  f.push(
    start.ext, // 11
    peak.ext - start.ext, // 12
    start.guardDist, // 13
    peak.guardDist, // 14
    peak.rel.z, // 15
    side * peak.rel.x, // 16 + = outside
    side * peak.elbowRel.x, // 17
    start.elbowRel.y - peak.elbowRel.y, // 18 elbow lift
    start.elbowRel.z - peak.elbowRel.z, // 19 elbow forward
    (peak.t - start.t) / 300, // 20
    top / 10, // 21
    now.speed / Math.max(0.5, top), // 22
    peak.forearmUp - start.forearmUp, // 23
    Math.hypot(peak.img.x - start.img.x, peak.img.y - start.img.y), // 24
    peak.img.y - start.img.y, // 25
    o0 && o1 ? reach(o1, o0) : 0, // 26 other hand's movement
    o0 && o1 ? o0.rel.y - o1.rel.y : 0, // 27 ...upwards
    o1 ? o1.guardDist : 0.5, // 28
    clamp(turn, -90, 90) / 45, // 29 shoulder turn
    dArm, // 30
    dRel, // 31
    dArm / Math.max(0.1, length), // 32 straightness of the path
    start.rel.y, // 33 how low the hand set off from
    -peak.arm.y, // 34 height above its own shoulder, world vertical
    // A drive up out of a dip is an uppercut; a hand that was resting low is just coming home.
    start.rel.y - pre.rel.y, // 35 how far the hand dipped just before
    pre.rel.z - peak.rel.z, // 36 further out than before the dip?
    peak.guardDist - pre.guardDist, // 37
    pre.rel.y - peak.rel.y, // 38
    crossed, // 39
    // hands that were already wandering are more likely bopping than punching
    before.reduce((a, s) => a + s.speed, 0) / Math.max(1, before.length) / 3, // 40
    otherTop / 10, // 41
    // a punch is fastest just before it lands; a hand settling somewhere has long slowed down
    late / 5, // 42
    late / Math.max(0.5, top), // 43
    (peak.t - topT) / 200, // 44
  );
  // The way there. Seen from the front a cross and a hook LAND alike (elbow out, fist across, no
  // depth), but a hook is loaded low and wide first while a straight leaves straight from the guard.
  // Everyone's guard is somewhere else, so all of this is measured from where the hand usually rests.
  const all = before.concat(path);
  let wide = -9, low = -9;
  for (const s of all) if (s.t <= peak.t && peak.t - s.t < 300) { wide = Math.max(wide, side * s.arm.x - rest.x); low = Math.max(low, s.arm.y - rest.y); }
  for (const ms of WAY_MS) {
    let s = peak;
    for (const x of all) if (Math.abs(peak.t - ms - x.t) < Math.abs(peak.t - ms - s.t)) s = x;
    f.push(side * s.arm.x - rest.x, s.arm.y - rest.y, s.arm.z, side * s.elbowRel.x - rest.ex, s.elbowRel.y - rest.ey); // 45-64: fist and elbow, four moments before
  }
  f.push(side * peak.arm.x - rest.x, peak.arm.y - rest.y, wide, low, start.guardDist - rest.guard, rest.y, rest.x, rest.yaw / 45); // 65-72
  for (let i = N_STORED; i < f.length; i++) f[i] = clamp(f[i], -4, 4);
  return f;
}

/** A hand that dropped and came back up to where it was: fast and upward like an uppercut, but it
 * ends at home. A real uppercut finishes well out in front of where it dipped from. */
export function justComingHome(f: number[]): boolean {
  return f[33] > 0.5 && f[14] < 0.6 && f[13] - f[14] > 0.35 && Math.abs(f[36]) < 0.1 && Math.abs(f[37]) < 0.15 && Math.abs(f[38]) < 0.15;
}

export interface RuleScores { straight: number; hook: number; upper: number }

export function ruleScores(f: number[]): RuleScores {
  const angleDeg = f[0] * 180;
  const forward = f[1], up = f[2], inward = f[3], elbowY = f[4], ext = f[5], arc = f[7], rise = f[8];
  const fUp = f[9] ?? 0.3;
  const gain = (f[10] ?? 0.25) * 180; // elbow opening, deg (low frame rates and flattened depth
  // under-read the final angle; a big opening still says "straight")
  // Extension ratio under-reads when depth is flattened; a near-straight elbow says the same thing.
  const extended = Math.max(sig((ext - 0.72) / 0.06), sig((angleDeg - 155) / 6), sig((gain - 55) / 8));
  const opened = Math.max(sig((angleDeg - 138) / 9), sig((gain - 52) / 6) * sig((angleDeg - 105) / 8));
  const straight = opened * extended * (0.6 + 0.4 * sig((forward - 0.2) / 0.1));
  const hook =
    gauss(angleDeg, 95, 22) *
    sig((0.3 - elbowY) / 0.07) * // elbow up near shoulder height
    sig((0.6 - fUp) / 0.12) * // forearm roughly level, not upright
    sig((Math.max(inward, arc) - 0.25) / 0.08) *
    sig((0.35 - up) / 0.1) *
    sig((0.28 - rise) / 0.07); // hooks travel level; a big rise from a dip is an uppercut
  const upper =
    gauss(angleDeg, 85, 28) *
    sig((Math.max(up, rise) - 0.2) / 0.08) *
    sig((elbowY - 0.12) / 0.1) * // elbow stays low
    sig((0.5 - Math.abs(inward)) / 0.12 + 0.5) *
    (0.35 + 0.65 * sig((fUp - 0.35) / 0.12)); // forearm finishes upright
  // Five soft factors multiply down: a textbook uppercut only reaches ~0.25 raw. Rescale so a clear
  // uppercut reads as strongly as a clear hook (otherwise uppercuts land as 'unclear' and never get graded).
  return { straight, hook, upper: Math.min(1, upper * 1.75) };
}

export function labelFor(kind: keyof RuleScores, role: HandRole): PunchBase {
  if (kind === 'straight') return role === 'lead' ? 'jab' : 'cross';
  if (kind === 'hook') return role === 'lead' ? 'leadHook' : 'rearHook';
  return role === 'lead' ? 'leadUppercut' : 'rearUppercut';
}

export interface ClassifyResult { base: PunchBase | 'unclear'; confidence: number; probs: Record<string, number> }

/** Turns the model's straight/hook/uppercut split into a punch name, letting the person's own
 * calibration punches vote. `p` = [none, straight, hook, upper]. */
export function classify(f: number[], p: ArrayLike<number>, role: HandRole, knn: Knn | null): ClassifyResult {
  const total = p[1] + p[2] + p[3] || 1e-6;
  const probs: Record<string, number> = {
    [labelFor('straight', role)]: p[1] / total,
    [labelFor('hook', role)]: p[2] / total,
    [labelFor('upper', role)]: p[3] / total,
  };
  const k = knn?.predict(f);
  if (k) {
    // Only consider kNN labels for this hand.
    let own = 0;
    for (const l in probs) own += k.probs[l] ?? 0;
    if (own > 0) {
      const trust = clamp(KNN_TRUST.base - k.nearestDist * KNN_TRUST.fall, KNN_TRUST.min, KNN_TRUST.max);
      for (const l in probs) probs[l] = (1 - trust) * probs[l] + (trust * (k.probs[l] ?? 0)) / own;
    }
  }
  let base: PunchBase | 'unclear' = 'unclear', best = 0;
  for (const l in probs) if (probs[l] > best) { best = probs[l]; base = l as PunchBase; }
  return { base, confidence: clamp(best, 0, 1), probs };
}
export const KNN_TRUST = { base: 0.9, fall: 0.25, min: 0, max: 0.45 };

export class PunchDetector {
  private arms: Record<HandRole, ArmState> = { lead: this.fresh(), rear: this.fresh() };
  private knn: Knn | null = null;
  private nextId = 1;
  private lastT = -Infinity;
  /** provisional events from the last update() (emitted at impact, before the return is known) */
  impacts: PunchEvent[] = [];
  /** training/diagnostics: sees every stroke the model is asked about; returning a boolean overrides the decision */
  onStroke: ((role: HandRole, t: number, features: number[], probs: Float64Array, start: number) => boolean | void) | null = null;
  /** this person's own corrections (personalModel.ts); null = the general model */
  adjuster: StrokeAdjuster | null = null;
  private shift = new Float64Array(3);
  /** extra certainty a punch needs while the landmarks shake (log-odds; see noiseMeter.ts) */
  strictness = 0;
  constructor(
    private calib: CalibrationProfile | null,
    public thresholds: Thresholds = DEFAULT_THRESHOLDS,
    public stance: 'orthodox' | 'southpaw' = calib?.stance ?? 'orthodox',
  ) {
    if (calib) this.setCalibration(calib);
  }

  /** Personal scale for the travel thresholds, from how far THIS person's calibration punches
   * travelled (short, snappy punchers get lower bars; long rangy ones higher). 1 = default. */
  scale = 1;

  setCalibration(calib: CalibrationProfile | null) {
    this.calib = calib;
    if (calib) this.stance = calib.stance;
    this.scale = personalScale(calib);
    if (calib && Object.keys(calib.samples).length >= 2) {
      this.knn = new Knn(5);
      this.knn.fit(calib.samples);
    } else this.knn = null;
  }

  /** Landing speeds of this person's recent clear punches: someone who hits fast doesn't also hit in slow motion. */
  private tempo: number[] = [];
  private lateGate = GATES.late;
  private learnTempo(L: Live) {
    if (1 - L.probs[0] < 0.8) return;
    this.tempo.push(lateSpeed(L.path, L.peak));
    if (this.tempo.length > 30) this.tempo.shift();
    if (this.tempo.length < 5) return;
    const s = [...this.tempo].sort((a, b) => a - b);
    this.lateGate = clamp(s[s.length >> 1] * GATES.lateShare, GATES.late, GATES.lateMax);
  }

  private fresh(): ArmState { return { history: [], rest: { ...NO_REST }, notBefore: -Infinity, live: null, hot: null, flip: null }; }

  reset() { this.arms = { lead: this.fresh(), rear: this.fresh() }; this.pending = []; this.lastT = -Infinity; }

  /** Is this arm mid-punch right now (so a guard check should ignore it)? */
  isActive(role: HandRole): boolean {
    const st = this.arms[role];
    if (st.live) return true;
    const s = st.history[st.history.length - 1];
    return !!s && s.speed > GATES.peakSpeed;
  }

  guardThreshold(role: HandRole): number {
    const base = this.calib ? (role === 'lead' ? this.calib.guardDistLead : this.calib.guardDistRear) : 0.45;
    return base * this.thresholds.guardFactor + this.thresholds.guardSlack;
  }

  /** finished punches held back until any earlier-landing punch on the other hand is done */
  private pending: PunchEvent[] = [];

  /** Feed one frame; returns punches that completed, in the order they LANDED (a hook can take
   * longer to come home than the cross thrown after it). */
  update(ff: FrameFeatures): PunchEvent[] {
    this.impacts = [];
    if (ff.t - this.lastT > GAP_MS) for (const role of ROLES) this.interrupt(role);
    this.lastT = ff.t;
    const lead = this.push('lead', ff), rear = this.push('rear', ff);
    if (lead && rear) { lead.other = rear; rear.other = lead; }
    if (lead) this.step('lead', lead, ff);
    if (rear) this.step('rear', rear, ff);
    if (!this.pending.length) return [];
    // Earliest landing still waiting for its hand to come home.
    const open = Math.min(this.arms.lead.live?.peak.t ?? Infinity, this.arms.rear.live?.peak.t ?? Infinity);
    this.pending.sort((a, b) => a.tPeak - b.tPeak);
    const out: PunchEvent[] = [];
    while (this.pending.length && (this.pending[0].tPeak < open || ff.t - this.pending[0].tEnd > 1500)) out.push(this.pending.shift()!);
    return out;
  }

  /** The bell went: hand over every punch that has landed, without waiting for the hand to come home. */
  flush(): PunchEvent[] {
    for (const role of ROLES) { const st = this.arms[role], L = st.live; if (L) this.finish(st, L.path[L.path.length - 1], null, true); }
    return this.pending.splice(0).sort((a, b) => a.tPeak - b.tPeak);
  }

  /** Tracking was lost: finish what's open (we can't know how the hand came back) and forget the past. */
  private interrupt(role: HandRole) {
    const st = this.arms[role];
    if (st.live) this.finish(st, st.live.path[st.live.path.length - 1], null, true);
    st.history = []; st.notBefore = -Infinity; st.hot = null; st.flip = null;
  }

  private push(role: HandRole, ff: FrameFeatures): Sample | null {
    const a: ArmFeatures = role === 'lead' ? ff.lead : ff.rear;
    const st = this.arms[role];
    if (!a.usable) return null;
    const m = this.stance === 'southpaw' ? -1 : 1;
    const s: Sample = {
      t: ff.t,
      rel: { x: a.rel.x * m, y: a.rel.y, z: a.rel.z },
      elbowRel: { x: a.elbowRel.x * m, y: a.elbowRel.y, z: a.elbowRel.z },
      arm: { x: ((a.wrist.x - a.shoulder.x) / ff.sw) * m, y: (a.wrist.y - a.shoulder.y) / ff.sw, z: (a.wrist.z - a.shoulder.z) / ff.sw },
      elbowAngle: a.elbowAngle, forearmUp: a.forearmUp, ext: a.ext, guardDist: a.guardDist,
      img: a.img, imgY: a.imgY, shImgY: ff.shoulderImgY, torsoImg: ff.torsoImg,
      shoulderYaw: ff.shoulderYaw * m, hipYaw: ff.hipYaw * m, headPitch: ff.headPitch,
      speed: 0, crossed: ff.crossed ? (ff.crossed === role ? 1 : -1) : 0, other: null,
    };
    const h = st.history;
    // Speed over at least ~25 ms, so 60 fps isn't noisier than 30.
    let k = h.length - 1;
    while (k > 0 && s.t - h[k].t < 25) k--;
    if (k >= 0 && s.t - h[k].t < 200) s.speed = (reach(s, h[k]) / Math.max(8, s.t - h[k].t)) * 1000;
    if (k >= 0 && s.speed < REST_SPEED && !st.live) {
      const q = st.rest, side = role === 'lead' ? 1 : -1;
      q.n = Math.min(REST_SEC, q.n + Math.min(0.1, (s.t - h[h.length - 1].t) / 1000));
      const a = Math.min(1, Math.min(0.1, (s.t - h[h.length - 1].t) / 1000) / (q.n + 0.1));
      q.x += a * (side * s.arm.x - q.x); q.y += a * (s.arm.y - q.y); q.guard += a * (s.guardDist - q.guard);
      q.yaw += a * (Math.min(Math.abs(s.shoulderYaw), 180 - Math.abs(s.shoulderYaw)) - q.yaw);
      q.ex += a * (side * s.elbowRel.x - q.ex); q.ey += a * (s.elbowRel.y - q.ey);
    }
    h.push(s);
    let drop = 0;
    while (s.t - h[drop].t > HISTORY_MS) drop++;
    if (drop) { for (let i = 0; i < drop; i++) h[i].other = null; h.splice(0, drop); }
    return s;
  }

  private step(role: HandRole, s: Sample, ff: FrameFeatures) {
    const st = this.arms[role];
    if (s.crossed === 1) { st.flip ??= { from: s.t, last: s.t, best: null }; st.flip.last = s.t; }
    if (st.live) {
      const L = st.live;
      L.path.push(s);
      const r = reach(s, L.start);
      if (L.open) {
        if (r > L.peakReach && s.t - L.ev.tPeak < PEAK_WINDOW) { L.peak = s; L.peakReach = r; L.low = r; st.notBefore = s.t; }
        else if (r < L.peakReach * 0.9 || s.t - L.peak.t > PEAK_WINDOW) { L.open = false; if (!this.settle(role, L, ff)) { st.live = null; return; } }
      }
    }
    // The same hand can't land again until it has come part of the way back.
    const L0 = st.live;
    if (L0) L0.low = Math.min(L0.low, reach(s, L0.start));
    const next = L0 && (L0.open || L0.low > L0.peakReach * (1 - RELOAD)) ? null : this.stroke(role, st, s, ff);
    if (next) {
      if (st.live && next.peak.t - st.live.peak.t < MIN_REPEAT_MS) {
        // The dip of an uppercut or the wind-up of a hook was taken for the punch itself: this is
        // still the same punch, already announced, so correct it rather than count two.
        const id = st.live.ev.id;
        st.live = next; next.ev.id = id; st.notBefore = next.peak.t;
        return;
      }
      // Same hand again before it got home: the first punch was chained into this one.
      if (st.live) this.finish(st, s, null, true);
      st.live = next;
      st.notBefore = next.peak.t;
      this.impacts.push(next.ev);
      return;
    }
    if (st.flip && s.t - st.flip.last >= GATES.flipWait && this.unflip(st, s)) return;
    const L = st.live;
    if (!L || L.open) return;
    const near = s.guardDist <= this.guardThreshold(role);
    L.nearSince = near && fromRest(s, st.rest, role) < HOME_DIST ? L.nearSince || s.t : 0;
    const back = near && reach(s, L.start) < L.peakReach * 0.7;
    if (back && !L.homeAt) L.homeAt = s.t;
    // Stay correctable until a wind-up can no longer be mistaken for the punch (see MIN_REPEAT_MS).
    if (L.homeAt) { if (s.t - L.peak.t >= MIN_REPEAT_MS) this.finish(st, s, L.homeAt - L.peak.t, false); return; }
    // Parked somewhere else (came back low, or stayed out).
    if (s.speed < 1) { if (!L.quietSince) L.quietSince = s.t; } else L.quietSince = 0;
    const parked = L.quietSince > 0 && s.t - L.quietSince > QUIET_MS && s.t - L.peak.t > this.thresholds.guardReturnMs;
    // Staying at the chin is home, even when the punch set off from a dip or a wind-up and `back` can't tell.
    if (parked || s.t - L.peak.t > MAX_RETURN_WAIT) this.finish(st, s, L.nearSince && s.t - L.nearSince >= QUIET_MS ? L.nearSince - L.peak.t : null, false);
  }

  /** The pose model has the body the right way round again. That short confusion comes from a fist
   * whipping across, so if no punch was counted, the likeliest stroke in it was one after all. */
  private unflip(st: ArmState, s: Sample): boolean {
    const { from, last, best } = st.flip!;
    st.flip = null;
    if (!best || last - from > GATES.flipMs || best.peak.t - st.notBefore < MIN_REPEAT_MS || st.live?.open) return false;
    if (st.live) this.finish(st, s, null, true);
    for (const x of st.history) if (x.t > best.path[best.path.length - 1].t) best.path.push(x);
    best.open = false;
    for (const x of best.path) if (x.t > best.peak.t) best.low = Math.min(best.low, reach(x, best.start));
    best.ev.id = this.nextId++;
    st.live = best;
    st.notBefore = best.peak.t;
    this.impacts.push(best.ev);
    return true;
  }

  /** Did a punch just land? Looks at the stroke that is ending right now. */
  private stroke(role: HandRole, st: ArmState, s: Sample, ff: FrameFeatures): Live | null {
    const h = st.history, n = h.length;
    if (n < 3) return null;
    const hot = st.hot;
    st.hot = null;
    // Where did this stroke set off from? Walk back to the furthest point...
    let far = 0, fi = -1;
    for (let i = n - 2; i >= 0 && h[i].t >= st.notBefore; i--) {
      const r = reach(s, h[i]);
      if (r > far) { far = r; fi = i; } else if (r < far - 0.2) break;
    }
    if (fi < 0) return null;
    // ...then forward to the last moment the hand was still sitting there.
    while (fi < n - 2 && reach(s, h[fi + 1]) > far * 0.94) fi++;
    // The hand was flying out a frame ago and is already on its way back: the turning point was the
    // landing. (Looking back from here would only find the way home.)
    if (hot && hot.start.t >= st.notBefore && reach(s, hot.start) < hot.reach * 0.97) {
      const i = h.indexOf(hot.start);
      if (i >= 0) fi = i;
    }
    const first = this.examine(role, st, s, ff, fi);
    if (first instanceof Object) return first;
    // That wasn't a punch, but the hand has since gone somewhere else: dip, then drive. Look at the
    // second leg on its own (first = index of the turning point).
    if (first === null) return null;
    const second = this.examine(role, st, s, ff, first);
    return second instanceof Object ? second : null;
  }

  /** One stroke, from history index `fi` to its furthest point. Returns the punch, or the index of
   * the turning point if a new stroke started there, or null. */
  private examine(role: HandRole, st: ArmState, s: Sample, ff: FrameFeatures, fi: number): Live | number | null {
    const h = st.history, n = h.length, start = h[fi];
    let peak = s, pi = n - 1, peakReach = 0, top = s.speed;
    for (let i = fi + 1; i < n; i++) { top = Math.max(top, h[i].speed); const r = reach(h[i], start); if (r >= peakReach) { peakReach = r; peak = h[i]; pi = i; } }
    if (top < GATES.peakSpeed) return null;
    const turned = peak !== s && reach(s, peak) >= GATES.reach * this.scale ? pi : null;
    if (peakReach < GATES.reach * this.scale) return null;
    if (s.speed > top * GATES.brake && peak === s) { st.hot = { start, peak: s, reach: peakReach }; return null; } // still accelerating
    if (s.t - peak.t > PEAK_WINDOW) return turned;
    const path = h.slice(fi), pre = beforeDip(h, fi), before = h.slice(0, fi).filter((x) => start.t - x.t < 350);
    const f = strokeFeatures(start, path, peak, s, role, pre, before, st.rest);
    const probs = runPunchModel(f, new Float64Array(4));
    if (!this.onStroke && justComingHome(f)) return turned;
    // Only one arm swung across just now: the other one hardly landed in the same moment.
    const need = rolling(h, peak) ? GATES.acceptRoll : otherCrossed(path, peak) ? GATES.acceptOther : ownCrossed(path, peak) ? GATES.acceptCrossed : lateSpeed(h, peak) < this.lateGate ? GATES.acceptSlow : probs[3] > probs[1] + probs[2] ? GATES.acceptUpper : GATES.accept;
    const forced = this.onStroke?.(role, s.t, f, probs, start.t);
    if (forced === false || (forced === undefined && shifted(1 - probs[0], -this.strictness) < need)) {
      const q = st.flip;
      if (q && forced === undefined && 1 - probs[0] >= GATES.flip && (!q.best || probs[0] < q.best.probs[0]) && ownCrossed(path, peak) && lateSpeed(h, peak) >= GATES.flipSpeed)
        q.best = { ev: this.describe(role, start, path, peak, f, probs, s.t, ff, 0), start, pre, before, path, peak, peakReach, probs, low: peakReach, open: true, quietSince: 0, homeAt: 0 };
      return turned;
    }
    const ev = this.describe(role, start, path, peak, f, probs, s.t, ff);
    return { ev, start, pre, before, path, peak, peakReach, probs, low: peakReach, open: true, quietSince: 0, homeAt: 0 };
  }

  /** The stroke is complete: look once more with its true end point. Returns false to withdraw it. */
  private settle(role: HandRole, L: Live, ff: FrameFeatures): boolean {
    const f = strokeFeatures(L.start, L.path, L.peak, L.peak, role, L.pre, L.before, this.arms[role].rest);
    const p = runPunchModel(f, new Float64Array(4));
    if (!this.onStroke && (justComingHome(f) || Math.max(1 - p[0], 1 - L.probs[0]) < (otherCrossed(L.path, L.peak) ? GATES.acceptOther : lateSpeed(L.path, L.peak) < this.lateGate ? GATES.acceptSlow : GATES.acceptFinal))) return false;
    for (let i = 0; i < 4; i++) L.probs[i] = (L.probs[i] + p[i]) / 2;
    const id = L.ev.id;
    L.ev = { ...this.describe(role, L.start, L.path, L.peak, f, L.probs, L.peak.t, ff, id), provisional: false };
    return true;
  }

  private finish(st: ArmState, s: Sample, returnMs: number | null, chained: boolean) {
    const L = st.live!;
    st.live = null;
    const ev: PunchEvent = { ...L.ev, provisional: false, guardReturnMs: returnMs, tEnd: s.t };
    ev.verdict = this.judge(ev, L.peak, chained);
    this.learnTempo(L);
    this.pending.push(ev);
  }

  private judge(ev: PunchEvent, peak: Sample, chained: boolean) {
    return judgePunch(ev, { thresholds: this.thresholds, stance: this.stance, chained, chinUp: this.calib ? peak.headPitch < this.calib.headPitch - 0.12 : false });
  }

  private describe(role: HandRole, start: Sample, path: Sample[], peak: Sample, f: number[], probs: Float64Array, tEnd: number, ff: FrameFeatures, id?: number): PunchEvent {
    const stored = f.slice(0, N_STORED);
    const model = [probs[0], probs[1], probs[2], probs[3]];
    let own: ArrayLike<number> = probs;
    if (this.adjuster) {
      const d = this.shift.fill(0);
      this.adjuster.typeShift(role, stored, d);
      if (d[0] || d[1] || d[2]) own = [probs[0], probs[1] * Math.exp(d[0]), probs[2] * Math.exp(d[1]), probs[3] * Math.exp(d[2])];
    }
    const cls = classify(stored, own, role, this.knn);
    // How far down it went: the fist against the shoulders, plus the shoulders against where they were.
    // (Not the fist's height in the picture: with the phone low or high, a stretched-out arm looks lower than it is.)
    const kneesBent = (peak.shImgY - start.shImgY) / Math.max(0.02, start.torsoImg);
    const target = SW_PER_TORSO * peak.rel.y + kneesBent > BODY_DEPTH ? 'body' : 'head';
    // The other hand must be home around the moment of impact (peak ± a little).
    const otherRole: HandRole = role === 'lead' ? 'rear' : 'lead', otherThr = this.guardThreshold(otherRole);
    let down = 0;
    // (a hand that is itself on its way back from a punch isn't "dropped")
    if (!this.arms[otherRole].live) for (const x of path) if (x.t >= peak.t - 80 && x.t <= peak.t + 150 && x.other && x.other.guardDist > otherThr) down++;
    const ev: PunchEvent = {
      kind: 'punch',
      id: id ?? this.nextId++,
      provisional: true,
      base: cls.base,
      target,
      hand: role,
      confidence: cls.confidence,
      tStart: start.t,
      tPeak: peak.t,
      tEnd,
      guardReturnMs: null,
      otherHandUp: down < 2,
      shoulderTurnDeg: ff.rotationVisible ? Math.abs(yawDiff(peak.shoulderYaw, start.shoulderYaw)) : null,
      hipTurnDeg: ff.rotationVisible ? Math.abs(yawDiff(peak.hipYaw, start.hipYaw)) : null,
      features: stored,
      probs: cls.probs,
      model,
      verdict: { status: 'clean' },
    };
    ev.verdict = this.judge(ev, peak, true);
    return ev;
  }
}

/** Median fist travel of the calibration punches vs a typical punch (0.54 shoulder widths),
 * damped and clamped so one odd calibration can't make detection loose or deaf. */
export function personalScale(calib: CalibrationProfile | null): number {
  const t: number[] = [];
  for (const rows of Object.values(calib?.samples ?? {})) for (const f of rows) t.push(Math.hypot(f[1], f[2], f[3]));
  if (t.length < 8) return 1;
  t.sort((a, b) => a - b);
  const ratio = t[t.length >> 1] / 0.54;
  return Math.min(1.1, Math.max(0.8, 1 + (ratio - 1) * 0.7));
}

/** How far the arm is from where it set off. Position counts in whichever view moved LESS: the
 * torso's own frame (so stepping, bouncing and turning with the hands up reads ~0) or the world's
 * axes relative to the shoulder (so a shaky torso estimate reads ~0). Change of arm shape counts
 * too: it doesn't depend on the depth the camera under-reads. */
function reach(s: Sample, start: Sample) {
  return Math.min(dist3(s.rel, start.rel), dist3(s.arm, start.arm))
    + 0.2 * Math.abs(s.forearmUp - start.forearmUp) + 0.25 * Math.abs(s.elbowAngle - start.elbowAngle) / 90;
}

/** How far the fist is from where this hand usually rests (shoulder widths). Infinite until that is known. */
function fromRest(s: Sample, q: Rest, role: HandRole) {
  return q.n < 0.4 ? Infinity : Math.hypot((role === 'lead' ? 1 : -1) * s.arm.x - q.x, s.arm.y - q.y, s.guardDist - q.guard);
}

/** probability p moved by `by` log-odds */
function shifted(p: number, by: number) { return by ? 1 / (1 + Math.exp(-by) * ((1 - p) / Math.max(1e-9, p))) : p; }

function dist3(a: Vec3, b: Vec3) { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }

export function handName(role: HandRole, stance: 'orthodox' | 'southpaw'): 'left' | 'right' {
  const leadLeft = stance === 'orthodox';
  return role === 'lead' ? (leadLeft ? 'left' : 'right') : leadLeft ? 'right' : 'left';
}

export function judgePunch(
  ev: Pick<PunchEvent, 'base' | 'confidence' | 'hand' | 'otherHandUp' | 'guardReturnMs' | 'shoulderTurnDeg'>,
  ctx: { thresholds: Thresholds; stance: 'orthodox' | 'southpaw'; chained?: boolean; chinUp?: boolean },
): RepVerdict {
  if (ev.base === 'unclear' || ev.confidence < ctx.thresholds.minConfidence)
    return { status: 'unclear', reason: 'couldn’t read that one', code: 'lowConfidence' };
  const other = handName(ev.hand === 'lead' ? 'rear' : 'lead', ctx.stance);
  if (!ev.otherHandUp) return { status: 'flawed', reason: `${other} hand dropped`, code: 'otherHandDropped' };
  if (!ctx.chained) {
    if (ev.guardReturnMs === null) return { status: 'flawed', reason: 'bring it back to the chin', code: 'noReturn' };
    if (ev.guardReturnMs > ctx.thresholds.guardReturnMs) return { status: 'flawed', reason: 'too slow back to the chin', code: 'slowReturn' };
  }
  if (ctx.chinUp) return { status: 'flawed', reason: 'chin up — tuck it', code: 'chinUp' };
  const needsTurn = ev.base === 'cross' || ev.base === 'leadHook' || ev.base === 'rearHook';
  if (needsTurn && ev.shoulderTurnDeg !== null && ev.shoulderTurnDeg < ctx.thresholds.minShoulderTurn - (ev.base === 'leadHook' ? 2 : 0)) // the front shoulder has less far to go
    return { status: 'flawed', reason: 'turn the shoulders into it', code: 'noRotation' };
  return { status: 'clean' };
}

/** What it's called on the pads: 3 is a hook and 4 an uppercut, with either hand. */
export const PUNCH_NUMBER: Partial<Record<PunchBase, number>> = { jab: 1, cross: 2, leadHook: 3, rearHook: 3, leadUppercut: 4, rearUppercut: 4 };
export const PUNCH_NAME: Record<PunchBase, string> = {
  jab: 'jab', cross: 'cross', leadHook: 'lead hook', rearHook: 'rear hook', leadUppercut: 'lead uppercut', rearUppercut: 'rear uppercut',
};
/** How it's called out loud, like the pad holder does: "left hook" is quicker to act on than "lead hook". */
export function sideName(base: PunchBase, stance: 'orthodox' | 'southpaw'): string {
  return sided(PUNCH_NAME[base], stance);
}
export const sided = (text: string, stance: 'orthodox' | 'southpaw') => text.replace(/\b(lead|rear) (?=hook|uppercut)/g, (_, r: HandRole) => `${handName(r, stance)} `);

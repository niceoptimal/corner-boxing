// Punch detection + classification from wrist/elbow trajectories.
// Per-arm state machine: GUARD -> ACTIVE (wrist leaves chin fast) -> peak -> return.
import { clamp } from './landmarks';
import { yawDiff, type ArmFeatures, type FrameFeatures } from './features';
import { Knn } from './knn';
import type { CalibrationProfile, HandRole, PunchBase, PunchEvent, RepVerdict, Thresholds } from './types';
import { DEFAULT_THRESHOLDS } from './types';

interface Sample {
  t: number;
  rel: { x: number; y: number; z: number };
  elbowRel: { x: number; y: number; z: number };
  elbowAngle: number;
  forearmUp: number;
  ext: number;
  guardDist: number;
  otherGuardDist: number;
  img: { x: number; y: number };
  /** wrist & shoulder-mid heights in the image, and the image torso length (level changes) */
  imgY: number; shImgY: number; torsoImg: number;
  shoulderYaw: number;
  hipYaw: number;
  headPitch: number;
}

interface ArmState {
  phase: 'guard' | 'active' | 'returning';
  start: Sample | null;
  samples: Sample[];
  peakIdx: number;
  peakDisp: number;
  refractoryUntil: number;
  history: Sample[]; // short rolling window for velocity + start point
  /** provisional event emitted at impact (null = rejected / none yet) */
  impact: PunchEvent | null;
  impactDone: boolean;
}

export const PUNCH_LABELS: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];

const START_DISP = 0.28; // sw: wrist displacement from guard to call it a punch start
const MIN_PEAK_DISP = 0.28; // sw (hooks and uppercuts are short-range)
// ...or less travel when the elbow clearly snapped straight (the camera under-reads depth for
// punches thrown straight at it, and low frame rates miss the true peak).
const MIN_PEAK_DISP_EXTENDED = 0.3;
const SNAP_ANGLE_GAIN = 50; // deg
const MIN_SPEED = 1.9; // sw/s, sustained over ~2 frames
const MIN_MEAN_SPEED = 1.25; // sw/s, start → peak
// Real-movement checks (a held arm + tracking jitter must never count as a punch):
const MIN_ANGLE_GAIN = 25; // deg: straights must actually extend the elbow
const MAX_ACTIVE_MS = 900; // start->peak
const MAX_RETURN_WAIT = 1200; // peak->give up waiting for the hand to come home
const BODY_TARGET_Y = 0.4; // wrist this far below shoulder line (sw, torso frame) at peak = body shot
const BODY_LEVEL_DROP = 0.33; // or: fist this far below the STANDING shoulder line in the image (torso lengths)
// Arm-vs-torso movement (torso frame, shoulder widths). Body turns/steps/bounces don't move the
// arm in this frame, so these must be met by the arm itself:
const MIN_ARM_CHANGE = 0.36; // wrist + half the elbow travel + change of arm shape, start → peak
const MIN_FORWARD = 0.3; // straights: fist travels out in front of the chest
const MIN_HOOK_TRAVEL = 0.32; // hooks: fist travel
const MIN_ELBOW_LIFT = 0.12; // hooks: elbow comes up toward shoulder height
const MIN_RISE = 0.15; // uppercuts: rise from the lowest point

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const gauss = (x: number, mu: number, s: number) => Math.exp(-0.5 * ((x - mu) / s) ** 2);

/** Feature vector used by both the rules and the kNN. All in shoulder widths / normalised. */
export function trajectoryFeatures(start: Sample, samples: Sample[], peak: Sample, role: HandRole): number[] {
  // lateral sign: + = toward the body midline from the punching side.
  // rel.x is + toward person's left. For a left arm, moving toward midline is -x.
  // The detector mirrors x for southpaws, so the lead arm is always on the +x (left) side here.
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
    -d.z, // 1 forward travel (toward camera)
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

export function classify(f: number[], role: HandRole, knn: Knn | null): ClassifyResult {
  const r = ruleScores(f);
  const sum = r.straight + r.hook + r.upper + 0.08;
  const best = Math.max(r.straight, r.hook, r.upper);
  const probs: Record<string, number> = {
    [labelFor('straight', role)]: r.straight / sum,
    [labelFor('hook', role)]: r.hook / sum,
    [labelFor('upper', role)]: r.upper / sum,
  };
  // Rule confidence: share of the winner, damped when even the winner looks weak.
  const strength = clamp(best / 0.35, 0, 1);
  let combined = { ...probs };
  const k = knn?.predict(f);
  if (k) {
    // Only consider kNN labels for this hand.
    const own = Object.fromEntries(Object.entries(k.probs).filter(([l]) => l in probs));
    const ownTotal = Object.values(own).reduce((a, b) => a + b, 0);
    if (ownTotal > 0) {
      const trust = clamp(1.6 - k.nearestDist / 2.5, 0.15, 0.55);
      for (const l of Object.keys(combined)) combined[l] = (1 - trust) * combined[l] + trust * ((own[l] ?? 0) / ownTotal);
    }
  }
  const [label, p] = Object.entries(combined).sort((a, b) => b[1] - a[1])[0];
  const confidence = clamp(p * (0.45 + 0.55 * strength), 0, 1);
  if (best < 0.12 && !k) return { base: 'unclear', confidence, probs: combined };
  return { base: label as PunchBase, confidence, probs: combined };
}

export class PunchDetector {
  private arms: Record<HandRole, ArmState> = { lead: this.fresh(), rear: this.fresh() };
  private knn: Knn | null = null;
  private nextId = 1;
  /** provisional events from the last update() (emitted at impact, before the return is known) */
  impacts: PunchEvent[] = [];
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

  private fresh(): ArmState {
    return { phase: 'guard', start: null, samples: [], peakIdx: 0, peakDisp: 0, refractoryUntil: 0, history: [], impact: null, impactDone: false };
  }

  reset() { this.arms = { lead: this.fresh(), rear: this.fresh() }; this.pending = []; }

  /** Is this arm mid-punch right now (so a guard check should ignore it)? */
  isActive(role: HandRole): boolean { return this.arms[role].phase !== 'guard'; }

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
    for (const role of ['lead', 'rear'] as HandRole[]) {
      const ev = this.updateArm(role, ff);
      if (ev) this.pending.push(ev);
    }
    if (!this.pending.length) return [];
    // Earliest landing time still in progress on either hand.
    let open = Infinity;
    for (const role of ['lead', 'rear'] as HandRole[]) {
      const st = this.arms[role];
      if (st.phase === 'active' && st.start) open = Math.min(open, st.start.t);
      else if (st.phase === 'returning' && st.impact) open = Math.min(open, st.impact.tPeak);
    }
    this.pending.sort((a, b) => a.tPeak - b.tPeak);
    const out: PunchEvent[] = [];
    while (this.pending.length && (this.pending[0].tPeak < open || ff.t - this.pending[0].tEnd > 1500)) out.push(this.pending.shift()!);
    return out;
  }

  private sample(arm: ArmFeatures, other: ArmFeatures, ff: FrameFeatures): Sample {
    return {
      t: ff.t,
      rel: arm.rel,
      elbowRel: arm.elbowRel,
      imgY: arm.imgY, shImgY: ff.shoulderImgY, torsoImg: ff.torsoImg,
      elbowAngle: arm.elbowAngle,
      forearmUp: arm.forearmUp,
      ext: arm.ext,
      guardDist: arm.guardDist,
      otherGuardDist: other.guardDist,
      shoulderYaw: ff.shoulderYaw,
      hipYaw: ff.hipYaw,
      headPitch: ff.headPitch,
      img: arm.img,
    };
  }

  private updateArm(role: HandRole, ff: FrameFeatures): PunchEvent | null {
    const st = this.arms[role];
    const arm = role === 'lead' ? ff.lead : ff.rear;
    const other = role === 'lead' ? ff.rear : ff.lead;
    if (!arm.visible) {
      if (st.phase !== 'guard' && ff.t - (st.start?.t ?? ff.t) > MAX_ACTIVE_MS + MAX_RETURN_WAIT) this.arms[role] = this.fresh();
      return null;
    }
    // Southpaw: rel.x sign semantics for "inward" are mirrored. Normalise so lead arm is always on the +x side.
    const s = this.sample(arm, other, ff);
    if (this.stance === 'southpaw') {
      s.rel = { ...s.rel, x: -s.rel.x };
      s.elbowRel = { ...s.elbowRel, x: -s.elbowRel.x };
    }
    st.history.push(s);
    while (st.history.length && s.t - st.history[0].t > 400) st.history.shift();
    const gThr = this.guardThreshold(role);

    if (st.phase === 'guard') {
      if (s.t < st.refractoryUntil) return null;
      // Reference = most "guarded" sample in the recent window.
      const ref = st.history.reduce((a, b) => (b.guardDist < a.guardDist ? b : a), st.history[0]);
      const disp = reach(s, ref);
      // Speed over ~2 frames (one jittery frame can't start a punch).
      const prev = st.history[Math.max(0, st.history.length - 3)];
      const speed = prev && prev !== s ? reach(s, prev) / Math.max(1, s.t - prev.t) * 1000 : 0;
      // Must start from the guard: a hand that's already out can't "throw" a punch.
      if (disp > START_DISP * this.scale && speed > MIN_SPEED && ref.guardDist < gThr) {
        st.phase = 'active';
        st.start = ref;
        st.samples = st.history.filter((h) => h.t >= ref.t);
        st.peakIdx = st.samples.length - 1;
        st.peakDisp = reach(s, ref);
      }
      return null;
    }

    const start = st.start!;
    st.samples.push(s);
    const disp = reach(s, start);
    if (st.phase === 'active') {
      if (disp >= st.peakDisp) { st.peakDisp = disp; st.peakIdx = st.samples.length - 1; }
      const peak = st.samples[st.peakIdx];
      // Peak passed once displacement drops clearly below the max.
      // An uppercut dips first: a drop in reach while the hand is still below its start isn't the peak.
      const dipping = peak.rel.y > start.rel.y + 0.08 && s.rel.y < peak.rel.y - 0.02 && peak.elbowAngle - start.elbowAngle < 30;
      if ((disp < st.peakDisp * 0.8 && !dipping) || s.t - start.t > MAX_ACTIVE_MS) {
        const snapped = peak.elbowAngle - start.elbowAngle >= SNAP_ANGLE_GAIN;
        if (st.peakDisp < (snapped ? MIN_PEAK_DISP_EXTENDED : MIN_PEAK_DISP) * this.scale || peak.t - start.t > MAX_ACTIVE_MS) { this.endArm(st, s.t); return null; }
        st.phase = 'returning';
        // Impact: emit a provisional event right away so pads can react at the moment of contact.
        const imp = this.buildEvent(role, start, st.samples, st.peakIdx, null, false, s.t, ff, true);
        st.impactDone = true;
        st.impact = imp;
        if (imp) this.impacts.push(imp);
      }
      return null;
    }

    // returning
    const peak = st.samples[st.peakIdx];
    const back = s.guardDist <= gThr;
    // Chained punch with the same hand: displacement rises again before reaching the chin.
    const minSince = Math.min(...st.samples.slice(st.peakIdx).map((x) => reach(x, start)));
    const chained = !back && minSince < st.peakDisp * 0.55 && disp > minSince + START_DISP * 0.8;
    const timedOut = s.t - peak.t > MAX_RETURN_WAIT;
    if (back || chained || timedOut) {
      // Final event only if the impact was accepted; same id as the provisional one.
      const ev = st.impact ? this.buildEvent(role, start, st.samples, st.peakIdx, back ? s.t - peak.t : null, chained, s.t, ff, false, st.impact.id) : null;
      this.endArm(st, chained ? s.t - 120 : s.t);
      // Hand never came home and the read was weak: more likely an arm movement than a punch.
      if (ev && timedOut && !back && ev.confidence < 0.6) return null;
      return ev;
    }
    return null;
  }

  private endArm(st: ArmState, t: number) {
    st.phase = 'guard';
    st.start = null;
    st.samples = [];
    st.peakDisp = 0;
    st.refractoryUntil = t + 120;
    st.impact = null;
    st.impactDone = false;
  }

  private buildEvent(
    role: HandRole, start: Sample, samples: Sample[], peakIdx: number,
    returnMs: number | null, chained: boolean, tEnd: number, ff: FrameFeatures,
    provisional = false, id?: number,
  ): PunchEvent | null {
    const peak = samples[peakIdx];
    const features = trajectoryFeatures(start, samples, peak, role);
    const cls = classify(features, role, this.knn);
    // A hand dropping down and away is not a punch.
    const rs = ruleScores(features);
    if (features[2] < -0.5 && rs.straight < 0.3 && rs.upper < 0.3 && rs.hook < 0.3) return null;
    if (!realMovement(start, samples, peak, cls.base, reach(peak, start), this.scale)) return null;
    // Body shot: aimed down relative to the torso, or thrown level after dropping with the knees
    // (then the fist ends well below where the shoulders were when standing).
    const levelDrop = (peak.imgY - start.shImgY) / Math.max(0.02, start.torsoImg);
    const target = peak.rel.y > BODY_TARGET_Y || levelDrop > BODY_LEVEL_DROP ? 'body' : 'head';
    const otherThr = this.guardThreshold(role === 'lead' ? 'rear' : 'lead');
    // The other hand must be home around the moment of impact (peak ± a little).
    const around = samples.filter((x) => x.t >= peak.t - 80 && x.t <= peak.t + 150);
    const downCount = around.filter((x) => x.otherGuardDist > otherThr).length;
    const otherHandUp = downCount < 2;
    const shoulderTurnDeg = ff.rotationVisible ? Math.abs(yawDiff(peak.shoulderYaw, start.shoulderYaw)) : null;
    const hipTurnDeg = ff.rotationVisible ? Math.abs(yawDiff(peak.hipYaw, start.hipYaw)) : null;
    const ev: PunchEvent = {
      kind: 'punch',
      id: id ?? this.nextId++,
      provisional,
      base: cls.base,
      target,
      hand: role,
      confidence: cls.confidence,
      tStart: start.t,
      tPeak: peak.t,
      tEnd,
      guardReturnMs: returnMs,
      otherHandUp,
      shoulderTurnDeg,
      hipTurnDeg,
      features,
      probs: cls.probs,
      verdict: { status: 'clean' },
    };
    ev.verdict = judgePunch(ev, {
      thresholds: this.thresholds,
      stance: this.stance,
      chained: chained || provisional,
      chinUp: this.calib ? peak.headPitch < this.calib.headPitch - 0.12 : false,
    });
    return ev;
  }
}

/** Did the ARM really throw something — or did the body move (turn, step, bounce, slip) with
 * the hands in guard, or is it tracking jitter / an arm that was already out?
 * Everything here is measured in the torso's own frame, so body motion doesn't count. */
export function realMovement(start: Sample, samples: Sample[], peak: Sample, base: PunchBase | 'unclear', peakReach: number, scale = 1): boolean {
  const ARM_CHANGE = MIN_ARM_CHANGE * scale, HOOK_TRAVEL = MIN_HOOK_TRAVEL * scale;
  // Time from when the hand actually started moving (the start sample can be a held guard frame).
  const moveStart = samples.find((s) => reach(s, start) > peakReach * 0.15) ?? start;
  const ms = Math.max(60, peak.t - moveStart.t);
  if ((peakReach / ms) * 1000 < MIN_MEAN_SPEED) return false;
  const wristTravel = dist3(peak.rel, start.rel);
  const elbowTravel = dist3(peak.elbowRel, start.elbowRel);
  const shapeChange = 0.35 * Math.abs(peak.forearmUp - start.forearmUp) + 0.25 * Math.abs(peak.elbowAngle - start.elbowAngle) / 90;
  if (wristTravel + 0.5 * elbowTravel + shapeChange < ARM_CHANGE) return false;
  const angleGain = peak.elbowAngle - start.elbowAngle;
  const forward = start.rel.z - peak.rel.z;
  let lowest = start.rel.y;
  for (const s of samples) { if (s.t > peak.t) break; lowest = Math.max(lowest, s.rel.y); }
  const rise = lowest - peak.rel.y;
  const elbowLift = start.elbowRel.y - peak.elbowRel.y;
  if (base === 'jab' || base === 'cross')
    return (forward >= MIN_FORWARD && (angleGain >= MIN_ANGLE_GAIN || forward >= MIN_FORWARD * 2))
      // the elbow snapping straight can't come from body movement; depth is often under-read
      || (angleGain >= SNAP_ANGLE_GAIN && forward >= 0.12);
  const turnOver = start.forearmUp - peak.forearmUp; // forearm swinging from upright to level
  if (base === 'leadHook' || base === 'rearHook')
    return (wristTravel >= HOOK_TRAVEL && (elbowLift >= MIN_ELBOW_LIFT || angleGain >= MIN_ANGLE_GAIN))
      // elbow up to shoulder height and the forearm laid level: the hook's shape, whatever the depth
      || (wristTravel >= 0.2 && elbowLift >= 0.18 && turnOver >= 0.35);
  if (base === 'leadUppercut' || base === 'rearUppercut') return rise >= MIN_RISE || (rise >= MIN_RISE * 0.6 && wristTravel >= HOOK_TRAVEL)
      // fast uppercuts barely dip: the fist driving up and out to an upright forearm is enough
      || (peak.forearmUp >= 0.55 && wristTravel >= 0.25 && angleGain >= 18 && forward >= 0.15 && rise >= 0.08);
  // unclear type: still needs the elbow to really open or close with real travel
  return angleGain >= MIN_ANGLE_GAIN && wristTravel + shapeChange >= ARM_CHANGE;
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

/** Punch "reach" from the start point; upward travel counts extra so uppercuts peak at the top,
 * not the dip. The arm's change of shape counts too (elbow opening/closing, forearm swinging from
 * upright to level): it doesn't depend on the depth the camera under-reads, and moving the body
 * with the hands in guard doesn't change it. */
function reach(s: Sample, start: Sample) {
  return dist3(s.rel, start.rel) + 0.6 * Math.max(0, start.rel.y - s.rel.y)
    + 0.35 * Math.abs(s.forearmUp - start.forearmUp) + 0.25 * Math.abs(s.elbowAngle - start.elbowAngle) / 90;
}

function dist3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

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
  if (needsTurn && ev.shoulderTurnDeg !== null && ev.shoulderTurnDeg < ctx.thresholds.minShoulderTurn)
    return { status: 'flawed', reason: 'turn the shoulders into it', code: 'noRotation' };
  return { status: 'clean' };
}

export const PUNCH_NUMBER: Record<PunchBase, number> = {
  jab: 1, cross: 2, leadHook: 3, rearHook: 4, leadUppercut: 5, rearUppercut: 6,
};
export const PUNCH_NAME: Record<PunchBase, string> = {
  jab: 'jab', cross: 'cross', leadHook: 'lead hook', rearHook: 'rear hook', leadUppercut: 'lead uppercut', rearUppercut: 'rear uppercut',
};

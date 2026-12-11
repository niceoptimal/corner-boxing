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
  ext: number;
  guardDist: number;
  otherGuardDist: number;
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
}

export const PUNCH_LABELS: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];

const START_DISP = 0.35; // sw: wrist displacement from guard to call it a punch start
const MIN_PEAK_DISP = 0.5; // sw
const MIN_SPEED = 2.2; // sw/s
const MAX_ACTIVE_MS = 900; // start->peak
const MAX_RETURN_WAIT = 1200; // peak->give up waiting for the hand to come home
const BODY_TARGET_Y = 0.4; // wrist this far below shoulder line (sw) at peak = body shot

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
  ];
}

export interface RuleScores { straight: number; hook: number; upper: number }

export function ruleScores(f: number[]): RuleScores {
  const angleDeg = f[0] * 180;
  const forward = f[1], up = f[2], inward = f[3], elbowY = f[4], ext = f[5], arc = f[7], rise = f[8];
  const straight = sig((angleDeg - 138) / 9) * sig((ext - 0.72) / 0.06) * (0.6 + 0.4 * sig((forward - 0.2) / 0.1));
  const hook =
    gauss(angleDeg, 95, 22) *
    sig((0.45 - elbowY) / 0.1) * // elbow up near shoulder height
    sig((Math.max(inward, arc) - 0.25) / 0.08) *
    sig((0.35 - up) / 0.1);
  const upper =
    gauss(angleDeg, 85, 28) *
    sig((Math.max(up, rise) - 0.2) / 0.08) *
    sig((elbowY - 0.12) / 0.1) * // elbow stays low
    sig((0.4 - Math.abs(inward)) / 0.12 + 0.5);
  return { straight, hook, upper };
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
  constructor(
    private calib: CalibrationProfile | null,
    public thresholds: Thresholds = DEFAULT_THRESHOLDS,
    public stance: 'orthodox' | 'southpaw' = calib?.stance ?? 'orthodox',
  ) {
    if (calib) this.setCalibration(calib);
  }

  setCalibration(calib: CalibrationProfile | null) {
    this.calib = calib;
    if (calib) this.stance = calib.stance;
    if (calib && Object.keys(calib.samples).length >= 2) {
      this.knn = new Knn(5);
      this.knn.fit(calib.samples);
    } else this.knn = null;
  }

  private fresh(): ArmState {
    return { phase: 'guard', start: null, samples: [], peakIdx: 0, peakDisp: 0, refractoryUntil: 0, history: [] };
  }

  reset() { this.arms = { lead: this.fresh(), rear: this.fresh() }; }

  /** Is this arm mid-punch right now (so a guard check should ignore it)? */
  isActive(role: HandRole): boolean { return this.arms[role].phase !== 'guard'; }

  guardThreshold(role: HandRole): number {
    const base = this.calib ? (role === 'lead' ? this.calib.guardDistLead : this.calib.guardDistRear) : 0.45;
    return base * this.thresholds.guardFactor + this.thresholds.guardSlack;
  }

  /** Feed one frame; returns any punches that completed on this frame. */
  update(ff: FrameFeatures): PunchEvent[] {
    const out: PunchEvent[] = [];
    for (const role of ['lead', 'rear'] as HandRole[]) {
      const ev = this.updateArm(role, ff);
      if (ev) out.push(ev);
    }
    return out;
  }

  private sample(arm: ArmFeatures, other: ArmFeatures, ff: FrameFeatures): Sample {
    const er = {
      x: ((arm.elbow.x - ff.shoulderMid.x) * ff.leftSign) / ff.sw,
      y: (arm.elbow.y - arm.shoulder.y) / ff.sw,
      z: (arm.elbow.z - ff.shoulderMid.z) / ff.sw,
    };
    return {
      t: ff.t,
      rel: arm.rel,
      elbowRel: er,
      elbowAngle: arm.elbowAngle,
      ext: arm.ext,
      guardDist: arm.guardDist,
      otherGuardDist: other.guardDist,
      shoulderYaw: ff.shoulderYaw,
      hipYaw: ff.hipYaw,
      headPitch: ff.headPitch,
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
      const disp = dist3(s.rel, ref.rel);
      const prev = st.history[st.history.length - 2];
      const speed = prev ? dist3(s.rel, prev.rel) / Math.max(1, s.t - prev.t) * 1000 : 0;
      if (disp > START_DISP && speed > MIN_SPEED && ref.guardDist < gThr * 1.15) {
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
      if (disp < st.peakDisp * 0.8 || s.t - start.t > MAX_ACTIVE_MS) {
        if (st.peakDisp < MIN_PEAK_DISP || peak.t - start.t > MAX_ACTIVE_MS) { this.endArm(st, s.t); return null; }
        st.phase = 'returning';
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
      const ev = this.buildEvent(role, start, st.samples, st.peakIdx, back ? s.t - peak.t : null, chained, s.t, ff);
      this.endArm(st, chained ? s.t - 120 : s.t);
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
  }

  private buildEvent(
    role: HandRole, start: Sample, samples: Sample[], peakIdx: number,
    returnMs: number | null, chained: boolean, tEnd: number, ff: FrameFeatures,
  ): PunchEvent | null {
    const peak = samples[peakIdx];
    const features = trajectoryFeatures(start, samples, peak, role);
    const cls = classify(features, role, this.knn);
    // A hand dropping down and away is not a punch.
    const rs = ruleScores(features);
    if (features[2] < -0.5 && rs.straight < 0.3 && rs.upper < 0.3 && rs.hook < 0.3) return null;
    const target = peak.rel.y > BODY_TARGET_Y ? 'body' : 'head';
    const otherThr = this.guardThreshold(role === 'lead' ? 'rear' : 'lead');
    // The other hand must be home around the moment of impact (peak ± a little).
    const around = samples.filter((x) => x.t >= peak.t - 80 && x.t <= peak.t + 150);
    const downCount = around.filter((x) => x.otherGuardDist > otherThr).length;
    const otherHandUp = downCount < 2;
    const shoulderTurnDeg = ff.rotationVisible ? Math.abs(yawDiff(peak.shoulderYaw, start.shoulderYaw)) : null;
    const hipTurnDeg = ff.rotationVisible ? Math.abs(yawDiff(peak.hipYaw, start.hipYaw)) : null;
    const ev: PunchEvent = {
      kind: 'punch',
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
      verdict: { status: 'clean' },
    };
    ev.verdict = judgePunch(ev, {
      thresholds: this.thresholds,
      stance: this.stance,
      chained,
      chinUp: this.calib ? peak.headPitch < this.calib.headPitch - 0.12 : false,
    });
    return ev;
  }
}

/** Punch "reach" from the start point; upward travel counts extra so uppercuts peak at the top, not the dip. */
function reach(s: Sample, start: Sample) {
  return dist3(s.rel, start.rel) + 0.6 * Math.max(0, start.rel.y - s.rel.y);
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

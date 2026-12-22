// Calibration flow logic: framing -> guard hold (3 s) -> 5 of each punch.
// Produces a CalibrationProfile with personal thresholds and kNN samples.
import { LM, dist } from './landmarks';
import type { FrameFeatures } from './features';
import type { CalibrationProfile, PoseFrame, PunchBase, PunchEvent, Stance, Vec3 } from './types';
import { STEP_BACK, tooTight, type QualityResult } from './frameQuality';
import { PUNCH_LABELS, sideName } from './punchDetector';

const plural = (s: string) => (s === 'cross' ? 'crosses' : `${s}s`);

export type CalibStep = 'framing' | 'guard' | 'punches' | 'done';

export interface CalibUi {
  step: CalibStep;
  prompt: string;
  /** 0..1 progress of the current step */
  progress: number;
  punch?: PunchBase;
  punchCount?: number;
  /** text the coach should say now (only set on transitions) */
  say?: string;
}

export const PUNCHES_PER_TYPE = 5;
const GUARD_HOLD_MS = 3000;
/** hands this close to the mouth are a guard (shoulder widths) */
const GUARD_UP = 1.1;
// Some box with the front hand low or far out. Asked for long enough, that is their guard: one hand up, the
// other no lower than this, and held still. It's saved a bit higher than it is, so a hand that sinks still shows.
const OWN_GUARD = 2, OWN_GUARD_SAVED = 1.3, OWN_GUARD_STILL = 0.35;
const FRAMING_HOLD_MS = 1500;
const SMALL_ROOM_MS = 12000;
const PUNCH_TYPE_TIMEOUT_MS = 25000;
// ...but not while they're still at it, until this:
const STILL_TRYING_MS = 6000, PUNCH_TYPE_MAX_MS = 60000;

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const medVec = (a: Vec3[]): Vec3 => ({ x: median(a.map((v) => v.x)), y: median(a.map((v) => v.y)), z: median(a.map((v) => v.z)) });

export function punchHand(p: PunchBase): 'lead' | 'rear' {
  return p === 'jab' || p === 'leadHook' || p === 'leadUppercut' ? 'lead' : 'rear';
}

export class CalibrationSession {
  step: CalibStep = 'framing';
  private since = 0;
  private guardFrames: { ff: FrameFeatures; frame: PoseFrame }[] = [];
  /** since when they've been standing too close; a small room has to do after a while */
  private tightSince = 0;
  /** since when a guard has been asked for, and after how long their own will do */
  private askedAt = 0;
  ownGuardAfterMs = 8000;
  private punchIdx = 0;
  private punchSince = 0;
  /** last punch with the right hand, taken or not */
  private triedAt = 0;
  samples: Record<string, number[][]> = {};
  partial: CalibrationProfile | null = null;

  constructor(private stance: Stance) {}

  get currentPunch(): PunchBase | undefined { return this.step === 'punches' ? PUNCH_LABELS[this.punchIdx] : undefined; }

  /** Call every frame. `ff` may be null when no pose. */
  update(t: number, frame: PoseFrame | null, ff: FrameFeatures | null, q: QualityResult): CalibUi {
    switch (this.step) {
      case 'framing': {
        // Head to hips is enough; feet only help the stance checks, so they're never required.
        if (q.torsoOk && tooTight(frame?.image, frame?.aspect) && t - (this.tightSince ||= t) < SMALL_ROOM_MS) {
          this.since = 0;
          return { step: 'framing', prompt: STEP_BACK, progress: 0 };
        }
        if (q.torsoOk) {
          if (!this.since) this.since = t;
          const p = (t - this.since) / FRAMING_HOLD_MS;
          if (p >= 1) { this.step = 'guard'; this.since = 0; return { step: 'guard', prompt: 'Take your guard and hold still', progress: 0, say: 'Good. Now take your guard and hold still.' }; }
          return { step: 'framing', prompt: 'Hold there…', progress: p };
        }
        this.since = 0;
        return { step: 'framing', prompt: q.message ?? 'Step back until you’re in, head to hips', progress: q.framing * 0.9 };
      }
      case 'guard': {
        this.askedAt ||= t;
        const l = ff?.lead.guardDist ?? 9, r = ff?.rear.guardDist ?? 9, seen = ff && frame && q.upperBodyOk;
        if (seen && ((l < GUARD_UP && r < GUARD_UP) || this.ownGuard(t, l, r))) {
          if (!this.since) this.since = t;
          this.guardFrames.push({ ff: ff!, frame: frame! });
          const p = (t - this.since) / GUARD_HOLD_MS;
          if (p >= 1) {
            this.partial = this.buildProfile();
            this.step = 'punches';
            this.punchSince = t;
            const first = PUNCH_LABELS[0];
            return { step: 'punches', prompt: `Throw ${PUNCHES_PER_TYPE} ${plural(sideName(first, this.stance))}`, progress: 0, punch: first, punchCount: 0, say: `${this.guardFrames.some((g) => Math.max(g.ff.lead.guardDist, g.ff.rear.guardDist) > GUARD_UP) ? 'Your hands are low, but I’ll go with your guard.' : 'Guard recorded.'} Now throw ${PUNCHES_PER_TYPE} ${plural(sideName(first, this.stance))}. Return to guard after each one.` };
          }
          return { step: 'guard', prompt: 'Hold your guard', progress: p };
        }
        this.since = 0; this.guardFrames = [];
        return { step: 'guard', prompt: q.issue !== 'ok' ? q.message ?? 'Hands up' : 'Hands up to your chin', progress: 0 };
      }
      case 'punches': {
        const label = PUNCH_LABELS[this.punchIdx];
        const n = this.samples[label]?.length ?? 0;
        if (n >= PUNCHES_PER_TYPE || (t - this.punchSince > PUNCH_TYPE_TIMEOUT_MS && t - this.triedAt > STILL_TRYING_MS) || t - this.punchSince > PUNCH_TYPE_MAX_MS) return this.nextPunch(t);
        return { step: 'punches', prompt: `${sideName(label, this.stance)} — ${n}/${PUNCHES_PER_TYPE}`, progress: n / PUNCHES_PER_TYPE, punch: label, punchCount: n };
      }
      default:
        return { step: 'done', prompt: 'Calibration complete', progress: 1 };
    }
  }

  private ownGuard(t: number, l: number, r: number) {
    if (t - this.askedAt < this.ownGuardAfterMs || Math.min(l, r) > GUARD_UP || Math.max(l, r) > OWN_GUARD) return false;
    const first = this.guardFrames[0]?.ff;
    return !first || (Math.abs(first.lead.guardDist - l) < OWN_GUARD_STILL && Math.abs(first.rear.guardDist - r) < OWN_GUARD_STILL);
  }

  /** Feed detected punches while in the punch step. Returns true if accepted. */
  addPunch(ev: PunchEvent): boolean {
    if (this.step !== 'punches') return false;
    const label = PUNCH_LABELS[this.punchIdx];
    if (ev.hand !== punchHand(label)) return false;
    this.triedAt = ev.tPeak;
    // Reject punches the rules confidently read as a different punch, but keep ambiguous ones. (Letting
    // repeated sure misreads in was tried: it made naming slightly worse. PersonalModel learns from them.)
    if (ev.base !== label && ev.base !== 'unclear' && ev.confidence >= 0.8) return false;
    (this.samples[label] ??= []).push(ev.features);
    return true;
  }

  private nextPunch(t: number): CalibUi {
    this.punchIdx++;
    this.punchSince = t;
    if (this.punchIdx >= PUNCH_LABELS.length) {
      this.step = 'done';
      return { step: 'done', prompt: 'Calibration complete', progress: 1, say: this.doneLine() };
    }
    const label = PUNCH_LABELS[this.punchIdx];
    return { step: 'punches', prompt: `Throw ${PUNCHES_PER_TYPE} ${plural(sideName(label, this.stance))}`, progress: 0, punch: label, punchCount: 0, say: `${PUNCHES_PER_TYPE} ${plural(sideName(label, this.stance))}.` };
  }

  /** Honest about what it didn't get to see. */
  private doneLine(): string {
    const few = PUNCH_LABELS.filter((l) => (this.samples[l]?.length ?? 0) < 2).map((l) => plural(sideName(l, this.stance)));
    if (!few.length) return 'Calibration complete. Nice work.';
    if (few.length > 2) return 'Calibration saved, but I couldn’t see most of your punches well. Try again with more light, a bit further back.';
    return `Calibration saved. I didn’t see enough of your ${few.join(' and ')}, so those are read the general way.`;
  }

  skipPunchType(t: number) { if (this.step === 'punches') return this.nextPunch(t); return null; }

  buildProfile(): CalibrationProfile {
    const fr = this.guardFrames;
    const sw = median(fr.map(({ frame }) => dist(frame.world[LM.leftShoulder], frame.world[LM.rightShoulder])));
    const arm = median(
      fr.flatMap(({ frame }) => {
        const w = frame.world;
        return [
          dist(w[LM.leftShoulder], w[LM.leftElbow]) + dist(w[LM.leftElbow], w[LM.leftWrist]),
          dist(w[LM.rightShoulder], w[LM.rightElbow]) + dist(w[LM.rightElbow], w[LM.rightWrist]),
        ];
      }),
    );
    return {
      version: 1,
      createdAt: Date.now(),
      stance: this.stance,
      shoulderWidth: sw || 0.35,
      armLength: arm || 0.55,
      guardDistLead: Math.min(OWN_GUARD_SAVED, median(fr.map((f) => f.ff.lead.guardDist))) || 0.55,
      guardDistRear: Math.min(OWN_GUARD_SAVED, median(fr.map((f) => f.ff.rear.guardDist))) || 0.55,
      headNeutral: medVec(fr.map((f) => f.ff.headRel)),
      headHipNeutral: medVec(fr.map((f) => f.ff.headHip)),
      headPitch: median(fr.map((f) => f.ff.headPitch)),
      footRatio: median(fr.filter((f) => f.ff.feetVisible).map((f) => f.ff.footRatio)) || 1.1,
      samples: {},
    };
  }

  result(): CalibrationProfile | null {
    if (!this.partial) return null;
    return { ...this.partial, samples: this.samples };
  }
}

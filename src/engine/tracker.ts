// Orchestrates all engine modules for one frame. Framework-free.
import { BodyScale, computeFeatures, type FrameFeatures } from './features';
import { assessFrame, handsAboveHead, QualityFilter, type QualityResult } from './frameQuality';
import { checkForm, FormFilter, type FormState } from './formChecks';
import { GestureTracker, type GestureEvent, type GestureState } from './gestures';
import { HeadMovementDetector } from './headMovement';
import { NoiseMeter } from './noiseMeter';
import { PunchDetector } from './punchDetector';
import type { PersonalModel } from './personalModel';
import { SamePerson } from './samePerson';
import { PoseSmoother } from './smoothing';
import type { CalibrationProfile, HeadMoveEvent, PoseFrame, PunchEvent, Stance, Thresholds } from './types';
import { DEFAULT_THRESHOLDS } from './types';

export interface TrackerOutput {
  t: number;
  frame: PoseFrame | null;
  quality: QualityResult;
  ff: FrameFeatures | null;
  form: FormState | null;
  punches: PunchEvent[];
  /** provisional punch events at the moment of impact (same ids as the later final events) */
  impacts: PunchEvent[];
  head: HeadMoveEvent | null;
  gestures: GestureEvent[];
  gesture: GestureState;
  /** fires once when the guard has been down (outside punches) for > 400 ms */
  guardDropped: boolean;
}

export interface TrackerOptions {
  stance: Stance;
  calib: CalibrationProfile | null;
  thresholds?: Thresholds;
  needFullBody?: boolean;
  /** disable punch/head detection, e.g. during conditioning */
  boxing?: boolean;
}

const GUARD_DROP_MS = 400;

export class Tracker {
  punch: PunchDetector;
  head: HeadMovementDetector;
  gestures = new GestureTracker();
  smoother = new PoseSmoother();
  noise = new NoiseMeter();
  thresholds: Thresholds;
  private body = new BodyScale();
  private who = new SamePerson();
  private qualityFilter = new QualityFilter();
  private formFilter = new FormFilter();
  private lastPresent = -Infinity;
  private guardDownSince = 0;
  private guardUpSince = 0;
  private guardDropFired = false;

  constructor(public opts: TrackerOptions) {
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds ?? {}) };
    this.punch = new PunchDetector(opts.calib, this.thresholds, opts.stance);
    this.head = new HeadMovementDetector();
  }

  setCalibration(c: CalibrationProfile | null) {
    this.opts.calib = c;
    this.punch.setCalibration(c);
    this.head = new HeadMovementDetector();
  }

  /** Let this person's own model correct recognition (null = off). It then watches every frame. */
  setPersonal(m: PersonalModel | null) { this.personal = m; this.punch.adjuster = m; }
  private personal: PersonalModel | null = null;

  setThresholds(t: Partial<Thresholds>) {
    this.thresholds = { ...this.thresholds, ...t };
    this.punch.thresholds = this.thresholds;
  }

  process(rawFrame: PoseFrame | null, t: number, brightness?: number): TrackerOutput {
    // Somebody walking through the picture isn't you (exercises on the floor move too differently to tell).
    if (rawFrame && this.opts.boxing !== false) {
      const who = this.who.check(rawFrame);
      if (who === 'skip') rawFrame = null;
      else if (who === 'new') { this.punch.reset(); this.smoother.reset(); this.head.reset(); }
    }
    // Smooth landmark jitter before anything reads it (the skeleton drawn also uses this).
    this.noise.update(rawFrame);
    this.punch.strictness = this.noise.strictness;
    this.smoother.boxing = this.opts.boxing !== false;
    const frame = rawFrame ? this.smoother.apply(rawFrame) : null;
    if (!rawFrame) this.smoother.miss(t);
    const quality = this.qualityFilter.update(assessFrame(frame?.image ?? null, !!this.opts.needFullBody, brightness), t);
    const present = quality.upperBodyOk;
    let ff: FrameFeatures | null = null, form: FormState | null = null;
    let punches: PunchEvent[] = [], impacts: PunchEvent[] = [], head: HeadMoveEvent | null = null, guardDropped = false;

    // A slip or a turned head can hide the nose or a shoulder for a moment, often mid-punch: keep
    // following someone who was properly in shot just now, as long as a body is still there.
    if (present) this.lastPresent = t;
    const follow = present || (quality.personOk && t - this.lastPresent < 600);
    if (frame && follow) {
      ff = computeFeatures(frame, this.opts.stance, this.opts.calib ?? this.body.update(frame));
      if (ff) {
        const boxing = this.opts.boxing !== false, side = this.smoother.crossing;
        ff.crossed = side === null ? null : (side === 0) === (this.opts.stance !== 'southpaw') ? 'lead' : 'rear';
        if (boxing) { punches = this.punch.update(ff); impacts = this.punch.impacts; }
        form = this.formFilter.update(checkForm(ff, this.opts.calib, this.thresholds, {
          punching: { lead: this.punch.isActive('lead'), rear: this.punch.isActive('rear') },
        }), t);
        // Throwing a cross moves the head too, so then it takes more to be a slip.
        if (boxing) head = this.head.update(frame, ff.headHip.z, { punching: this.punch.isActive('lead') || this.punch.isActive('rear') });
        // One steady stretch of hands down = one drop. Brief flickers neither start nor end it.
        if (boxing && !form.guardUp) {
          this.guardUpSince = 0;
          if (!this.guardDownSince) this.guardDownSince = t;
          if (!this.guardDropFired && t - this.guardDownSince > GUARD_DROP_MS) { guardDropped = true; this.guardDropFired = true; }
        } else {
          if (!this.guardUpSince) this.guardUpSince = t;
          if (!boxing || t - this.guardUpSince > (this.guardDropFired ? 300 : 80)) { this.guardDownSince = 0; this.guardDropFired = false; }
        }
      }
    }
    // On the floor or side-on (push-ups, planks) the face and far shoulder are often hidden;
    // that used to auto-pause the set.
    const there = present || (this.opts.boxing === false && quality.personOk);
    if (this.opts.boxing !== false) this.personal?.observe(rawFrame, t, punches);
    const g = this.gestures.update({ t, present: there, handsUp: handsAboveHead(frame?.image ?? null), guardUp: !!form?.guardUp });
    return { t, frame, quality, ff, form, punches, impacts, head, gestures: g.events, gesture: g.state, guardDropped };
  }
}

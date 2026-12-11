// Orchestrates all engine modules for one frame. Framework-free.
import { computeFeatures, type FrameFeatures } from './features';
import { assessFrame, handsAboveHead, type QualityResult } from './frameQuality';
import { checkForm, type FormState } from './formChecks';
import { GestureTracker, type GestureEvent, type GestureState } from './gestures';
import { HeadMovementDetector } from './headMovement';
import { PunchDetector } from './punchDetector';
import type { CalibrationProfile, HeadMoveEvent, PoseFrame, PunchEvent, Stance, Thresholds } from './types';
import { DEFAULT_THRESHOLDS } from './types';

export interface TrackerOutput {
  t: number;
  frame: PoseFrame | null;
  quality: QualityResult;
  ff: FrameFeatures | null;
  form: FormState | null;
  punches: PunchEvent[];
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

export class Tracker {
  punch: PunchDetector;
  head: HeadMovementDetector;
  gestures = new GestureTracker();
  thresholds: Thresholds;
  private guardDownSince = 0;
  private guardDropFired = false;

  constructor(public opts: TrackerOptions) {
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds ?? {}) };
    this.punch = new PunchDetector(opts.calib, this.thresholds, opts.stance);
    this.head = new HeadMovementDetector(opts.calib?.headHipNeutral);
  }

  setCalibration(c: CalibrationProfile | null) {
    this.opts.calib = c;
    this.punch.setCalibration(c);
    this.head = new HeadMovementDetector(c?.headHipNeutral);
  }

  setThresholds(t: Partial<Thresholds>) {
    this.thresholds = { ...this.thresholds, ...t };
    this.punch.thresholds = this.thresholds;
  }

  process(frame: PoseFrame | null, t: number, brightness?: number): TrackerOutput {
    const quality = assessFrame(frame?.image ?? null, !!this.opts.needFullBody, brightness);
    const present = quality.upperBodyOk;
    let ff: FrameFeatures | null = null, form: FormState | null = null;
    let punches: PunchEvent[] = [], head: HeadMoveEvent | null = null, guardDropped = false;

    if (frame && present) {
      ff = computeFeatures(frame, this.opts.stance, this.opts.calib);
      if (ff) {
        const boxing = this.opts.boxing !== false;
        if (boxing) punches = this.punch.update(ff);
        form = checkForm(ff, this.opts.calib, this.thresholds, {
          punching: { lead: this.punch.isActive('lead'), rear: this.punch.isActive('rear') },
        });
        if (boxing) head = this.head.update(ff, form.guardUp);
        if (boxing && !form.guardUp) {
          if (!this.guardDownSince) this.guardDownSince = t;
          if (!this.guardDropFired && t - this.guardDownSince > 400) { guardDropped = true; this.guardDropFired = true; }
        } else { this.guardDownSince = 0; this.guardDropFired = false; }
      }
    }
    const g = this.gestures.update({ t, present, handsUp: handsAboveHead(frame?.image ?? null), guardUp: !!form?.guardUp });
    return { t, frame, quality, ff, form, punches, head, gestures: g.events, gesture: g.state, guardDropped };
  }
}

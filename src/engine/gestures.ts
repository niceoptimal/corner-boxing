// Hands-free controls: "I'm gassed" (hands above head ~2s), auto-pause (out of frame > 3s),
// resume (back in frame + guard held 2s). Exposes progress 0..1 for countdown rings.

export interface GestureInput { t: number; present: boolean; handsUp: boolean; guardUp: boolean }
export type GestureEvent = 'gassed' | 'pause' | 'resume';
export interface GestureState { paused: boolean; gassedProgress: number; resumeProgress: number; awayProgress: number }

export const GASSED_HOLD_MS = 2000;
export const AWAY_MS = 3000;
export const RESUME_HOLD_MS = 2000;

/** Single bad frames (a blurred wrist, a dropped pose) must not restart a 2 s hold. */
export const GRACE_MS = 250;

export class GestureTracker {
  paused = false;
  private lastT = -Infinity;
  private handsLost = 0; private guardLost = 0; private backSince: number | null = null;
  /** hands must come down before they can signal again */
  private handsArmed = true;
  private handsSince: number | null = null;
  private awaySince: number | null = null;
  private guardSince: number | null = null;
  private gassedFiredAt = -Infinity;
  enabled = { gassed: true, autoPause: true };

  update(i: GestureInput): { events: GestureEvent[]; state: GestureState } {
    const events: GestureEvent[] = [];
    let gassedProgress = 0, resumeProgress = 0, awayProgress = 0;
    // The app was in the background or the camera stalled: holds don't continue through that.
    if (i.t - this.lastT > 1000 || i.t < this.lastT) { this.handsSince = this.guardSince = this.backSince = null; if (this.awaySince !== null) this.awaySince = i.t; }
    this.lastT = i.t;

    const handsUp = i.present && i.handsUp;
    if (handsUp) this.handsLost = i.t;
    else if (i.t - this.handsLost > GRACE_MS) this.handsArmed = true;
    const holding = handsUp || (this.handsSince !== null && i.t - this.handsLost <= GRACE_MS);
    if (this.enabled.gassed && holding && !this.paused && this.handsArmed) {
      if (this.handsSince === null) this.handsSince = i.t;
      gassedProgress = Math.min(1, (i.t - this.handsSince) / GASSED_HOLD_MS);
      if (gassedProgress >= 1 && i.t - this.gassedFiredAt > 4000) {
        events.push('gassed');
        this.gassedFiredAt = i.t;
        this.handsSince = null;
        this.handsArmed = false;
      }
    } else this.handsSince = null;

    if (this.enabled.autoPause) {
      if (!this.paused) {
        // A ghost detection for a frame or two doesn't mean you're back.
        if (i.present) { if (this.backSince === null) this.backSince = i.t; } else this.backSince = null;
        if (!i.present || (this.awaySince !== null && i.t - this.backSince! < GRACE_MS)) {
          if (this.awaySince === null) this.awaySince = i.t;
          awayProgress = Math.min(1, (i.t - this.awaySince) / AWAY_MS);
          if (i.t - this.awaySince >= AWAY_MS) { this.paused = true; events.push('pause'); this.awaySince = null; }
        } else this.awaySince = null;
      } else if ((i.present && i.guardUp) || (this.guardSince !== null && i.t - this.guardLost <= GRACE_MS)) {
        if (i.present && i.guardUp) this.guardLost = i.t;
        if (this.guardSince === null) this.guardSince = i.t;
        resumeProgress = Math.min(1, (i.t - this.guardSince) / RESUME_HOLD_MS);
        if (resumeProgress >= 1) { this.paused = false; this.guardSince = null; events.push('resume'); }
      } else this.guardSince = null;
    }
    return { events, state: { paused: this.paused, gassedProgress, resumeProgress, awayProgress } };
  }

  /** Manual pause/resume from the UI. */
  setPaused(p: boolean) { this.paused = p; this.guardSince = null; this.awaySince = null; this.handsSince = null; this.backSince = null; }
}

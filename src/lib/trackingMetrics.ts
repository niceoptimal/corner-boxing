// Honest, measured numbers about the live tracking pipeline. Written by the pose loop,
// readable from anywhere (debug readout, Tracking Check, the pad screen's quality governor).
import type { ModelVariant } from './pose';

export interface TrackingMetrics {
  /** a pose loop is running right now */
  active: boolean;
  /** simulated camera (?sim): no real inference, so inferMs is 0 */
  simulated: boolean;
  /** pose results per second */
  fps: number;
  /** frames per second the camera actually delivers (0 = unknown) */
  cameraFps: number;
  /** time inside MediaPipe per frame, ms (smoothed) */
  inferMs: number;
  /** camera frame stamp → result back on the main thread, ms (smoothed). The stamp is the capture
   * time if the browser reports it, otherwise the moment the frame reached the page. */
  latencyMs: number;
  /** what the stamp above is based on */
  stampSource: 'capture' | 'arrival';
  /** where inference runs */
  thread: 'worker' | 'main' | 'none';
  delegate: 'GPU' | 'CPU' | '?';
  variant: ModelVariant | '?';
  /** how frames travel to the tracker */
  transfer: 'videoframe' | 'bitmap' | 'direct' | '?';
  /** camera frames skipped because the tracker was still busy with the previous one */
  skipped: number;
  /** times the tracker had to be restarted or downgraded since the app opened */
  restarts: number;
  /** last restart/downgrade reason, if any */
  lastProblem: string;
  /** pad-holder picture: quality step (0 = best) and drawn frames per second */
  botLevel: number;
  botFps: number;
}

const m: TrackingMetrics = {
  active: false, simulated: false, fps: 0, cameraFps: 0, inferMs: 0, latencyMs: 0, stampSource: 'arrival',
  thread: 'none', delegate: '?', variant: '?', transfer: '?', skipped: 0, restarts: 0, lastProblem: '', botLevel: 0, botFps: 0,
};

/** A snapshot of the current numbers. */
export const getTrackingMetrics = (): TrackingMetrics => ({ ...m });
/** Live object, for per-frame readers that must not allocate. Do not modify. */
export const liveMetrics: Readonly<TrackingMetrics> = m;
export function setMetrics(p: Partial<TrackingMetrics>) { Object.assign(m, p); }

/** One short line, e.g. "29.8 fps · 14 ms · 41 ms behind camera · worker GPU". */
export function metricsLine(x: Readonly<TrackingMetrics> = m): string {
  if (!x.active) return 'tracking off';
  if (x.simulated) return `${x.fps.toFixed(1)} fps · simulated camera`;
  return `${x.fps.toFixed(1)} fps (camera ${x.cameraFps.toFixed(0)}) · infer ${x.inferMs.toFixed(0)} ms · ${x.latencyMs.toFixed(0)} ms from ${x.stampSource} · ${x.thread} ${x.delegate}`;
}

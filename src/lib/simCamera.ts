// Simulated camera for testing without a camera (open the app with ?sim).
// Feeds the synthetic boxer (engine/synthPose) through the real tracker pipeline.
// ?sim&lag=80 delivers each frame 80 ms after it was "captured", like a real tracker does.
// ?sim&sloppy boxes with mistakes (late hands, the other hand dropping), to try the mistake review.
import { guardPose, headMoveSequence, holdSequence, punchSequence, type PunchKind } from '../engine/synthPose';
import type { PoseFrame } from '../engine/types';
import { setMetrics } from './trackingMetrics';

const query = () => new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
export const simEnabled = () => query().has('sim');

export class SimLoop {
  fps = 30;
  brightness = 120;
  /** there is no picture to line up with: show the body as it would be right now */
  get videoStamp() { return performance.now(); }
  private id = 0;
  private queue: PoseFrame[] = [];
  private n = 0;
  private sloppy = query().has('sloppy');
  private lag = Math.min(400, Number(query().get('lag')) || 0);
  constructor(private onFrame: (f: PoseFrame | null, t: number) => void) {}

  private refill() {
    const kinds: PunchKind[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
    const k = kinds[this.n++ % kinds.length];
    const seq = this.n % 7 === 0 ? headMoveSequence({ x: 0.16, y: 0.03, z: 0 }) : punchSequence(k, { seed: this.n, noise: 0.004, ...(this.sloppy && (this.n % 2 ? { backMs: 700 } : { dropOtherHand: true, holdMs: 250, backMs: 500 })) });
    this.queue.push(...seq, ...holdSequence(guardPose(), 600));
  }

  start() {
    setMetrics({ active: true, simulated: true, fps: 30, cameraFps: 30, inferMs: 0, latencyMs: this.lag, thread: 'none', delegate: '?', transfer: '?' });
    this.id = window.setInterval(() => {
      if (!this.queue.length) this.refill();
      const f = this.queue.shift()!;
      const t = performance.now();
      const give = () => { if (this.id) this.onFrame({ ...f, t }, t); };
      if (this.lag) setTimeout(give, this.lag); else give();
    }, 33);
  }
  stop() { clearInterval(this.id); this.id = 0; setMetrics({ active: false, simulated: false, fps: 0, cameraFps: 0 }); }
}

// Simulated camera for testing without a camera (open the app with ?sim).
// Feeds the synthetic boxer (engine/synthPose) through the real tracker pipeline.
import { guardPose, headMoveSequence, holdSequence, punchSequence, type PunchKind } from '../engine/synthPose';
import type { PoseFrame } from '../engine/types';

export const simEnabled = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('sim');

export class SimLoop {
  fps = 30;
  brightness = 120;
  private id = 0;
  private queue: PoseFrame[] = [];
  private n = 0;
  constructor(private onFrame: (f: PoseFrame | null, t: number) => void) {}

  private refill() {
    const kinds: PunchKind[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
    const k = kinds[this.n++ % kinds.length];
    const seq = this.n % 7 === 0 ? headMoveSequence({ x: 0.16, y: 0.03, z: 0 }) : punchSequence(k, { seed: this.n, noise: 0.004 });
    this.queue.push(...seq, ...holdSequence(guardPose(), 600));
  }

  start() {
    this.id = window.setInterval(() => {
      if (!this.queue.length) this.refill();
      const f = this.queue.shift()!;
      const t = performance.now();
      this.onFrame({ ...f, t }, t);
    }, 33);
  }
  stop() { clearInterval(this.id); }
}

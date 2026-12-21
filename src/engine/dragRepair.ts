// When a punch crosses the body it passes in front of the other fist, and for a moment the pose model
// can't tell the two apart: the resting hand gets pulled along with the punching one and looks like
// a second punch. While that lasts the resting hand is kept where it was.
import { LM } from './landmarks';
import { squareOn } from './turnRepair';
import type { Landmark, PoseFrame } from './types';

export const DRAG = {
  /** (all distances in shoulder widths, as seen in the picture) */
  near: 0.6, // the fists are this close: one can hide the other
  rest: 0.3, // the other hand moved less than this just before, so it wasn't punching itself
  fast: 0.4, // and the crossing one moved more
  pull: 0.12, // smaller shifts than this don't matter
  ms: 200, // longer than this and it's real
};
const LOOK_MS = 120;
const ARMS = [
  [LM.leftWrist, LM.leftElbow, LM.leftPinky, LM.leftIndex, LM.leftThumb, LM.leftShoulder],
  [LM.rightWrist, LM.rightElbow, LM.rightPinky, LM.rightIndex, LM.rightThumb, LM.rightShoulder],
];

export class DragRepair {
  private past: PoseFrame[] = [];
  private hold: { side: 0 | 1; from: PoseFrame; since: number } | null = null;
  reset() { this.past = []; this.hold = null; }

  apply(f: PoseFrame): PoseFrame {
    const im = f.image, a = f.aspect ?? 1;
    if (im.length < 33 || f.world.length < 33) return f;
    const span = im[LM.leftShoulder].x - im[LM.rightShoulder].x, w = Math.max(0.02, Math.hypot(span * a, im[LM.leftShoulder].y - im[LM.rightShoulder].y));
    const dist = (p: Landmark, q: Landmark) => Math.hypot((p.x - q.x) * a, p.y - q.y) / w;
    if (this.past.length && (f.t - this.past[this.past.length - 1].t > 200 || f.t < this.past[0].t)) this.reset();
    const square = squareOn(f, span);
    if (!square) this.hold = null;
    let out = f;
    if (this.hold) {
      const { side, from, since } = this.hold, held = this.keep(f, from, side), wr = ARMS[side][0], other = ARMS[1 - side][0];
      const apart = dist(im[other], held.image[wr]) > DRAG.near && dist(im[other], im[wr]) > DRAG.near;
      if (apart || f.t - since > DRAG.ms || dist(im[wr], held.image[wr]) < DRAG.pull) this.hold = null; else out = held;
    }
    const last = this.past[this.past.length - 1];
    if (!this.hold && last && square) {
      for (const side of [0, 1] as const) {
        const wr = ARMS[side][0], other = ARMS[1 - side][0], sign = (side ? 1 : -1) * Math.sign(span || 1);
        // the punching fist has come over to this side of the body
        if ((im[other].x - (im[LM.leftShoulder].x + im[LM.rightShoulder].x) / 2) * sign > 0.1 * Math.abs(span)) continue;
        const held = this.keep(f, last, side);
        if (dist(im[wr], held.image[wr]) < DRAG.pull) continue;
        if (Math.min(dist(im[other], held.image[wr]), dist(im[other], im[wr])) > DRAG.near) continue;
        if (this.travel(side, dist) > DRAG.rest || this.travel((1 - side) as 0 | 1, dist, f) < DRAG.fast) continue;
        this.hold = { side, from: last, since: f.t };
        out = held;
        break;
      }
    }
    this.past.push(out);
    while (out.t - this.past[0].t > LOOK_MS) this.past.shift();
    return out;
  }

  /** how far a hand has moved about its own shoulder lately (up to and including `now`, if given) */
  private travel(side: 0 | 1, dist: (p: Landmark, q: Landmark) => number, now?: PoseFrame): number {
    const [wr, , , , , sh] = ARMS[side], all = now ? [...this.past, now] : this.past;
    let far = 0;
    const end = all[all.length - 1];
    for (const p of all) far = Math.max(far, dist(rel(end.image[wr], end.image[sh]), rel(p.image[wr], p.image[sh])));
    return far;
  }

  /** `f` with one arm where it was in `from`, moved along with its shoulder */
  private keep(f: PoseFrame, from: PoseFrame, side: 0 | 1): PoseFrame {
    const image = f.image.slice(), world = f.world.slice(), ids = ARMS[side], sh = ids[5];
    for (let k = 0; k < 5; k++) {
      const i = ids[k];
      image[i] = shift(from.image[i], from.image[sh], f.image[sh], f.image[i].visibility);
      world[i] = shift(from.world[i], from.world[sh], f.world[sh], f.world[i].visibility);
    }
    return { ...f, image, world };
  }
}
const rel = (p: Landmark, o: Landmark): Landmark => ({ x: p.x - o.x, y: p.y - o.y, z: p.z - o.z });
const shift = (p: Landmark, was: Landmark, now: Landmark, visibility: number | undefined): Landmark => ({ x: p.x - was.x + now.x, y: p.y - was.y + now.y, z: p.z - was.z + now.z, visibility });

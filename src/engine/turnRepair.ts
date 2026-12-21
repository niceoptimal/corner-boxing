// Undoes the pose model's most damaging mistake. When an arm swings across the body (a hook, a
// cross seen from the front) the model often believes for one to six frames that the person has
// turned round: left and right swap everywhere, and depth flips with them. Read as it is, both
// hands jump, and one punch looks like two on the wrong hands.
//
// Nobody turns their back and returns within a third of a second, so while it lasts:
//  - the body stays as it was last seen, moved along with the picture;
//  - the hand that wasn't punching stays where it was (it's hidden behind the other arm anyway);
//  - the punching arm gets the elbow on its own side and the fist that has crossed over.
import { LM } from './landmarks';
import type { Landmark, PoseFrame } from './types';

/** Shoulder line in the picture against its usual width: 1 = facing us, 0 = side-on, below 0 = back to us. */
const START = 0.1, OVER = 0.6;
/** Longer than this and they really did turn round. */
const MAX_MS = 380;
/** The shoulder line can't get from normal to reversed slower than this without it being a real turn. */
const SUDDEN_MS = 150;
const LEFT = [LM.leftShoulder, LM.leftElbow, LM.leftWrist, LM.leftPinky, LM.leftIndex, LM.leftThumb];
const RIGHT = [LM.rightShoulder, LM.rightElbow, LM.rightWrist, LM.rightPinky, LM.rightIndex, LM.rightThumb];
const HANDS = 2; // index in the lists above from which on it's the hand

/** Upright and square enough to the camera for left and right to mean something in the picture. The
 * shoulder line (`width`, in picture widths) is compared with the length of the torso. */
export function squareOn(f: PoseFrame, width: number): boolean {
  const im = f.image, a = f.aspect ?? 1, ls = im[LM.leftShoulder], rs = im[LM.rightShoulder], lh = im[LM.leftHip], rh = im[LM.rightHip];
  const dx = Math.abs(ls.x + rs.x - lh.x - rh.x) * a / 2, dy = (lh.y + rh.y - ls.y - rs.y) / 2;
  return dy > dx && Math.abs(width) * a > SQUARE * dy;
}
const SQUARE = 0.4;

export class TurnRepair {
  private width = 0;
  /** the last frame that made sense, after repair of nothing else */
  private good: PoseFrame | null = null;
  private since = 0;
  /** they did turn round: leave it alone until they face us again */
  private turned = false;
  private side: 0 | 1 = 0;
  /** the arm being rebuilt in this frame (0 = left), or null: its jump is real, however fast */
  active: 0 | 1 | null = null;
  reset() { this.width = 0; this.good = null; this.active = null; this.since = 0; this.turned = false; }

  apply(f: PoseFrame): PoseFrame {
    const im = f.image;
    this.active = null;
    if (im.length < 33 || f.world.length < 33) return f;
    const dx = im[LM.leftShoulder].x - im[LM.rightShoulder].x, g = this.good;
    if (g && (f.t - g.t > MAX_MS + 100 || f.t < g.t)) { this.good = null; this.since = 0; }
    const r = this.width ? dx / this.width : dx > 0 ? 1 : -1;
    if (r > OVER) {
      const was = this.since;
      this.turned = false; this.since = 0;
      this.width = this.width ? this.width + (dx - this.width) * 0.06 : dx;
      if (was) this.active = this.side; // first frame back: the fist is still where the punch took it
      this.good = f;
      return f;
    }
    if (this.turned || !g) return f;
    if (!this.since) {
      if (!squareOn(f, this.width)) return f;
      if (r > START) return f; // side-on: fine as it is
      if (f.t - g.t > SUDDEN_MS) { this.turned = true; return f; }
      this.since = f.t;
      this.side = this.punching(g);
    }
    if (f.t - this.since > MAX_MS) { this.turned = true; this.since = 0; return f; }
    this.active = this.side;
    return this.rebuild(g, f, r);
  }

  /** Which arm is on its way: the fist that has already come in further towards the middle. 0 = left. */
  private punching(g: PoseFrame): 0 | 1 {
    const im = g.image;
    return im[LM.leftShoulder].x - im[LM.leftWrist].x >= im[LM.rightWrist].x - im[LM.rightShoulder].x ? 0 : 1;
  }

  private rebuild(g: PoseFrame, f: PoseFrame, r: number): PoseFrame {
    const back = r < 0;
    const mid = (p: PoseFrame, k: 'x' | 'y') => (p.image[LM.leftShoulder][k] + p.image[LM.rightShoulder][k]) / 2;
    const ox = mid(f, 'x') - mid(g, 'x'), oy = mid(f, 'y') - mid(g, 'y');
    const image: Landmark[] = g.image.map((p, i) => ({ x: p.x + ox, y: p.y + oy, z: p.z, visibility: f.image[i].visibility }));
    const world: Landmark[] = g.world.map((p, i) => ({ x: p.x, y: p.y, z: p.z, visibility: f.world[i].visibility }));
    // in the world everything hangs off the middle of the shoulders, whichever way they face
    const wm = (p: PoseFrame, k: 'x' | 'y' | 'z') => (p.world[LM.leftShoulder][k] + p.world[LM.rightShoulder][k]) / 2;
    const own = this.side ? RIGHT : LEFT, other = this.side ? LEFT : RIGHT;
    for (let k = 1; k < own.length; k++) {
      // the elbow carries the other side's name while they "face away"; the crossed fist doesn't
      const from = back && k < HANDS ? other[k] : own[k];
      image[own[k]] = { ...f.image[from] };
      const w = f.world[from];
      world[own[k]] = { x: w.x - wm(f, 'x') + wm(g, 'x'), y: w.y - wm(f, 'y') + wm(g, 'y'), z: (back ? -1 : 1) * (w.z - wm(f, 'z')) + wm(g, 'z'), visibility: w.visibility };
    }
    return { ...f, image, world };
  }
}

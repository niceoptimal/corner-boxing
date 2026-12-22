// Is this still the same person? The camera follows one body, and when somebody walks through the
// picture it can jump to them and back. That looks like a very fast punch. A whole body can't jump
// sideways or change size between two pictures, so such pictures are left out until the first
// person is back, or until it's clear that somebody else is training now.
import { LM } from './landmarks';
import type { PoseFrame } from './types';

interface Body { x: number; sy: number; hy: number; size: number; t: number }
/** in torso lengths: how far a whole body may move at once, and how much more per second */
const STEP = 0.3, PER_S = 4, MOST = 0.7;
const SIZE = 1.3;
/** after this long it's a new person */
const TAKEOVER_MS = 1500;
/** a picture this long ago says nothing about who is there now */
const STALE_MS = 2000;

function bodyOf(f: PoseFrame): Body | null {
  const p = f.image, a = f.aspect ?? 0.75, ls = p[LM.leftShoulder], rs = p[LM.rightShoulder], lh = p[LM.leftHip], rh = p[LM.rightHip];
  if (Math.min(ls.visibility ?? 1, rs.visibility ?? 1, lh.visibility ?? 1, rh.visibility ?? 1) < 0.5) return null;
  const sx = ((ls.x + rs.x) / 2) * a, sy = (ls.y + rs.y) / 2, hx = ((lh.x + rh.x) / 2) * a, hy = (lh.y + rh.y) / 2;
  const size = Math.hypot(sx - hx, sy - hy);
  return size > 0.05 ? { x: hx, sy, hy, size, t: f.t } : null;
}

export class SamePerson {
  private last: Body | null = null;
  private since = 0;
  reset() { this.last = null; this.since = 0; }

  /** 'skip': somebody else, leave this picture out. 'new': start over with whoever this is. */
  check(f: PoseFrame): 'same' | 'skip' | 'new' {
    const b = bodyOf(f);
    if (!b) return this.since ? 'skip' : 'same';
    const l = this.last;
    if (!l || b.t < l.t || (!this.since && b.t - l.t > STALE_MS)) { this.last = b; this.since = 0; return 'same'; }
    const room = Math.min(MOST, STEP + (PER_S * Math.max(0, b.t - l.t - 34)) / 1000) * l.size;
    // Leaning, ducking and slipping move the shoulders over the hips: only a jump of the hips counts.
    const jumped = Math.hypot(b.x - l.x, b.hy - l.hy) > room || (Math.max(b.size / l.size, l.size / b.size) > SIZE && Math.abs(b.hy - l.hy) + Math.abs(b.x - l.x) > room / 3);
    if (!jumped) { const back = this.since > 0; this.last = b; this.since = 0; return back ? 'new' : 'same'; }
    this.since ||= b.t;
    if (b.t - this.since < TAKEOVER_MS) return 'skip';
    this.last = b; this.since = 0;
    return 'new';
  }
}

// From recorded moments to counter replays: when exactly was it open, taken from the clip itself.
// One opponent per session, who remembers what he has already seen.
import { counterStory, seedOf, styleFor, type CounterInput, type CounterStory, type Fault } from '../../engine/counters';
import type { ClipFrame } from '../../three/counterTypes';
import { Clip, type P3 } from './clip';
import { awaySpan, handAway } from './measure';
import { groupKey, type MistakeKind, type Moment } from './moments';

const FAULT: Partial<Record<MistakeKind, Fault>> = {
  slowReturn: 'handLate', noReturn: 'handLate', otherHandDropped: 'otherHandDown', guardDrop: 'guardDown',
  chinUp: 'chinUp', headDown: 'headDown', tagged: 'hit', wrongDodge: 'hit', feint: 'feint',
};

/** All 33 landmarks from the 21 that are stored: the face sits on the nose, the fingers follow the forearm. */
export function fullPose(w: Record<number, P3>, v: Record<number, { v: number }>): ClipFrame['world'] {
  const out: ClipFrame['world'] = [];
  for (let i = 0; i < 33; i++) {
    const p = w[i];
    if (p) { out.push({ ...p, visibility: v[i].v }); continue; }
    if (i < 11) {
      const n = w[0], ear = w[i <= 3 ? 7 : 8], k = [0, 0.15, 0.25, 0.4, 0.15, 0.25, 0.4][i] ?? 0;
      out.push({ x: n.x + (ear.x - n.x) * k, y: n.y - 0.035, z: n.z + (ear.z - n.z) * k * 0.4, visibility: v[0].v });
    } else {
      const wr = i % 2 ? 15 : 16, a = w[wr], e = w[wr - 2];
      const k = 0.08 / (Math.hypot(a.x - e.x, a.y - e.y, a.z - e.z) || 1);
      out.push({ x: a.x + (a.x - e.x) * k, y: a.y + (a.y - e.y) * k, z: a.z + (a.z - e.z) * k, visibility: v[wr].v });
    }
  }
  return out;
}

export function clipFrames(c: Clip, zero = 0): ClipFrame[] {
  const out: ClipFrame[] = [];
  for (let i = 0; i < c.n; i++) { const t = c.time(i); out.push({ t: Math.round(t - zero), world: fullPose(c.world(t), c.image(t)) }); }
  return out;
}

type Window = Pick<CounterInput, 'fault' | 'hand' | 'base' | 'hitAt' | 'openFrom' | 'openTo'>;
/** The opening as the clip shows it. null = the clip doesn't show one, so nothing is made up. */
export function openWindow(m: Moment, c: Clip): Window | null {
  const fault = FAULT[m.kind], lim = m.m.handMax;
  if (!fault) return null;
  if (fault === 'handLate' || fault === 'otherHandDown') {
    if (!m.hand || !m.base || m.hit === undefined || !lim) return null;
    const r = handAway(c, m.hand, m.hit + (fault === 'handLate' ? 120 : 0), lim);
    // the punch itself isn't the mistake: a late hand only counts from when the punch has landed
    return r && { fault, hand: m.hand, base: m.base, hitAt: m.hit, openFrom: fault === 'handLate' ? Math.max(m.hit, r.from) : r.from, openTo: r.to };
  }
  if (fault === 'guardDown') return m.m.downMs ? { fault, hand: m.hand, openFrom: m.badFrom, openTo: m.badTo } : null;
  if (fault === 'hit') return { fault, openFrom: m.badFrom, openTo: m.badTo };
  const r = awaySpan(m, c);
  return r && { fault, base: fault === 'chinUp' ? m.base : undefined, hitAt: fault === 'chinUp' ? m.hit : undefined, openFrom: r.from, openTo: r.to };
}

/**
 * The stories for a whole session, in the order it happened: he learns, and he doesn't answer the
 * same way twice running. `again` (0, 1, 2…) asks for another version of one of them.
 */
export function sessionStories(all: Moment[], again: Record<number, number> = {}): Map<Moment, CounterStory> {
  const out = new Map<Moment, CounterStory>();
  const list = [...all].sort((a, b) => a.at - b.at);
  if (!list.length) return out;
  const style = styleFor(seedOf(list[0].sessionId ?? Math.floor(list[0].at / 60000)));
  let last: string | undefined;
  list.forEach((m) => {
    const c = m.dismissed ? null : Clip.read(m.clip);
    const w = c && openWindow(m, c);
    if (!c || !w) return;
    // what turned out not to be a mistake doesn't count as seen
    const gone = list.filter((x) => x.dismissed && x.at < m.at && groupKey(x) === groupKey(m)).length;
    const s = counterStory({ ...w, stance: m.stance, attack: m.attack, move: m.move, seed: seedOf(m.at, again[m.at] ?? 0), style, seenBefore: Math.max(0, (m.nth ?? 1) - 1 - gone), last });
    if (!s) return;
    last = s.key;
    const frames = clipFrames(c, w.openFrom);
    s.script.clip = frames;
    // not falling for it: you keep standing the way you stood before he moved
    s.fixedScript.clip = m.kind === 'feint' ? stillBefore(frames, -250) : frames;
    out.set(m, s);
  });
  return out;
}

/** Only what came before `t`; the scene lets him breathe and sway on from there. */
function stillBefore(f: ClipFrame[], t: number): ClipFrame[] {
  const n = f.findIndex((x) => x.t > t);
  return n < 0 ? f : f.slice(0, Math.max(3, n));
}

/** The examples he really punishes come first, the ones he lets go last; otherwise in the order they happened. */
export function tellingFirst(moments: Moment[], stories: Map<Moment, CounterStory>): Moment[] {
  const rank = (m: Moment) => { const x = stories.get(m)?.result; return x === 'clean' ? 0 : x === 'partial' ? 1 : x === 'late' ? 2 : 3; };
  return [...moments].sort((a, b) => rank(a) - rank(b) || a.at - b.at);
}

/** Can this kind of mistake have a counter at all? */
export const punishable = (k: MistakeKind) => k in FAULT;

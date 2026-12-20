// Numbers that are easier to take from the stored movement than to measure live. Pure.
import type { HandRole } from '../../engine/types';
import type { Clip, P3 } from './clip';
import type { Moment } from './moments';

function angleAt(w: Record<number, P3>, a: number, b: number, c: number): number {
  const u = [w[a].x - w[b].x, w[a].y - w[b].y, w[a].z - w[b].z], v = [w[c].x - w[b].x, w[c].y - w[b].y, w[c].z - w[b].z];
  const l = Math.hypot(...u) * Math.hypot(...v);
  return l < 1e-9 ? 180 : (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / l))) * 180) / Math.PI;
}

function peak(c: Clip, from: number, to: number, f: (t: number) => number | null): { v: number; at: number } | null {
  let best: { v: number; at: number } | null = null;
  for (let i = 0; i < c.n; i++) {
    const t = c.time(i);
    if (t < from || t > to) continue;
    const v = f(t);
    if (v !== null && (!best || v > best.v)) best = { v, at: t };
  }
  return best;
}

/** From when to when a hand was out of the guard around `at` (ms into the clip). null = it wasn't. */
export function handAway(c: Clip, role: HandRole, at: number, limitCm: number): { from: number; to: number; maxCm: number } | null {
  const down = (i: number) => { if (i < 0 || i >= c.n) return false; const v = c.handCm(role, c.time(i)); return v !== null && v > limitCm; };
  let i = c.frameAt(at);
  // the nearest frame where it is away, if not exactly here
  for (let d = 0; d < 8; d++) { if (down(i + d)) { i += d; break; } if (down(i - d)) { i -= d; break; } }
  if (!down(i)) return null;
  let a = i, b = i, maxCm = 0;
  // one odd frame in between doesn't end it
  while (down(a - 1) || down(a - 2)) a--;
  while (down(b + 1) || down(b + 2)) b++;
  for (let k = a; k <= b; k++) maxCm = Math.max(maxCm, c.handCm(role, c.time(k)) ?? 0);
  return { from: c.time(a), to: c.time(b), maxCm };
}

/** The same for the head: chin up or looking down (against the calibrated limit), or off its line after falling for a feint. */
export function awaySpan(m: Moment, c: Clip): { from: number; to: number } | null {
  let off: (i: number) => boolean;
  const { chinLim, headLim } = m.m;
  if (m.kind === 'chinUp' && chinLim !== undefined) off = (i) => { const w = c.world(c.time(i)); return w[0].y - (w[7].y + w[8].y) / 2 < chinLim; };
  else if (m.kind === 'headDown' && headLim !== undefined) off = (i) => { const w = c.world(c.time(i)); return w[0].y - (w[11].y + w[12].y) / 2 > headLim; };
  else if (m.kind === 'feint') {
    // where the head was before the fake, in the picture; a move counts from a sixth of a torso length
    const p0 = c.image(Math.max(0, m.badFrom - 300)), torso = Math.hypot(((p0[11].x + p0[12].x - p0[23].x - p0[24].x) / 2) * c.aspect, (p0[11].y + p0[12].y - p0[23].y - p0[24].y) / 2) || 0.2;
    off = (i) => { const p = c.image(c.time(i)); return Math.hypot((p[0].x - p0[0].x) * c.aspect, p[0].y - p0[0].y) / torso > 0.16; };
  } else return null;
  const ok = (i: number) => i >= 0 && i < c.n && off(i);
  const start = c.frameAt((m.badFrom + m.badTo) / 2);
  let i = -1;
  for (let d = 0; d < 12 && i < 0; d++) i = ok(start + d) ? start + d : ok(start - d) ? start - d : -1;
  if (i < 0) return null;
  let a = i, b = i;
  while (ok(a - 1) || ok(a - 2)) a--;
  while (ok(b + 1) || ok(b + 2)) b++;
  return { from: c.time(a), to: c.time(b) };
}

/** Adds measurements to `m.m`, and for reps finds the moment it goes wrong. A number that doesn't confirm the mistake is left out. */
export function measureClip(m: Moment, c: Clip) {
  const M = m.m;
  if (M.handMax && (m.kind === 'otherHandDropped' || m.kind === 'noReturn' || m.kind === 'guardDrop')) {
    const hands: HandRole[] = m.hand ? [m.hand] : ['lead', 'rear'];
    const r = hands.map((x) => handAway(c, x, (m.badFrom + m.badTo) / 2, M.handMax!)).filter((x) => x !== null);
    if (r.length < hands.length) {
      // The movement doesn't show it. If that hand was in plain view all along, the report was wrong (0); if not, it may be.
      const mid = (m.badFrom + m.badTo) / 2, seen = hands.every((x) => c.handCm(x, mid) !== null);
      m.confidence = Math.min(m.confidence, seen ? 0 : 0.6);
    }
    else {
      M.handCm = Math.round(Math.max(...r.map((x) => x.maxCm)));
      const from = Math.max(...r.map((x) => x.from)), to = Math.min(...r.map((x) => x.to));
      if (m.kind === 'guardDrop' && to > from) { m.badFrom = from; m.badTo = Math.max(to, from + 300); M.downMs = Math.round((to - from) / 10) * 10; }
    }
  }
  if (!m.exercise) return;
  const mark = (at: number) => { m.badFrom = Math.max(0, at - 250); m.badTo = Math.min(c.durationMs, at + 250); };
  const im = c.image(m.badTo), seen = (o: number) => im[11 + o].v + im[13 + o].v + im[23 + o].v + im[27 + o].v;
  const s = seen(0) >= seen(1) ? 0 : 1;
  const knees = (t: number) => { const w = c.world(t); return (angleAt(w, 23, 25, 27) + angleAt(w, 24, 26, 28)) / 2; };
  const { badFrom: a, badTo: b } = m;
  if (m.kind === 'shallow') {
    const r = peak(c, a, b, (t) => -(m.exercise === 'squat' ? knees(t) : angleAt(c.world(t), 11 + s, 13 + s, 15 + s)));
    if (r) { mark(r.at); M.angleMax = 100; if (-r.v > 100) M.angleDeg = Math.round(-r.v); }
  } else if (m.kind === 'leanForward') {
    const r = peak(c, a, b, (t) => {
      const w = c.world(t), d = (k: 'x' | 'y' | 'z') => (w[11][k] + w[12][k] - w[23][k] - w[24][k]) / 2;
      return (Math.atan2(Math.hypot(d('x'), d('z')), -d('y')) * 180) / Math.PI;
    });
    if (r) { mark(r.at); M.angleMax = 55; if (r.v > 55) M.angleDeg = Math.round(r.v); }
  } else if (m.kind === 'kneesIn') {
    const r = peak(c, a, b, (t) => { if (knees(t) > 115) return null; const p = c.image(t); return -Math.abs(p[25].x - p[26].x) / (Math.abs(p[27].x - p[28].x) || 1e-3); });
    if (r) { mark(r.at); M.ratioLimit = 0.7; if (-r.v < 0.7) M.ratio = Math.round(-r.v * 100) / 100; }
  } else if (m.kind === 'hipsSag' || m.kind === 'hipsHigh') {
    const sign = m.kind === 'hipsSag' ? 1 : -1, lim = m.exercise === 'plank' ? (sign > 0 ? 8 : 11) : sign > 0 ? 9 : 12;
    const r = peak(c, a, b, (t) => {
      const p = c.image(t), S = p[11 + s], H = p[23 + s], A = p[27 + s].v > 0.5 ? p[27 + s] : p[25 + s];
      const dx = A.x - S.x, dy = A.y - S.y, k = (dx * (H.y - S.y) - dy * (H.x - S.x)) / (dx * dx + dy * dy || 1);
      return sign * (dx >= 0 ? k : -k);
    });
    if (r) { mark(r.at); M.hipMax = lim; if (r.v * 100 > lim) M.hipPct = Math.round(r.v * 100); }
  }
}

/** A mistake needs the body part it's about to have been visible. Lowers the confidence when it wasn't. */
export function seenWell(m: Moment, c: Clip, parts: number[]): number {
  if (!parts.length) return m.confidence;
  let sum = 0, n = 0;
  for (let i = 0; i < c.n; i++) {
    const t = c.time(i);
    if (t < m.badFrom - 100 || t > m.badTo + 100) continue;
    const p = c.image(t);
    for (const j of parts) { sum += p[j]?.v ?? 0; n++; }
  }
  return n ? Math.min(m.confidence, 0.35 + (sum / n) * 0.75) : Math.min(m.confidence, 0.5);
}

// The numbers behind "You then and now". Pure.
import { cleanPct, emptyMetrics, mergeMetrics, type SessionMetrics } from '../../engine/metrics';
import type { PunchBase, Stance } from '../../engine/types';
import type { SessionRecord } from '../../data/db';
import type { Clip, P3 } from './clip';
import type { PunchSample } from './samples';

const DAY = 86_400_000;
/** Closer together than this it isn't "then" and "now" yet. */
export const APART_DAYS = 7;
const ORDER: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];

export interface Pair { base: PunchBase; then: PunchSample; now: PunchSample }
export function pairs(all: PunchSample[], stance: Stance): Pair[] {
  return ORDER.flatMap((base) => {
    const l = all.filter((x) => x.base === base && x.stance === stance).sort((a, b) => a.at - b.at);
    const then = l[0], now = l[l.length - 1];
    return then && now.at - then.at >= APART_DAYS * DAY ? [{ base, then, now }] : [];
  });
}
/** Nothing to compare yet: when there will be. null without any punches. */
export function readyFrom(all: PunchSample[], stance: Stance): number | null {
  const l = all.filter((x) => x.stance === stance);
  return l.length ? Math.min(...l.map((x) => x.at)) + APART_DAYS * DAY : null;
}

export interface Line { key: 'clean' | 'return' | 'hands'; then: number; now: number; better: boolean | null }
export interface Period { from: number; to: number; sessions: number }
const judged = (m: SessionMetrics) => Object.values(m.punches).reduce((n, p) => n + p.clean + p.flawed, 0);
/** Fewer judged punches than this say nothing. */
const ENOUGH = 40;

/** Your first two weeks against your last two (shorter while there's less than a month). `s` oldest first. */
export function numbers(s: SessionRecord[]): { then: Period; now: Period; lines: Line[] } | null {
  const l = s.filter((x) => judged(x.metrics) > 0);
  if (l.length < 2) return null;
  const a = l[0].date, b = l[l.length - 1].date;
  if (b - a < APART_DAYS * DAY) return null;
  const span = Math.min(14 * DAY, (b - a) / 2 - 1);
  const first = l.filter((x) => x.date <= a + span), last = l.filter((x) => x.date >= b - span);
  const sum = (q: SessionRecord[]) => q.reduce((m, x) => mergeMetrics(m, x.metrics), emptyMetrics());
  const A = sum(first), B = sum(last);
  if (judged(A) < ENOUGH || judged(B) < ENOUGH) return null;
  const lines: Line[] = [];
  const add = (key: Line['key'], then: number | null, now: number | null, lowerIsBetter: boolean, least: number) => {
    if (then === null || now === null) return;
    const d = lowerIsBetter ? then - now : now - then;
    lines.push({ key, then, now, better: Math.abs(d) < least ? null : d > 0 });
  };
  const all = (m: SessionMetrics) => cleanPct(Object.values(m.punches).reduce((q, p) => ({ total: q.total + p.total, clean: q.clean + p.clean, flawed: q.flawed + p.flawed, unclear: q.unclear + p.unclear }), { total: 0, clean: 0, flawed: 0, unclear: 0 }));
  const hands = (m: SessionMetrics) => Object.entries(m.flaws).reduce((n, [k, v]) => n + (k.endsWith(':otherHandDropped') ? v : 0), 0) / judged(m);
  const ret = (m: SessionMetrics) => (m.guardReturnN >= 20 ? m.guardReturnSumMs / m.guardReturnN : null);
  add('clean', all(A), all(B), false, 0.03);
  add('return', ret(A), ret(B), true, 30);
  add('hands', hands(A), hands(B), true, 0.02);
  return { then: { from: a, to: first[first.length - 1].date, sessions: first.length }, now: { from: last[0].date, to: b, sessions: last.length }, lines };
}

/** What changed between the two punches, in words. */
export function changes(p: Pair): { text: string; good: boolean | null }[] {
  const { then: a, now: b } = p, out: { text: string; good: boolean | null }[] = [];
  if (a.returnMs && b.returnMs) {
    const d = a.returnMs - b.returnMs, s = `${(Math.abs(d) / 1000).toFixed(2)} s`;
    out.push(Math.abs(d) < 40 ? { text: 'Your hand gets home just as fast.', good: null } : d > 0 ? { text: `Your hand gets home ${s} sooner.`, good: true } : { text: `Your hand gets home ${s} later.`, good: false });
  } else if (b.returnMs) out.push({ text: 'Your hand comes all the way home now. Back then it didn’t.', good: true });
  else if (a.returnMs) out.push({ text: 'Your hand doesn’t come all the way home any more.', good: false });
  if (p.base !== 'jab' && a.turnDeg !== undefined && b.turnDeg !== undefined) {
    const d = b.turnDeg - a.turnDeg;
    if (Math.abs(d) >= 6) out.push(d > 0 ? { text: `Your shoulders turn ${d}° more.`, good: true } : { text: `Your shoulders turn ${-d}° less.`, good: false });
  }
  return out;
}

/** Which way they faced at the start (radians), so both can be shown from the same side. */
export function facing(c: Clip): number {
  let x = 0, z = 0;
  for (let i = 0; i < 5; i++) { const w = c.world(Math.min(c.durationMs, i * 33)); if (w[11] && w[12]) { x += w[11].x - w[12].x; z += w[11].z - w[12].z; } }
  return Math.atan2(z, x);
}
export function turned(w: Record<number, P3>, by: number): Record<number, P3> {
  const c = Math.cos(by), s = Math.sin(by), out: Record<number, P3> = {};
  for (const k in w) { const p = w[k]; out[k] = { x: p.x * c - p.z * s, y: p.y, z: p.x * s + p.z * c }; }
  return out;
}

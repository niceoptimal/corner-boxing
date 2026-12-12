// Tracking Check: the app calls out punches at known times; this scores what the tracker read.
// Pure logic, shared by the in-app check and by tests that replay exported recordings.
import { PUNCH_LABELS } from './punchDetector';
import type { PunchBase, PunchEvent } from './types';

export interface Call { t: number; base: PunchBase }
export type CallResult = 'hit' | 'wrongType' | 'wrongHand' | 'miss';

export interface CheckScore {
  calls: { call: Call; result: CallResult; got?: PunchBase | 'unclear'; latencyMs?: number }[];
  hits: number;
  /** counted at all (right hand), whatever type it was read as */
  counted: number;
  /** punches read when nothing was called (or a second read of one punch) */
  falsePunches: number;
  /** 0..100: hits, minus a penalty for false punches */
  score: number;
  perType: Record<PunchBase, { calls: number; hits: number; counted: number }>;
}

/** Time allowed from the call to the punch landing. */
export const WINDOW_MS = 2000;
export const CALL_GAP_MS = 2800;
const HAND: Record<PunchBase, 'lead' | 'rear'> = {
  jab: 'lead', cross: 'rear', leadHook: 'lead', rearHook: 'rear', leadUppercut: 'lead', rearUppercut: 'rear',
};

/** 3 of each punch, shuffled, no punch twice in a row. */
export function makeCalls(start: number, rand: () => number, each = 3): Call[] {
  const bag: PunchBase[] = [];
  for (const p of PUNCH_LABELS) for (let i = 0; i < each; i++) bag.push(p);
  for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
  for (let i = 1; i < bag.length; i++) if (bag[i] === bag[i - 1]) {
    const j = bag.findIndex((b, k) => k > i && b !== bag[i] && bag[k - 1] !== b && bag[k + 1] !== bag[i]);
    if (j > 0) [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag.map((base, i) => ({ t: start + i * CALL_GAP_MS, base }));
}

export function scoreCheck(calls: Call[], events: PunchEvent[]): CheckScore {
  const used = new Set<PunchEvent>();
  const perType = Object.fromEntries(PUNCH_LABELS.map((p) => [p, { calls: 0, hits: 0, counted: 0 }])) as CheckScore['perType'];
  const out: CheckScore['calls'] = [];
  for (const call of calls) {
    perType[call.base].calls++;
    const inWin = events.filter((e) => !used.has(e) && e.tPeak >= call.t + 120 && e.tPeak <= call.t + WINDOW_MS);
    const right = inWin.find((e) => e.hand === HAND[call.base]);
    const ev = right ?? inWin[0];
    if (!ev) { out.push({ call, result: 'miss' }); continue; }
    used.add(ev);
    const result: CallResult = ev.hand !== HAND[call.base] ? 'wrongHand' : ev.base === call.base ? 'hit' : 'wrongType';
    if (result === 'hit') perType[call.base].hits++;
    if (result !== 'wrongHand') perType[call.base].counted++;
    out.push({ call, result, got: ev.base, latencyMs: ev.tPeak - call.t });
  }
  const falsePunches = events.filter((e) => !used.has(e) && e.tPeak >= (calls[0]?.t ?? 0)).length;
  const hits = out.filter((c) => c.result === 'hit').length;
  const counted = out.filter((c) => c.result === 'hit' || c.result === 'wrongType').length;
  const n = Math.max(1, calls.length);
  const score = Math.max(0, Math.round(((hits + 0.5 * (counted - hits)) / n) * 100 - falsePunches * 4));
  return { calls: out, hits, counted, falsePunches, score, perType };
}

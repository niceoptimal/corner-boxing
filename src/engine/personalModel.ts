// Learns how ONE person punches, while they train, on top of the general stroke model.
//
// Only RECOGNITION adapts ("was that a punch, and which one?"). Grading standards (guard, return
// time, shoulder turn) live in Thresholds/judgePunch and nothing here can touch them.
//
// Three parts, each bounded:
//  1. noise  how much the landmarks shake right now → how sure the detector must be. No labels
//            needed, forgotten when the session ends, can only make the detector stricter.
//  2. type   a small correction to straight / hook / uppercut per hand, from labelled punches.
//  3. count  a small correction to punch / not a punch, so this person's kind of punch isn't missed.
//
// Labels come from outside the detector only: calibration, the tracking check, pads (the call is
// known) and the "that wasn't a mistake" button. What the detector thinks it saw is never a label.
// People also throw the wrong punch, so a pad call the detector disagrees with counts for little
// and only matters if the person's calls differ from each other consistently.
//
// Every correction starts from the general model's own (stored) answer, is kept close to zero, and
// is adopted only if it does better on labelled punches it was not trained on and no worse on a
// built-in set of ordinary punches and near-punches. Otherwise the previous version stays.
import type { HandRole, PoseFrame, PunchBase, PunchEvent, Stance } from './types';
import { clamp } from './landmarks';
import { REF_MEAN, REF_NOT, REF_PUNCH, REF_STD } from './personalRef';

export type LabelSource = 'calibration' | 'check' | 'correction' | 'drill';
/** What the detector asks for. Both return log-odds shifts, so 0 = the general model's answer. */
export interface StrokeAdjuster {
  acceptShift(role: HandRole, f: ArrayLike<number>): number;
  /** adds to out[0..2] = straight, hook, uppercut */
  typeShift(role: HandRole, f: ArrayLike<number>, out: Float64Array): void;
  /** a stroke that looked a bit like a punch but was turned down */
  rejected(role: HandRole, t: number, f: ArrayLike<number>, probs: ArrayLike<number>): void;
}

const N = 11, D = N + 1; // stored punch features + bias
const KIND: Record<PunchBase, number> = { jab: 0, cross: 0, leadHook: 1, rearHook: 1, leadUppercut: 2, rearUppercut: 2 };
const HAND: Record<PunchBase, HandRole> = { jab: 'lead', cross: 'rear', leadHook: 'lead', rearHook: 'rear', leadUppercut: 'lead', rearUppercut: 'rear' };
const ROLES: HandRole[] = ['lead', 'rear'];

export const PERSONAL = {
  maxPerPunch: 24, // examples kept per punch type
  maxAnchors: 6, // of which from calibration, never pushed out by later ones
  minExamples: 12, // per hand, before its type correction is tried
  minPerKind: 4,
  minHeldOut: 5,
  minCount: 16, // labelled strokes before the punch / not-a-punch correction is tried
  maxType: 3, // log-odds; 1 + one per session up to this
  maxCount: 1.2,
  drillTolMs: 330,
  checkMs: 2000,
  bodyTol: 0.18, // how different the body may look before we assume it's somebody else
  noiseFrom: 13, noiseSpan: 8, noiseMax: 2,
};
const WEIGHT: Record<LabelSource, number> = { calibration: 1.3, check: 1.5, correction: 1.5, drill: 1 };
const DISAGREE = 0.35; // a pad call the general model disagrees with

interface Example {
  f: number[]; // 11 features
  p: number[]; // the GENERAL model's [none, straight, hook, upper]: never includes this module's own effect
  base: PunchBase; w: number; anchor: boolean; held: boolean; missed: boolean; n: number;
}
type TypeModel = Record<HandRole, number[] | null>; // 3 × D
interface Params { type: TypeModel; count: number[] | null }
interface Call { base: PunchBase; from: number; to: number; at: number; src: LabelSource }
export interface PersonalState {
  v: 1; stance: Stance; sessions: number; body: number[] | null; bodyN: number; seq: number;
  ex: [number[], number[], PunchBase, number, number, number][];
  now: Params; prev: Params | null;
}
export interface PersonalStatus {
  /** false while the person in front of the camera doesn't seem to be the one this belongs to */
  active: boolean; reason: 'ok' | 'stance' | 'body' | 'labels';
  noiseShift: number; examples: number; sessions: number; typeLearned: HandRole[]; countLearned: boolean;
}

const none = (): Params => ({ type: { lead: null, rear: null }, count: null });
const std = (f: ArrayLike<number>, i: number) => clamp((f[i] - REF_MEAN[i]) / REF_STD[i], -3, 3);
const round = (a: number[], k: number) => a.map((v) => Math.round(v * k) / k);

export class PersonalModel implements StrokeAdjuster {
  private ex: Example[] = [];
  private now: Params = none();
  private prev: Params | null = null;
  private sessions = 0;
  private body: number[] | null = null;
  private bodyN = 0;
  private seq = 0;
  // --- this session only ---
  private fresh: Example[] = [];
  private calls: Call[] = [];
  private events: PunchEvent[] = [];
  private near: { role: HandRole; t: number; f: number[]; p: number[] }[] = [];
  private noise = new Float64Array(90);
  private noiseN = 0;
  private noiseShift = 0;
  private a: PoseFrame | null = null;
  private b: PoseFrame | null = null;
  private bodyNow: number[][] = [[], [], [], []];
  private bodySeen = 0;
  private reason: PersonalStatus['reason'] = 'ok';

  constructor(public stance: Stance) {}

  /** From serialise()d JSON. Anything unreadable, from another version or another stance starts empty. */
  static load(saved: unknown, stance: Stance): PersonalModel {
    const m = new PersonalModel(stance);
    try {
      const s = (typeof saved === 'string' ? JSON.parse(saved) : saved) as PersonalState | null;
      if (!s || s.v !== 1 || s.stance !== stance) return m;
      const nums = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
      const okP = (p: Params) => ROLES.every((h) => p.type[h] === null || nums(p.type[h], 3 * D)) && (p.count === null || nums(p.count, D));
      if (!okP(s.now) || (s.prev && !okP(s.prev)) || !s.ex.every((e) => nums(e[0], N) && nums(e[1], 4) && e[2] in KIND)) return m;
      if (s.body !== null && !nums(s.body, 4)) return m;
      m.ex = s.ex.map(([f, p, base, w, flags, n]) => ({ f, p, base, w, anchor: !!(flags & 1), held: !!(flags & 2), missed: !!(flags & 4), n }));
      m.now = s.now; m.prev = s.prev; m.sessions = s.sessions; m.body = s.body; m.bodyN = s.bodyN; m.seq = s.seq;
    } catch { return new PersonalModel(stance); }
    return m;
  }

  serialise(): PersonalState {
    return {
      v: 1, stance: this.stance, sessions: this.sessions, body: this.body, bodyN: this.bodyN, seq: this.seq,
      ex: this.ex.map((e) => [e.f, e.p, e.base, e.w, (e.anchor ? 1 : 0) + (e.held ? 2 : 0) + (e.missed ? 4 : 0), e.n]),
      now: this.now, prev: this.prev,
    };
  }

  /** Forget everything learned. */
  reset() { const m = new PersonalModel(this.stance); Object.assign(this, m); }

  get status(): PersonalStatus {
    return {
      active: this.reason === 'ok', reason: this.reason, noiseShift: this.noiseShift, examples: this.ex.length + this.fresh.length, sessions: this.sessions,
      typeLearned: ROLES.filter((h) => this.now.type[h]), countLearned: !!this.now.count,
    };
  }

  // ------------------------------------------------------------------ what the detector asks ---
  acceptShift(_role: HandRole, f: ArrayLike<number>): number {
    return (this.reason === 'ok' && this.now.count ? countShift(this.now.count, f) : 0) - this.noiseShift;
  }
  typeShift(role: HandRole, f: ArrayLike<number>, out: Float64Array) {
    const w = this.reason === 'ok' ? this.now.type[role] : null;
    if (w) addType(w, f, this.cap(), out);
  }
  rejected(role: HandRole, t: number, f: ArrayLike<number>, p: ArrayLike<number>) {
    if (!this.calls.length || 1 - p[0] < 0.15) return;
    const last = this.near[this.near.length - 1];
    const row = { role, t, f: Array.from({ length: N }, (_, i) => f[i]), p: [p[0], p[1], p[2], p[3]] };
    // the same stroke is asked about on several frames: keep its best look
    if (last && last.role === role && t - last.t < 150) { if (p[0] < last.p[0]) this.near[this.near.length - 1] = row; return; }
    this.near.push(row);
    if (this.near.length > 12) this.near.shift();
  }
  private cap() { return Math.min(PERSONAL.maxType, 1 + this.sessions); }

  // ----------------------------------------------------------------------- what it is told -----
  /** A punch was called: `at` = when it is due (pads) or when it was said (tracking check). */
  called(base: PunchBase, at: number, src: 'drill' | 'check' = 'drill') {
    this.calls.push(src === 'check' ? { base, at, from: at + 120, to: at + PERSONAL.checkMs, src } : { base, at, from: at - PERSONAL.drillTolMs, to: at + PERSONAL.drillTolMs, src });
    if (this.calls.length > 40) this.calls.shift();
  }
  /** Somebody who knows says what this punch was (calibration, or "that wasn't a mistake"). */
  label(ev: PunchEvent, base: PunchBase, src: 'calibration' | 'correction') {
    if (!ev.model || ev.hand !== HAND[base]) return;
    this.learn(ev.features, ev.model, base, src, false);
  }

  /** Every frame (the Tracker does this): the raw pose and any finished punches. */
  observe(raw: PoseFrame | null, t: number, punches: PunchEvent[]) {
    for (const p of punches) { this.events.push(p); if (this.events.length > 24) this.events.shift(); }
    if (this.calls.length && t > this.calls[0].to + 1700) this.resolve(this.calls.shift()!);
    this.measure(raw);
  }

  /** The call's time is up: was there exactly one punch of the right hand that belongs to it? */
  private resolve(c: Call) {
    const hand = HAND[c.base];
    // Another call for the same hand close by: can't tell which punch answered which.
    if (this.calls.some((o) => HAND[o.base] === hand && o.from < c.to && o.to > c.from)) { this.calls = this.calls.filter((o) => !(HAND[o.base] === hand && o.from < c.to)); return; }
    const inWin = this.events.filter((e) => e.tPeak >= c.from && e.tPeak <= c.to);
    const own = inWin.filter((e) => e.hand === hand);
    if (own.length === 1 && own[0].model) {
      const m = own[0].model, k = KIND[c.base];
      const agrees = m[1 + k] >= Math.max(m[1], m[2], m[3]);
      this.learn(own[0].features, m, c.base, c.src, !agrees);
    } else if (!inWin.length) {
      // Nothing counted, though a punch was due and this hand did something close to one.
      const near = this.near.filter((s) => s.role === hand && s.t >= c.from && s.t <= c.to + 80);
      const best = near.sort((a, b) => a.p[0] - b.p[0])[0];
      if (best) this.learn(best.f, best.p, c.base, c.src, true, true);
    }
  }

  private learn(f: number[], p: ArrayLike<number>, base: PunchBase, src: LabelSource, disputed: boolean, missed = false) {
    this.seq++;
    this.fresh.push({
      f: round(f, 100), p: round(Array.from({ length: 4 }, (_, i) => clamp(p[i], 0.002, 0.998)), 1000), base,
      w: WEIGHT[src] * (src === 'drill' && disputed ? DISAGREE : 1), anchor: src === 'calibration', held: false, missed, n: this.seq,
    });
    if (this.fresh.length > 160) this.fresh.shift();
  }

  // ---------------------------------------------------------------------- noise and body -------
  private measure(raw: PoseFrame | null) {
    const A = this.a, B = this.b;
    this.a = B; this.b = raw;
    if (!A || !B || !raw || raw.t <= A.t || raw.t - A.t > 250) return;
    const a = A.world, b = B.world, c = raw.world, u = (B.t - A.t) / (raw.t - A.t);
    const sw = d3(b[11], b[12]);
    if (!(sw > 0.1)) return;
    // How far the middle of three frames sits off the line between its neighbours: shake, not movement.
    let s = 0;
    for (const j of JOINTS) s += Math.abs(b[j].x - a[j].x - (c[j].x - a[j].x) * u) + Math.abs(b[j].y - a[j].y - (c[j].y - a[j].y) * u);
    this.noise[this.noiseN++ % this.noise.length] = (s * 100) / sw;
    if (this.noiseN >= 60 && this.noiseN % 30 === 0) {
      const v = Float64Array.from(this.noiseN < 90 ? this.noise.subarray(0, this.noiseN) : this.noise).sort();
      const want = clamp((v[v.length >> 1] - PERSONAL.noiseFrom) / PERSONAL.noiseSpan, 0, 1) * PERSONAL.noiseMax;
      this.noiseShift += (want - this.noiseShift) * (this.noiseN < 100 ? 1 : 0.4);
    }
    if (this.noiseN % 4 === 0 && this.bodySeen < 400) {
      this.bodySeen++;
      const B4 = this.bodyNow;
      B4[0].push(sw);
      B4[1].push((d3(b[11], b[13]) + d3(b[12], b[14]) + d3(b[13], b[15]) + d3(b[14], b[16])) / 2);
      B4[2].push((d3(b[11], b[23]) + d3(b[12], b[24])) / 2);
      B4[3].push(d3(b[23], b[24]));
      if (this.bodySeen % 50 === 0 && this.body && this.bodyN >= 100 && this.reason !== 'labels' && this.reason !== 'stance')
        this.reason = this.bodySeen >= 100 && bodyDiff(this.body, medians(B4)) > PERSONAL.bodyTol ? 'body' : 'ok';
    }
  }

  // ----------------------------------------------------------------------------- learning ------
  /** Between rounds (a few ms of work). Small steps: the saved model is only replaced by endSession(). */
  endRound() {
    while (this.calls.length) this.resolve(this.calls.shift()!);
    this.events = []; this.near = [];
    this.checkLabels();
    if (this.reason === 'ok') this.update([...this.ex, ...this.fresh]);
  }

  /** After training. Returns what to save. Nothing from a session that looked like somebody else is kept. */
  endSession(): PersonalState {
    this.endRound();
    if (this.reason === 'ok' && (this.fresh.length >= 6 || (this.sessions === 0 && this.fresh.length))) {
      this.ex = prune([...this.ex, ...this.fresh]);
      this.sessions++;
      if (this.bodySeen >= 100) {
        const m = medians(this.bodyNow), k = this.body ? 0.25 : 1;
        this.body = round(m.map((v, i) => (this.body ? this.body[i] : v) * (1 - k) + v * k), 1e4);
        this.bodyN += this.bodySeen;
      }
    }
    const state = this.serialise();
    this.newSession();
    return state;
  }

  private newSession() {
    this.fresh = []; this.calls = []; this.events = []; this.near = []; this.noiseN = 0; this.noiseShift = 0; this.a = this.b = null;
    this.bodyNow = [[], [], [], []]; this.bodySeen = 0; this.reason = 'ok';
  }

  /** Do today's labelled punches say the correction is wrong for whoever is here today? */
  private checkLabels() {
    if (this.reason === 'labels') return;
    const score = (p: Params) => {
      let s = 0;
      for (const e of this.fresh.slice(-20)) { const w = p.type[HAND[e.base]]; if (w && !e.missed) s += clamp(typeLoss(w, e, this.cap()) - typeLoss(null, e, 0), -1.5, 1.5) * e.w; }
      return s;
    };
    if (score(this.now) < 2.5) return;
    // Worse than no correction at all. The version before may still be fine; if not, switch off for today.
    if (this.prev && score(this.prev) < 0) { this.now = this.prev; this.prev = null; } else this.reason = 'labels';
  }

  private update(all: Example[]) {
    all.forEach((e) => { e.held = e.n % 4 === 0; });
    const next: Params = { type: { ...this.now.type }, count: this.now.count };
    let changed = false;
    for (const h of ROLES) {
      const own = all.filter((e) => HAND[e.base] === h && !e.missed), train = own.filter((e) => !e.held), test = own.filter((e) => e.held);
      const kinds = [0, 1, 2].filter((k) => train.filter((e) => KIND[e.base] === k).length >= PERSONAL.minPerKind);
      if (train.length < PERSONAL.minExamples || kinds.length < 2 || test.length < PERSONAL.minHeldOut) continue;
      const w = fitType(train), cap = this.cap();
      const loss = (m: number[] | null) => { let s = 0, n = 0; for (const e of test) { s += typeLoss(m, e, cap) * e.w; n += e.w; } return s / n; };
      const cur = this.now.type[h], l = loss(w);
      // Better than no correction, not worse than the current one, and ordinary punches still read right.
      if (l < loss(null) - 0.01 && l <= loss(cur) + 0.01 && refMistakes(w, cap) <= refMistakes(null, 0) + 4) { next.type[h] = w; changed = true; }
    }
    const c = all.filter((e) => !e.anchor);
    if (c.length >= PERSONAL.minCount) {
      const w = fitCount(c.filter((e) => !e.held));
      const test = c.filter((e) => e.held), gain = (m: number[] | null) => { let s = 0; for (const e of test) s += countLoss(e.p, m ? countShift(m, e.f) : 0, 1); return s / Math.max(1, test.length); };
      if (test.length >= PERSONAL.minHeldOut && gain(w) < gain(null) - 0.01 && gain(w) <= gain(this.now.count) + 0.01 && refFalse(w) <= refFalse(null)) { next.count = w; changed = true; }
    }
    if (changed) { if (!this.prev || this.fresh.length < 30) this.prev = this.now; this.now = next; }
  }
}

const JOINTS = [0, 11, 12, 23, 24];
const d3 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const medians = (a: number[][]) => a.map((v) => [...v].sort((x, y) => x - y)[v.length >> 1]);
const bodyDiff = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => Math.log(v / b[i])));

// --------------------------------------------------------------------------- type correction ---
function addType(w: number[], f: ArrayLike<number>, cap: number, out: Float64Array) {
  for (let k = 0; k < 3; k++) { let s = w[k * D + N]; for (let i = 0; i < N; i++) s += w[k * D + i] * std(f, i); out[k] += clamp(s, -cap, cap); }
}
const scratch = new Float64Array(3);
/** cross-entropy of the right punch; p = the general model's answer */
function soft(w: number[] | null, f: number[], p: number[], cap: number) {
  for (let k = 0; k < 3; k++) scratch[k] = 0;
  if (w) addType(w, f, cap, scratch);
  let m = -Infinity, t = 0;
  for (let k = 0; k < 3; k++) { scratch[k] += Math.log(Math.max(0.002, p[1 + k])); m = Math.max(m, scratch[k]); }
  for (let k = 0; k < 3; k++) t += scratch[k] = Math.exp(scratch[k] - m);
  for (let k = 0; k < 3; k++) scratch[k] /= t;
  return scratch;
}
const typeLoss = (w: number[] | null, e: Example, cap: number) => -Math.log(Math.max(0.01, soft(w, e.f, e.p, cap)[KIND[e.base]]));

function fitType(train: Example[]): number[] {
  const w = new Array(3 * D).fill(0), g = new Float64Array(3 * D);
  const step = (f: number[], p: number[], k0: number, wt: number) => {
    const q = soft(w, f, p, 9);
    for (let k = 0; k < 3; k++) { const e = (q[k] - (k === k0 ? 1 : 0)) * wt; for (let i = 0; i < N; i++) g[k * D + i] += e * std(f, i); g[k * D + N] += e; }
  };
  for (let it = 0; it < 120; it++) {
    g.fill(0);
    for (const e of train) step(e.f, e.p, KIND[e.base], e.w);
    // ordinary punches keep a small say, so the correction stays local to what this person does
    for (let k = 0; k < 3; k++) for (const r of REF_PUNCH[k]) step(r, REFP(r), k, 0.06);
    for (let i = 0; i < w.length; i++) w[i] -= 0.02 * (g[i] + 1.2 * w[i]);
  }
  return round(w, 1000);
}
const REFP = (() => { const m = new Map<number[], number[]>(); return (r: number[]) => { let p = m.get(r); if (!p) m.set(r, (p = r.slice(N))); return p; }; })();
function refMistakes(w: number[] | null, cap: number) {
  let n = 0;
  for (let k = 0; k < 3; k++) for (const r of REF_PUNCH[k]) { const q = soft(w, r, REFP(r), cap); if (q[k] < Math.max(q[0], q[1], q[2])) n++; }
  return n;
}

// ------------------------------------------------------------------- punch / not a punch -------
function countShift(w: number[], f: ArrayLike<number>) { let s = w[N]; for (let i = 0; i < N; i++) s += w[i] * std(f, i); return clamp(s, 0, PERSONAL.maxCount); }
const logit = (p: number[]) => Math.log((1 - p[0]) / p[0]);
function countLoss(p: number[], shift: number, y: 0 | 1) { const q = 1 / (1 + Math.exp(-(logit(p) + shift))); return -Math.log(Math.max(0.01, y ? q : 1 - q)); }
function fitCount(train: Example[]): number[] {
  const w = new Array(D).fill(0), g = new Float64Array(D);
  const step = (f: number[], p: number[], y: number, wt: number) => {
    let s = w[N]; for (let i = 0; i < N; i++) s += w[i] * std(f, i);
    const e = (1 / (1 + Math.exp(-(logit(p) + s))) - y) * wt;
    for (let i = 0; i < N; i++) g[i] += e * std(f, i);
    g[N] += e;
  };
  for (let it = 0; it < 120; it++) {
    g.fill(0);
    for (const e of train) step(e.f, e.p, 1, e.missed ? 1 : e.w);
    for (let i = 0; i < REF_NOT.length; i += 2) step(REF_NOT[i], REFP(REF_NOT[i]), 0, 0.5);
    for (let i = 0; i < D; i++) w[i] -= 0.01 * (g[i] + 2 * w[i]);
  }
  return round(w, 1000);
}
/** built-in near-punches (the half not trained on) that would be counted */
function refFalse(w: number[] | null) {
  let n = 0;
  for (let i = 1; i < REF_NOT.length; i += 2) { const r = REF_NOT[i], p = REFP(r); if (logit(p) + (w ? countShift(w, r) : 0) > (p[3] > p[1] + p[2] ? 0 : 0.62)) n++; }
  return n;
}

/** Keep memory small but varied: calibration anchors, then the newest, dropping near-duplicates first. */
function prune(all: Example[]): Example[] {
  const out: Example[] = [];
  for (const base of Object.keys(KIND) as PunchBase[]) {
    const own = all.filter((e) => e.base === base);
    const keep = own.filter((e) => e.anchor).slice(-PERSONAL.maxAnchors);
    const rest = own.filter((e) => !e.anchor);
    while (keep.length + rest.length > PERSONAL.maxPerPunch) {
      // of the older half, drop the one most like another we have
      let worst = 0, wd = Infinity;
      const half = Math.max(1, rest.length >> 1);
      for (let i = 0; i < half; i++) for (let j = 0; j < rest.length; j++) if (j !== i) { let d = 0; for (let k = 0; k < N; k++) d += (std(rest[i].f, k) - std(rest[j].f, k)) ** 2; if (d < wd) { wd = d; worst = i; } }
      rest.splice(worst, 1);
    }
    out.push(...keep, ...rest);
  }
  return out.sort((a, b) => a.n - b.n);
}

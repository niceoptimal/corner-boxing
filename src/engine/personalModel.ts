// Learns how ONE person punches, while they train, on top of the general stroke model.
//
// Only RECOGNITION adapts, and only one thing about it: which punch was that? Grading standards
// (guard, return time, shoulder turn) live in Thresholds/judgePunch and nothing here touches them.
//
// What was tried and left out because simulated boxers gained nothing from it: a personal travel
// threshold (no change), and a personal "is that a punch at all" correction (about as many extra
// false punches as extra real ones). Shaky landmarks are handled for everybody by noiseMeter.ts.
//
// Labels come from outside the detector only: calibration, the tracking check, pads (the call is
// known) and the "that wasn't a mistake" button. What the detector thinks it saw is never a label.
// People also throw the wrong punch, so a pad call the detector disagrees with counts for little
// and only matters if the person's calls differ from each other consistently.
//
// Every correction starts from the general model's own (stored) answer, is kept close to zero, and
// is adopted only if it does better on labelled punches it was not fitted to and hardly
// worse on a built-in set of ordinary punches. Otherwise the previous version stays.
import type { HandRole, PoseFrame, PunchBase, PunchEvent, Stance } from './types';
import { clamp } from './landmarks';
import { REF_MEAN, REF_PUNCH, REF_STD } from './personalRef';

export type LabelSource = 'calibration' | 'check' | 'correction' | 'drill';
/** What the detector asks for: log-odds shifts, so 0 = the general model's answer. */
export interface StrokeAdjuster {
  /** adds to out[0..2] = straight, hook, uppercut */
  typeShift(role: HandRole, f: ArrayLike<number>, out: Float64Array): void;
}

const N = 11, D = N + 1; // stored punch features + bias
const KIND: Record<PunchBase, number> = { jab: 0, cross: 0, leadHook: 1, rearHook: 1, leadUppercut: 2, rearUppercut: 2 };
const HAND: Record<PunchBase, HandRole> = { jab: 'lead', cross: 'rear', leadHook: 'lead', rearHook: 'rear', leadUppercut: 'lead', rearUppercut: 'rear' };
const FOLDS = 4;
const ROLES: HandRole[] = ['lead', 'rear'];

export const PERSONAL = {
  maxPerPunch: 24, // examples kept per punch type
  maxAnchors: 6, // of which from calibration, never pushed out by later ones
  minExamples: 16, // per hand, before its type correction is tried
  minPerKind: 4,
  maxType: 3, // log-odds; 1 + one per session up to this
  drillTolMs: 330,
  checkMs: 2000,
  bodyTol: 0.18, // how different the body may look before we assume it's somebody else
  l2: 1.2, // pull towards no correction at all
  disagree: 0.35, // weight of a pad call the general model disagrees with
};
const WEIGHT: Record<LabelSource, number> = { calibration: 1.3, check: 1.5, correction: 1.5, drill: 1 };

interface Example {
  f: number[]; // 11 features
  p: number[]; // the GENERAL model's [none, straight, hook, upper]: never includes this module's own effect
  base: PunchBase; w: number; anchor: boolean; n: number;
}
type TypeModel = Record<HandRole, number[] | null>; // 3 × D
interface Call { base: PunchBase; from: number; to: number; at: number; src: LabelSource }
export interface PersonalState {
  v: 1; stance: Stance; sessions: number; body: number[] | null; bodyN: number; seq: number;
  ex: [number[], number[], PunchBase, number, number, number][];
  now: TypeModel; prev: TypeModel | null; strikes: number;
}
export interface PersonalStatus {
  /** false while the person in front of the camera doesn't seem to be the one this belongs to */
  active: boolean; reason: 'ok' | 'stance' | 'body' | 'labels';
  examples: number; sessions: number; learned: HandRole[];
}

const none = (): TypeModel => ({ lead: null, rear: null });
const std = (f: ArrayLike<number>, i: number) => clamp((f[i] - REF_MEAN[i]) / REF_STD[i], -3, 3);
const round = (a: number[], k: number) => a.map((v) => Math.round(v * k) / k);

export class PersonalModel implements StrokeAdjuster {
  private ex: Example[] = [];
  private now: TypeModel = none();
  private prev: TypeModel | null = null;
  private sessions = 0;
  private body: number[] | null = null;
  private bodyN = 0;
  private seq = 0;
  /** sessions in a row in which the labels said the correction was wrong */
  private strikes = 0;
  // --- this session only ---
  private start: TypeModel = this.now;
  private seen = 0;
  private fresh: Example[] = [];
  private calls: Call[] = [];
  private events: PunchEvent[] = [];
  private frames = 0;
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
      const okP = (p: TypeModel) => ROLES.every((h) => p[h] === null || nums(p[h], 3 * D));
      if (!okP(s.now) || (s.prev && !okP(s.prev)) || !s.ex.every((e) => nums(e[0], N) && nums(e[1], 4) && e[2] in KIND)) return m;
      if (s.body !== null && !nums(s.body, 4)) return m;
      m.ex = s.ex.map(([f, p, base, w, flags, n]) => ({ f, p, base, w, anchor: !!(flags & 1), n }));
      m.now = s.now; m.prev = s.prev; m.sessions = s.sessions; m.body = s.body; m.bodyN = s.bodyN; m.seq = s.seq; m.strikes = s.strikes || 0; m.start = m.now; m.seen = m.seq;
    } catch { return new PersonalModel(stance); }
    return m;
  }

  serialise(): PersonalState {
    return {
      v: 1, stance: this.stance, sessions: this.sessions, body: this.body, bodyN: this.bodyN, seq: this.seq,
      ex: this.ex.map((e) => [e.f, e.p, e.base, e.w, e.anchor ? 1 : 0, e.n]),
      now: this.now, prev: this.prev, strikes: this.strikes,
    };
  }

  /** Forget everything learned. */
  reset() { const m = new PersonalModel(this.stance); Object.assign(this, m); }

  get status(): PersonalStatus {
    return {
      active: this.reason === 'ok', reason: this.reason, examples: this.ex.length + this.fresh.length, sessions: this.sessions,
      learned: ROLES.filter((h) => this.now[h]),
    };
  }

  // ------------------------------------------------------------------ what the detector asks ---
  typeShift(role: HandRole, f: ArrayLike<number>, out: Float64Array) {
    const w = this.reason === 'ok' ? this.now[role] : null;
    if (w) addType(w, f, this.cap(), out);
  }
  private cap() { return Math.min(PERSONAL.maxType, 1 + this.sessions); }

  // ----------------------------------------------------------------------- what it is told -----
  /** A punch was called: `at` = when it is due (pads) or when it was said (tracking check). */
  called(base: PunchBase, at: number, src: 'drill' | 'check' = 'drill') {
    this.calls.push(src === 'check' ? { base, at, from: at + 120, to: at + PERSONAL.checkMs, src } : { base, at, from: at - PERSONAL.drillTolMs, to: at + PERSONAL.drillTolMs, src });
    if (this.calls.length > 40) this.calls.shift();
  }
  /** Somebody who knows says what this punch was (calibration, or "that wasn't a mistake"). */
  label(ev: PunchEvent, base: PunchBase, src: 'calibration' | 'correction' | 'check') {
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
    }
  }

  private learn(f: number[], p: ArrayLike<number>, base: PunchBase, src: LabelSource, disputed: boolean) {
    this.seq++;
    this.fresh.push({
      f: round(f, 100), p: round(Array.from({ length: 4 }, (_, i) => clamp(p[i], 0.002, 0.998)), 1000), base,
      w: WEIGHT[src] * (src === 'drill' && disputed ? PERSONAL.disagree : 1), anchor: src === 'calibration', n: this.seq,
    });
    if (this.fresh.length > 160) this.fresh.shift();
  }

  // ---------------------------------------------------------------------------- whose body ----
  private measure(raw: PoseFrame | null) {
    if (!raw) return;
    const b = raw.world, sw = d3(b[11], b[12]);
    if (!(sw > 0.1)) return;
    if (this.frames++ % 4 === 0 && this.bodySeen < 400) {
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
  /** Between rounds (tens of ms of work, so not while anything is moving; nothing if there are no new labels). Small steps: the saved model is only replaced by endSession(). */
  endRound() {
    while (this.calls.length) this.resolve(this.calls.shift()!);
    this.events = [];
    this.checkLabels();
    if (this.reason === 'ok' && this.seq !== this.seen) { this.seen = this.seq; this.update([...this.ex, ...this.fresh]); }
  }

  /** did the last endSession() take the new labels in? */
  kept = false;
  /** After training. Returns what to save. Nothing from a session that looked like somebody else is kept. */
  endSession(o: { /** already saved once during this same session (the app went to the background) */ again?: boolean } = {}): PersonalState {
    this.kept = false;
    this.endRound();
    if (this.reason !== 'ok') {
      this.now = this.start;
      // Three sessions in a row says it's the correction that is wrong, not the person: start over.
      if (this.reason === 'labels' && ++this.strikes >= 3) { this.now = none(); this.prev = null; this.ex = prune(this.fresh); this.strikes = 0; }
    } else if (this.fresh.length >= 6 || (this.sessions === 0 && this.fresh.length)) {
      this.ex = prune([...this.ex, ...this.fresh]);
      if (!o.again) this.sessions++;
      this.kept = true;
      this.strikes = 0;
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
    this.fresh = []; this.calls = []; this.events = []; this.frames = 0;
    this.bodyNow = [[], [], [], []]; this.bodySeen = 0; this.reason = 'ok'; this.start = this.now;
  }

  /** Do today's labelled punches say the correction is wrong for whoever is here today? */
  private checkLabels() {
    if (this.reason === 'labels') return;
    const score = (p: TypeModel) => {
      let s = 0;
      for (const e of this.fresh.slice(-20)) { const w = p[HAND[e.base]]; if (w) s += clamp(typeLoss(w, e, this.cap()) - typeLoss(null, e, 0), -1.5, 1.5) * e.w; }
      return s;
    };
    if (score(this.now) < 2.5) return;
    // Worse than no correction at all. The version before may still be fine; if not, switch off for today.
    if (this.prev && score(this.prev) < 0) { this.now = this.prev; this.prev = null; } else this.reason = 'labels';
  }

  private update(all: Example[]) {
    const next: TypeModel = { ...this.now };
    const cap = this.cap();
    for (const h of ROLES) {
      const own = undisputed(all.filter((e) => HAND[e.base] === h));
      const kinds = [0, 1, 2].filter((k) => own.filter((e) => KIND[e.base] === k).length >= PERSONAL.minPerKind);
      if (own.length < PERSONAL.minExamples || kinds.length < 2) continue;
      // Every labelled punch is judged by a correction that was fitted without it.
      let general = 0, personal = 0;
      for (let fold = 0; fold < FOLDS; fold++) {
        const w = fitType(own.filter((e) => e.n % FOLDS !== fold));
        for (const e of own) if (e.n % FOLDS === fold) { general += typeLoss(null, e, cap) * e.w; personal += typeLoss(w, e, cap) * e.w; }
      }
      if (personal < general * 0.85 - 0.02 * own.length) {
        const w = fitType(own);
        if (refMistakes(w, cap) <= refMistakes(null, 0) + 4) next[h] = w; // ordinary punches must still read right
      } else if (personal >= general) next[h] = null; // more evidence, and it doesn't hold up after all
    }
    if (next.lead !== this.now.lead || next.rear !== this.now.rear) { if (this.now === this.start) this.prev = this.start; this.now = next; }
  }
}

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

/** a punch prepared for fitting: normalised features + bias, the general model's log-odds, the answer */
interface Row { z: Float64Array; lp: number[]; k: number; w: number }
const row = (f: number[], p: number[], k: number, w: number): Row => ({ z: Float64Array.from({ length: D }, (_, i) => (i < N ? std(f, i) : 1)), lp: [1, 2, 3].map((i) => Math.log(Math.max(0.002, p[i]))), k, w });
let refRows: Row[] | null = null;

function fitType(train: Example[]): number[] {
  // ordinary punches keep a small say, so the correction stays local to what this person does
  refRows ??= REF_PUNCH.flatMap((g, k) => g.map((r) => row(r, REFP(r), k, 0.06)));
  const rows = [...train.map((e) => row(e.f, e.p, KIND[e.base], e.w)), ...refRows];
  const w = new Float64Array(3 * D), g = new Float64Array(3 * D), q = [0, 0, 0];
  for (let it = 0; it < 120; it++) {
    g.fill(0);
    for (const { z, lp, k: right, w: wt } of rows) {
      let m = -Infinity, t = 0;
      for (let k = 0; k < 3; k++) { let s = 0; for (let i = 0; i < D; i++) s += w[k * D + i] * z[i]; q[k] = lp[k] + s; if (q[k] > m) m = q[k]; }
      for (let k = 0; k < 3; k++) t += q[k] = Math.exp(q[k] - m);
      for (let k = 0; k < 3; k++) { const e = (q[k] / t - (k === right ? 1 : 0)) * wt; for (let i = 0; i < D; i++) g[k * D + i] += e * z[i]; }
    }
    for (let i = 0; i < w.length; i++) w[i] -= 0.02 * (g[i] + PERSONAL.l2 * w[i]);
  }
  return round(Array.from(w), 1000);
}
const REFP = (() => { const m = new Map<number[], number[]>(); return (r: number[]) => { let p = m.get(r); if (!p) m.set(r, (p = r.slice(N))); return p; }; })();
function refMistakes(w: number[] | null, cap: number) {
  let n = 0;
  for (let k = 0; k < 3; k++) for (const r of REF_PUNCH[k]) { const q = soft(w, r, REFP(r), cap); if (q[k] < Math.max(q[0], q[1], q[2])) n++; }
  return n;
}

/** Pad calls the general model disagreed with only back up what this person has also shown beyond
 * dispute: somebody who always hooks when an uppercut is called hasn't shown us an uppercut. */
function undisputed(own: Example[]): Example[] {
  const doubtful = (e: Example) => e.w <= PERSONAL.disagree;
  const out = own.filter((e) => !doubtful(e));
  for (let k = 0; k < 3; k++) {
    const sure = out.filter((e) => KIND[e.base] === k).length;
    if (sure >= PERSONAL.minPerKind) out.push(...own.filter((e) => doubtful(e) && KIND[e.base] === k).slice(-sure));
  }
  return out;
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

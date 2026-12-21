// A harder, independent fight simulator used to judge detection.
//
// benchHelpers.ts replays the app's own demo poses (square-on body, one punch at a time, white
// noise), and the detector's thresholds were tuned on it. This file shares nothing with it: a
// jointed body with its own proportions stands BLADED to the opponent, moves its feet, rotates,
// throws overlapping combinations in different styles, and is filmed by a perspective camera.
// The landmarks then go through an error model of a phone pose tracker: correlated noise, its own
// smoothing lag, flattened depth, arms swapped left/right, wrists snapping to the face or the
// other glove, occlusion, dropped frames and irregular frame timing.
//
// It is still a simulation. Good numbers here are not evidence about real users.
import type { HeadMoveType, Landmark, PoseFrame, PunchBase, Stance, Vec3 } from '../src/engine/types';

// ---------------------------------------------------------------------------------- random ---
export type Rng = () => number;
/** mulberry32: unlike a raw LCG, neighbouring seeds give unrelated streams. */
export function rng(seed: number): Rng {
  let a = (seed * 0x9e3779b1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const range = (r: Rng, lo: number, hi: number) => lo + r() * (hi - lo);
const pick = <T,>(r: Rng, a: readonly T[]) => a[Math.floor(r() * a.length)];
const gauss = (r: Rng) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

const V = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3) => V(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => V(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, s: number) => V(a.x * s, a.y * s, a.z * s);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / (len(a) || 1));
const mix = (a: Vec3, b: Vec3, u: number) => V(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, a.z + (b.z - a.z) * u);
const rad = Math.PI / 180;
/** about the vertical; negative brings the person's left side toward the opponent */
const yaw = (p: Vec3, deg: number) => { const a = deg * rad, c = Math.cos(a), s = Math.sin(a); return V(p.x * c - p.z * s, p.y, p.x * s + p.z * c); };
/** about the sideways axis; negative tips the upper body forward, toward the opponent */
const pitch = (p: Vec3, deg: number) => { const a = deg * rad, c = Math.cos(a), s = Math.sin(a); return V(p.x, p.y * c + p.z * s, -p.y * s + p.z * c); };
const roll = (p: Vec3, deg: number) => { const a = deg * rad, c = Math.cos(a), s = Math.sin(a); return V(p.x * c - p.y * s, p.x * s + p.y * c, p.z); };

// ----------------------------------------------------------------------------------- fighter ---
export type GuardStyle = 'high' | 'standard' | 'long' | 'lowLead' | 'wide';
export type PunchStyle = 'snappy' | 'arm' | 'looping' | 'short' | 'lazy';

export interface Fighter {
  stance: Stance;
  /** half shoulder width, upper arm, forearm, torso (hip→shoulder), leg */
  hs: number; U: number; F: number; torso: number; leg: number;
  blade: number; guard: GuardStyle; speed: number; bounce: number; bounceHz: number; fidget: number;
  /** side-to-side weight shift (m, Hz); how often the hands wander between punches; how often a punch is wound up (0..1) */
  sway?: number; swayHz?: number; restless?: number; telegraph?: number;
  /** how often the other hand goes wide to the ear during a punch and drifts home after it (0..1) */
  cover?: number;
  /** 0..1: straights thrown with the elbow out / through the target and across the body; hooks swung up from below */
  flare?: number; across?: number; load?: number;
  /** elbows held this much wider in the guard */
  elbows?: number;
  /** guard held this much lower, m */
  low?: number;
  /** personal habits far outside the normal styles (tests/personas.ts) */
  quirk?: Quirk;
}
export interface Quirk {
  /** share of the normal travel each punch covers */
  reach?: number;
  /** extra sideways swing on hooks and uppercuts, m */
  swing?: number;
  /** 0..1: uppercuts thrown with the elbow out, hooks with the elbow down */
  elbow?: number;
  /** both hands held this much lower, m */
  handsLow?: number;
}
export interface Camera {
  dist: number; height: number; yaw: number; fps: number; jitter: number;
  noise: number; lagMs: number; depth: number; armDepth: number; dropRate: number; failRate: number; aspect: number;
  /** share of punches across the body on which the tracker thinks the person has turned round */
  turnRate?: number;
  /** share of punches across the body that drag the other hand's landmarks along for a few frames */
  dragRate?: number;
  /** 0..1: how much depth the tracker loses on an arm that points at the lens (the fist hides the arm) */
  collapse?: number;
}
/** What a real round showed the first version of this simulator was missing (hands that never rest,
 * wind-ups, almost no depth, bodies that "turn round"). Off by default (calm, tidy fighters); tests and
 * training switch it on. */
export const SIM = { human: false };

export function randomFighter(r: Rng): Fighter {
  const size = range(r, 0.86, 1.14);
  return {
    stance: r() < 0.35 ? 'southpaw' : 'orthodox',
    hs: 0.185 * size * range(r, 0.9, 1.1), U: 0.285 * size * range(r, 0.93, 1.07), F: 0.255 * size * range(r, 0.93, 1.07),
    torso: 0.5 * size * range(r, 0.94, 1.06), leg: 0.86 * size,
    blade: SIM.human ? range(r, 0, 45) : range(r, 8, 45), guard: pick(r, ['high', 'standard', 'standard', 'standard', 'long', 'lowLead', 'wide'] as const),
    speed: SIM.human ? range(r, 0.75, 1.9) : range(r, 0.7, 1.35), bounce: range(r, 0, SIM.human ? 0.05 : 0.03), bounceHz: range(r, 1.4, 2.6), fidget: range(r, 0.005, SIM.human ? 0.04 : 0.025),
    ...(SIM.human ? { sway: range(r, 0.02, 0.14), swayHz: range(r, 0.3, 0.9), restless: r(), telegraph: r() * 0.8, cover: r() * 0.8, flare: r(), across: r(), load: 0.3 + 0.7 * r(), low: range(r, 0, 0.26), elbows: range(r, 0, 0.9) } : {}),
  };
}
export function randomCamera(r: Rng): Camera {
  return {
    dist: range(r, 1.7, 3.2), height: range(r, 0.5, 1.6), yaw: range(r, -30, 30), fps: pick(r, [12, 18, 24, 30, 30, 30, 45, 60]),
    jitter: range(r, 0.02, 0.3), noise: range(r, 0.4, 1.4), lagMs: range(r, 4, 30), depth: range(r, 0.85, 1), armDepth: SIM.human ? range(r, 0.12, 1) : range(r, 0.55, 1),
    dropRate: r() < 0.4 ? range(r, 0, 0.03) : 0, failRate: r() < 0.5 ? range(r, 0, 0.5) : 0, aspect: pick(r, [0.75, 0.5625, 1.333, 1.778]),
    ...(SIM.human ? { turnRate: r() < 0.65 ? range(r, 0.1, 0.8) : 0, dragRate: r() < 0.75 ? range(r, 0.1, 0.8) : 0, collapse: Math.min(1, range(r, 0, 2.2)) } : {}),
  };
}

// ------------------------------------------------------------------------------------ motion ---
// Hands are scripted in the "upper frame": origin at the neutral shoulder mid, x = person's left,
// y down, −z = toward the opponent. Everything is written for an orthodox fighter and mirrored.
type Hand = 'lead' | 'rear';
interface Move { t0: number; t1: number; from: Vec3; via: Vec3 | null; to: Vec3; pole0: Vec3; pole: Vec3; ease: number }
interface Turn { t0: number; t1: number; t2: number; t3: number; sh: number; hip: number; drop: number; lean: number; side: number }
export interface TruthPunch { t: number; start: number; base: PunchBase; hand: Hand; body: boolean; style: PunchStyle }
export interface TruthHead { t: number; end: number; type: HeadMoveType }

const smooth = (u: number) => u * u * (3 - 2 * u);
const bell = (t: number, q: Turn) => (t <= q.t0 || t >= q.t3 ? 0 : t < q.t1 ? smooth((t - q.t0) / (q.t1 - q.t0)) : t < q.t2 ? 1 : 1 - smooth((t - q.t2) / (q.t3 - q.t2)));
const DOWN = V(0.25, 1, 0.05);

/** Scripts what one person does; `frames()` films it. */
export class Scene {
  t = 0;
  punches: TruthPunch[] = [];
  heads: TruthHead[] = [];
  /** head moves as the viewer sees them: a southpaw is the mirror image, so left and right swap */
  headTruth(): TruthHead[] { return this.f.stance === 'southpaw' ? this.heads.map((h) => ({ ...h, type: h.type === 'slipLeft' ? 'slipRight' : h.type === 'slipRight' ? 'slipLeft' : h.type })) : this.heads; }
  private moves: Record<Hand, Move[]> = { lead: [], rear: [] };
  private turns: Turn[] = [];
  private path: { t: number; x: number; z: number; yaw: number }[] = [{ t: 0, x: 0, z: 0, yaw: 0 }];
  private phase: number[];
  guardPos: Record<Hand, Vec3>;

  constructor(public f: Fighter, public r: Rng) {
    this.phase = Array.from({ length: 12 }, () => r() * 100);
    const j = (s: number) => (r() - 0.5) * 2 * s;
    const chin = -0.12 * (f.torso / 0.5);
    const g: Record<GuardStyle, [Vec3, Vec3]> = {
      high: [V(0.085, chin - 0.03, -0.17), V(-0.085, chin - 0.03, -0.14)],
      standard: [V(0.09, chin + 0.03, -0.26), V(-0.09, chin + 0.02, -0.16)],
      long: [V(0.09, chin + 0.05, -0.4), V(-0.09, chin + 0.02, -0.16)],
      lowLead: [V(0.13, 0.24, -0.24), V(-0.09, chin + 0.02, -0.15)],
      wide: [V(0.19, chin + 0.04, -0.2), V(-0.19, chin + 0.04, -0.17)],
    };
    const [l, rr] = g[f.guard];
    const fwd = Math.sin(f.blade * rad) * f.hs; // the lead shoulder, and its hand, sit further forward
    this.guardPos = { lead: add(add(l, V(0, 0, -0.03 - 0.85 * fwd)), V(j(0.02), j(0.03), j(0.03))), rear: add(rr, V(j(0.02), j(0.03), j(0.02))) };
    if (f.low) for (const h of ['lead', 'rear'] as Hand[]) this.guardPos[h] = add(this.guardPos[h], V(0, f.low, 0));
    if (f.quirk?.handsLow) for (const h of ['lead', 'rear'] as Hand[]) this.guardPos[h] = add(this.guardPos[h], V(0, f.quirk.handsLow, 0));
  }

  /** where the elbows point when nothing else is asked of them */
  private down(s: number) { return V((DOWN.x + (this.f.elbows ?? 0)) * s, DOWN.y, DOWN.z); }

  private wrist(h: Hand, t: number): { p: Vec3; pole: Vec3 } {
    const ms = this.moves[h];
    let i = ms.length - 1;
    while (i >= 0 && ms[i].t0 > t) i--;
    const sgn = h === 'lead' ? 1 : -1;
    if (i < 0) return { p: this.guardPos[h], pole: this.down(sgn) };
    const m = ms[i];
    const u = Math.min(1, (t - m.t0) / (m.t1 - m.t0));
    const s = smooth(Math.pow(u, m.ease));
    // quadratic Bézier through the via point keeps hooks and uppercuts curved, not cornered
    const p = m.via ? add(add(mul(m.from, (1 - s) * (1 - s)), mul(m.via, 2 * s * (1 - s))), mul(m.to, s * s)) : mix(m.from, m.to, s);
    return { p, pole: mix(m.pole0, m.pole, s) };
  }

  /** Move a hand (upper-frame target). Starts from wherever the hand is at t0. */
  move(h: Hand, t0: number, ms: number, to: Vec3, o: { via?: Vec3 | null; pole?: Vec3; ease?: number } = {}) {
    const at = this.wrist(h, t0), sgn = h === 'lead' ? 1 : -1;
    this.moves[h].push({ t0, t1: t0 + ms, from: at.p, via: o.via ?? null, to, pole0: at.pole, pole: o.pole ?? this.down(sgn), ease: o.ease ?? 1 });
  }
  home(h: Hand, t0: number, ms: number) { this.move(h, t0, ms, add(this.guardPos[h], V((this.r() - 0.5) * 0.03, (this.r() - 0.5) * 0.03, (this.r() - 0.5) * 0.03))); }
  turn(q: Turn) { this.turns.push(q); }
  walkTo(t: number, x: number, z: number, y: number) { this.path.push({ t, x, z, yaw: y }); }

  /** Throws a punch starting at t0; returns landing time and when the hand is home again. */
  punch(base: PunchBase, t0: number, style: PunchStyle, body = false, backFrac = 1): { land: number; home: number } {
    const { r, f } = this, A = f.U + f.F;
    const h: Hand = base === 'jab' || base === 'leadHook' || base === 'leadUppercut' ? 'lead' : 'rear';
    const s = h === 'lead' ? 1 : -1;
    const straight = base === 'jab' || base === 'cross', hook = base === 'leadHook' || base === 'rearHook';
    const out = (straight ? range(r, 130, 230) : range(r, 160, 290)) / f.speed * (style === 'lazy' ? 1.2 : style === 'short' ? 0.85 : 1);
    const back = range(r, 170, 300) / f.speed * (style === 'lazy' ? range(r, 1.5, 2.6) : 1);
    const hold = range(r, 0, 45);
    const rot = style === 'arm' ? range(r, 0, 0.3) : range(r, 0.7, 1.15);
    // positive turn = rear shoulder comes forward
    const sh = (base === 'jab' ? -10 : base === 'cross' ? 48 : base === 'leadHook' ? -32 : base === 'rearHook' ? 42 : base === 'leadUppercut' ? -14 : 30) * rot;
    const low = body ? range(r, 0.2, 0.32) : 0;
    const chin = -0.12 * (f.torso / 0.5);
    // where that shoulder is at impact, in the upper frame
    const S = yaw(V(s * f.hs, 0, 0), -f.blade + sh);
    let to: Vec3, via: Vec3 | null = null, pole = this.down(s);
    const from = this.wrist(h, t0).p;
    if (straight) {
      const ext = style === 'short' ? range(r, 0.76, 0.88) : style === 'arm' ? range(r, 0.87, 0.98) : range(r, 0.92, 0.995);
      // thrown through the target, it carries on across the body
      const aim = V(range(r, -0.05, 0.05) - s * range(r, 0, 0.55) * (f.across ?? 0), chin + range(r, -0.05, 0.06) + range(r, -0.12, 0.2) * (f.across ?? 0) + (low ? low + 0.15 : 0), -1.2);
      to = add(S, mul(unit(sub(aim, S)), A * ext));
      if (style === 'looping') { via = add(mix(from, to, 0.5), V(s * range(r, 0.08, 0.2), -0.03, 0)); pole = V(s * 1, 0.4, 0); }
      else pole = V(s * (range(r, 0.1, 0.6) + (f.flare ?? 0) * range(r, 0, 3.5)), 1, 0); // few people keep the elbow down
    } else if (hook) {
      const reachZ = style === 'short' ? range(r, 0.26, 0.34) : range(r, 0.33, 0.48);
      to = V(-s * range(r, -0.03, 0.14), chin + range(r, -0.03, 0.07) + low, -reachZ);
      via = add(mix(from, to, 0.45), V(s * (style === 'looping' ? range(r, 0.22, 0.32) : range(r, 0.1, 0.2)), range(r, 0, 0.06), 0));
      pole = V(s * 1, range(r, 0, 0.6), 0.1);
    } else {
      const reachZ = style === 'short' ? range(r, 0.24, 0.32) : range(r, 0.3, 0.44);
      to = V(-s * range(r, -0.07, 0.06), chin + range(r, -0.05, 0.08) + low * 0.8, -reachZ);
      via = add(mix(from, to, 0.4), V(s * range(r, 0, 0.05), (f.load ? range(r, 0.08, 0.34) : range(r, 0.16, 0.42)) * (style === 'short' ? 0.7 : 1), 0.03));
      pole = V(s * range(r, 0.1, 0.4), 1, 0.35);
    }
    const q = f.quirk;
    if (!straight && f.load) to = add(to, V(0, range(r, 0.02, 0.22) * f.load, 0));
    if (hook && f.load && via && r() < 0.75) via = add(via, V(s * range(r, 0, 0.08) * f.load, range(r, 0, 0.26) * f.load, 0)); // swung up from below
    if (q) {
      if (q.reach) to = mix(from, to, q.reach);
      if (q.swing && !straight && via) via = add(via, V(s * q.swing, 0, 0));
      if (q.elbow && !straight) pole = mix(pole, hook ? V(s * 0.3, 1, 0.2) : V(s * 1, 0.4, 0.1), q.elbow);
    }
    const land = t0 + out;
    this.move(h, t0, out, to, { via, pole, ease: range(r, 1, 1.35) });
    const tb = land + hold;
    const g = this.guardPos[h];
    const homePos = add(mix(to, g, backFrac), V((r() - 0.5) * 0.03, (r() - 0.5) * 0.03, (r() - 0.5) * 0.03));
    this.move(h, tb, back, homePos, { via: style === 'lazy' ? add(mix(to, homePos, 0.5), V(0, range(r, 0.05, 0.22), 0)) : hook || r() < 0.3 ? add(mix(to, homePos, 0.5), V(0, range(r, -0.02, 0.05), 0)) : null });
    const dip = body && r() < 0.6 ? range(r, 0.06, 0.16) : 0;
    this.turn({ t0: t0 - 15, t1: land, t2: tb + 10, t3: tb + back + 40, sh, hip: sh * 0.6, drop: dip, lean: straight ? range(r, 0, 9) : range(r, -2, 5), side: 0 });
    if (f.cover && r() < f.cover) { // the other hand goes up or wide to cover, then drifts home
      const o: Hand = h === 'lead' ? 'rear' : 'lead', last = this.moves[o][this.moves[o].length - 1];
      if (!last || last.t1 <= t0) {
        const up = t0 + range(r, -20, out * 0.6), d = range(r, 90, 220), stay = range(r, 0, 350);
        this.move(o, up, d, V(-s * range(r, 0.08, 0.26), chin + range(r, -0.14, 0.08), range(r, -0.24, -0.08)));
        this.home(o, up + d + stay, range(r, 160, 420));
      }
    }
    this.punches.push({ t: land, start: t0, base, hand: h, body, style });
    return { land, home: tb + back };
  }

  /** The hands never quite rest: circles, a glove to the temple, both up into a shell, a feint, a new
   * guard. None of it is a punch. Returns when it's over. */
  restless(t0: number, end: number): number {
    const { r } = this, g = this.guardPos, BOTH: Hand[] = ['lead', 'rear'];
    let t = t0;
    while (t < end) {
      const h: Hand = r() < 0.5 ? 'lead' : 'rear', o: Hand = h === 'lead' ? 'rear' : 'lead', sg = h === 'lead' ? 1 : -1, k = r();
      if (k < 0.4) { // bopping: one hand goes down and out, the other comes up, in rhythm
        const n = 1 + Math.floor(r() * 5), p = range(r, 170, 330), a = range(r, 0.05, 0.2), fw = range(r, 0, 0.14), side = range(r, -0.03, 0.08);
        for (let i = 0; i < n * 2 && t < end; i++) {
          const x = i % 2 ? o : h, y = i % 2 ? h : o, sx = x === 'lead' ? 1 : -1;
          this.move(x, t, p, add(g[x], V(sx * side, a * range(r, 0.7, 1.2), -fw)), { via: add(g[x], V(sx * side, a * 0.4, -fw * 1.3)) });
          this.move(y, t, p, add(g[y], V(0, -a * range(r, 0, 0.5), 0)));
          t += p;
        }
        const b = range(r, 150, 300); this.home('lead', t, b); this.home('rear', t, b); t += b;
      } else if (k < 0.55) { // glove to the temple or the ear, and back
        const d = range(r, 110, 260), w = range(r, 40, 400), b = d * range(r, 1, 1.6);
        this.move(h, t, d, V(sg * range(r, 0.07, 0.14), -0.2 + range(r, -0.07, 0.04), -0.08)); this.home(h, t + d + w, b); t += d + w + b;
      } else if (k < 0.72) { // both hands up into a tight shell, and out of it
        const d = range(r, 120, 320), w = range(r, 100, 900);
        for (const x of BOTH) { this.move(x, t, d, V((x === 'lead' ? 1 : -1) * range(r, 0.04, 0.09), -0.18 + range(r, -0.06, 0.06), -0.16)); this.home(x, t + d + w, d * 1.2); }
        t += 2.2 * d + w;
      } else if (k < 0.84) { // small feint: a twitch forward that stops short
        const d = range(r, 80, 150); this.move(h, t, d, add(g[h], V(-sg * range(r, 0, 0.05), range(r, -0.02, 0.08), -range(r, 0.03, 0.09)))); this.home(h, t + d, d * 1.5); t += 2.5 * d;
      } else { // settles into a slightly different guard
        for (const x of BOTH) { g[x] = add(g[x], V(range(r, -0.03, 0.03), range(r, -0.05, 0.05), range(r, -0.04, 0.04))); this.home(x, t, range(r, 180, 400)); }
        t += 420;
      }
      t += range(r, 0, 350);
    }
    return t;
  }

  /** Loading a punch: the hand draws back, drops or opens out first. Returns when the punch can go. */
  windUp(base: PunchBase, t0: number): number {
    const { r, f } = this, h: Hand = handOf(base), sg = h === 'lead' ? 1 : -1, d = range(r, 70, 200), at = this.wrist(h, t0).p;
    const upper = base.endsWith('Uppercut'), hook = base.endsWith('Hook');
    this.move(h, t0, d, add(at, upper ? V(sg * range(r, 0, 0.1), f.load ? range(r, 0.05, 0.19) : range(r, 0.08, 0.25), range(r, -0.06, 0.04)) : V(sg * (range(r, 0.01, hook ? 0.14 : 0.06) + (hook ? range(r, 0, 0.07) * (f.load ?? 0) : 0)), range(r, -0.03, 0.07) + (hook ? range(r, 0, 0.2) * (f.load ?? 0) : 0), range(r, 0, 0.09))), { pole: hook ? V(sg, range(r, 0, 0.7), 0.1) : undefined });
    return t0 + d;
  }

  headMove(type: HeadMoveType, t0: number): number {
    const r = this.r, ms = range(r, 180, 320), hold = range(r, 30, 180), back = range(r, 200, 350);
    const q: Turn = { t0, t1: t0 + ms, t2: t0 + ms + hold, t3: t0 + ms + hold + back, sh: 0, hip: 0, drop: 0, lean: 0, side: 0 };
    if (type === 'slipLeft') { q.side = range(r, 15, 24); q.lean = range(r, 4, 10); q.sh = range(r, -15, 15); q.drop = range(r, 0, 0.04); }
    if (type === 'slipRight') { q.side = -range(r, 15, 24); q.lean = range(r, 4, 10); q.sh = range(r, -15, 15); q.drop = range(r, 0, 0.04); }
    if (type === 'duck') { q.drop = range(r, 0.16, 0.28); q.lean = range(r, 5, 18); }
    if (type === 'roll') { q.drop = range(r, 0.16, 0.26); q.side = (r() < 0.5 ? 1 : -1) * range(r, 14, 22); q.lean = range(r, 5, 15); }
    if (type === 'pullBack') { q.lean = -range(r, 12, 20); }
    this.turn(q);
    this.heads.push({ t: t0 + ms, end: q.t3, type });
    return q.t3;
  }

  /** 33 true joint positions in the scene (metres, floor-independent; y down, hips near 0). */
  private body(t: number): Vec3[] {
    const { f } = this, ph = this.phase;
    let sh = 0, hip = 0, drop = 0, lean = 4, side = 0;
    for (const q of this.turns) { if (t <= q.t0 || t >= q.t3) continue; const b = bell(t, q); sh += q.sh * b; hip += q.hip * b; drop += q.drop * b; lean += q.lean * b; side += q.side * b; }
    sh = Math.max(-60, Math.min(70, sh));
    const w = t / 1000, TAU = Math.PI * 2;
    const bob = f.bounce * Math.abs(Math.sin(w * f.bounceHz * Math.PI + ph[0]));
    let k = 1; while (k < this.path.length - 1 && this.path[k].t < t) k++;
    const a = this.path[k - 1], b = this.path[k] ?? a;
    const u = b === a ? 0 : smooth(Math.max(0, Math.min(1, (t - a.t) / Math.max(1, b.t - a.t))));
    const px = a.x + (b.x - a.x) * u + (f.sway ? f.sway * Math.sin(w * f.swayHz! * TAU + ph[1]) : 0.02 * Math.sin(w * 0.7 * TAU + ph[1])), pz = a.z + (b.z - a.z) * u, face = a.yaw + (b.yaw - a.yaw) * u;
    sh += 4 * Math.sin(w * 0.5 * TAU + ph[2]); side += (2 + (f.sway ?? 0) * 40) * Math.sin(w * (f.swayHz ?? 0.45) * TAU + ph[3]); lean += 2 * Math.sin(w * 0.35 * TAU + ph[4]);
    const hipAt = V(px, drop - bob, pz);
    // upper body: lean about the hips, then facing
    const up = (p: Vec3) => add(yaw(roll(pitch(V(p.x, p.y - f.torso, p.z), -lean), side), face), hipAt);
    const P: Vec3[] = new Array(33);
    const sc = f.torso / 0.5;
    const L = yaw(V(f.hs, 0, 0), -f.blade + sh), R = yaw(V(-f.hs, 0, 0), -f.blade + sh);
    const head = (x: number, y: number, z: number) => up(add(yaw(V(x * sc, 0, z * sc), -f.blade * 0.15 + sh * 0.15), V(0, y * sc, 0)));
    P[0] = head(0, -0.19, -0.13);
    P[1] = head(0.015, -0.225, -0.12); P[2] = head(0.03, -0.225, -0.115); P[3] = head(0.045, -0.225, -0.105);
    P[4] = head(-0.015, -0.225, -0.12); P[5] = head(-0.03, -0.225, -0.115); P[6] = head(-0.045, -0.225, -0.105);
    P[7] = head(0.075, -0.205, -0.03); P[8] = head(-0.075, -0.205, -0.03);
    P[9] = head(0.025, -0.145, -0.115); P[10] = head(-0.025, -0.145, -0.115);
    P[11] = up(L); P[12] = up(R);
    for (const h of ['lead', 'rear'] as Hand[]) {
      const S = h === 'lead' ? L : R, n = h === 'lead' ? 5 : 8;
      const ws = this.wrist(h, t);
      // a hand in guard drifts a little and follows part of the shoulder turn
      const wob = V(Math.sin(w * 1.1 * TAU + ph[n]), Math.sin(w * 0.9 * TAU + ph[n + 1]), Math.sin(w * 0.8 * TAU + ph[n + 2]));
      let W = add(yaw(ws.p, sh * 0.12), mul(wob, f.fidget));
      const A = f.U + f.F;
      let d = sub(W, S), D = len(d);
      const dir = unit(d);
      const Dc = Math.max(Math.abs(f.U - f.F) + 0.06, Math.min(A * 0.992, D));
      if (Dc !== D) { W = add(S, mul(dir, Dc)); d = mul(dir, Dc); D = Dc; }
      const aa = (f.U * f.U - f.F * f.F + D * D) / (2 * D), hh = Math.sqrt(Math.max(0, f.U * f.U - aa * aa));
      const pole = unit(sub(ws.pole, mul(dir, dot(ws.pole, dir))));
      const E = add(add(S, mul(dir, aa)), mul(pole, hh));
      const [ei, wi, pi, ii, ti] = h === 'lead' ? [13, 15, 17, 19, 21] : [14, 16, 18, 20, 22];
      P[ei] = up(E); P[wi] = up(W);
      const fd = unit(sub(W, E));
      P[pi] = up(add(W, mul(fd, 0.07))); P[ii] = up(add(W, mul(fd, 0.08))); P[ti] = up(add(W, mul(fd, 0.05)));
    }
    const hp = (p: Vec3) => add(yaw(p, face - f.blade * 0.7 + hip), hipAt);
    P[23] = hp(V(f.hs * 0.55, 0, 0)); P[24] = hp(V(-f.hs * 0.55, 0, 0));
    const floor = f.leg;
    const foot = (p: Vec3) => add(yaw(p, face), V(px, 0, pz));
    const la = foot(V(f.hs * 0.95, floor, -0.2)), ra = foot(V(-f.hs * 0.95, floor - 0.02, 0.2));
    P[27] = la; P[28] = ra;
    const kneeOut = (hipP: Vec3, an: Vec3) => { const m = mix(hipP, an, 0.5), l = len(sub(hipP, an)), half = floor * 0.505; return add(m, yaw(V(0, 0, -Math.sqrt(Math.max(0, half * half - l * l / 4))), face)); };
    P[25] = kneeOut(P[23], la); P[26] = kneeOut(P[24], ra);
    P[29] = add(la, V(0, 0.03, 0.04)); P[30] = add(ra, V(0, 0.03, 0.04)); P[31] = add(la, V(0.01, 0.05, -0.12)); P[32] = add(ra, V(-0.01, 0.05, -0.12));
    return P;
  }

  /** Step back until head to hips is comfortably in shot, as the app makes people do. */
  frameUp(c: Camera): Camera {
    const P = this.body(0), tilt = -Math.atan2(0.15 + c.height - 1.0, c.dist) / rad * 0.6, focal = c.aspect < 1 ? 0.95 : 1.25;
    let dist = c.dist;
    for (; dist < 4.5; dist += 0.1) {
      const ok = [0, 11, 12, 15, 16, 23, 24].every((i) => {
        const q = yaw(P[i], c.yaw), e = pitch(V(q.x, q.y + (c.height - 1.0), q.z), tilt), Z = e.z + dist;
        const x = 0.5 + (focal * e.x) / Z / c.aspect, y = 0.5 + (focal * (e.y + 0.02)) / Z;
        return x > 0.14 && x < 0.86 && y > 0.09 && y < 0.93;
      });
      if (ok) break;
    }
    return { ...c, dist };
  }

  /** Film the scene. `lead-in` time is included; frames may be null (dropped by the tracker). */
  film(cam0: Camera, endMs: number, r: Rng): { t: number; frame: PoseFrame | null }[] {
    const out: { t: number; frame: PoseFrame | null }[] = [];
    const c = this.frameUp(cam0);
    const sp = this.f.stance === 'southpaw';
    const camPitch = Math.atan2(0.15 + c.height - 1.0, c.dist) / rad;
    const focal = c.aspect < 1 ? 0.95 : 1.25;
    const ou = new Float64Array(99), prev: (Vec3 | null)[] = new Array(33).fill(null);
    let fail: { kind: number; side: number; until: number } | null = null;
    const bias = Array.from({ length: 99 }, () => gauss(r) * 0.006 * c.noise);
    // which punches will fool the tracker into seeing someone's back, and for how long
    const spun = !c.turnRate ? [] : this.punches.filter((p) => r() < c.turnRate! * (p.base.endsWith('Uppercut') ? 0.15 : p.base === 'jab' ? 0.6 : 1))
      .map((p) => { const a = p.t + range(r, -65, 20), d = range(r, 25, 150); return { hand: p.hand, a, b: a + d, c: a + d + range(r, 20, 60) }; });
    // now and then it happens without any punch
    if (c.turnRate) for (let x = range(r, 2000, 30000); x < endMs; x += range(r, 8000, 40000)) spun.push({ hand: r() < 0.5 ? 'lead' : 'rear', a: x, b: x + range(r, 25, 120), c: x + 160 });
    // which ones pull the other hand's landmarks along as the fist passes in front of it
    const drags = !c.dragRate ? [] : this.punches.filter((p) => r() < c.dragRate! * (p.base.endsWith('Uppercut') ? 0.5 : 1))
      .map((p) => { const a = p.t + range(r, -70, 40); return { hand: p.hand, a, b: a + range(r, 25, 140), k: range(r, 0.25, 0.95), elbow: r() * 0.5 }; });
    let t = 0, lastT = -1;
    while (t < endMs) {
      const dt = lastT < 0 ? 33 : t - lastT;
      lastT = t;
      let P = this.body(t);
      if (sp) { const Q = P.map((p) => V(-p.x, p.y, p.z)); P = Q.map((_, i) => Q[MIRROR[i]]); }
      // into the camera: facing yaw, camera height, pitch
      const cam = P.map((p) => { const q = yaw(p, c.yaw); return pitch(V(q.x, q.y + (c.height - 1.0), q.z), -camPitch * 0.6); });
      // tracker's own smoothing lag (slow things untouched, fast arms trail)
      for (let i = 0; i < 33; i++) {
        const q = prev[i];
        const arm = i >= 13 && i <= 22;
        if (q) { const k = 1 - Math.exp(-dt / (arm ? c.lagMs : c.lagMs * 1.3)); cam[i] = mix(q, cam[i], k); }
        prev[i] = cam[i];
      }
      const hipC = mul(add(cam[23], cam[24]), 0.5);
      const shZ = (cam[11].z + cam[12].z) / 2;
      const est = cam.map((p) => ({ ...p }));
      const visA = new Array(33).fill(0.97);
      // occlusion: an arm behind the torso / the other arm is guessed, not seen
      for (const [s, e, w, far] of [[11, 13, 15, 12], [12, 14, 16, 11]] as const) {
        const hidden = cam[s].z > cam[far].z + 0.2 && Math.abs(cam[w].x - cam[far].x) < 0.22 && cam[w].z > cam[far].z - 0.12;
        const fast = len(sub(est[w], prev[w] ?? est[w])) > 0.08;
        if (hidden) { visA[w] = 0.32; visA[e] = 0.38; est[w] = add(est[w], V(0, 0, gauss(r) * 0.03)); }
        else if (fast) visA[w] = 0.6;
        const near = len(sub(cam[w], cam[far === 12 ? 16 : 15])) < 0.12;
        if (near) visA[w] = Math.min(visA[w], 0.75);
      }
      // short tracking failures
      if (!fail && r() < (c.failRate * dt) / 1000) fail = { kind: Math.floor(r() * 4), side: r() < 0.5 ? 0 : 1, until: t + range(r, 30, 130) };
      if (fail && t > fail.until) fail = null;
      if (fail) {
        const w = fail.side ? 16 : 15, o = fail.side ? 15 : 16;
        if (fail.kind === 0) { for (const [a, b] of [[13, 14], [15, 16], [17, 18], [19, 20], [21, 22]]) { const x = est[a]; est[a] = est[b]; est[b] = x; } }
        else if (fail.kind === 1) est[w] = { ...est[0] };
        else if (fail.kind === 2) est[w] = { ...est[o] };
        else est[w] = add(est[w], V(gauss(r) * 0.12, gauss(r) * 0.12, gauss(r) * 0.12));
        visA[w] = 0.55;
      }
      const dg = drags.find((q) => t >= q.a && t < q.b);
      if (dg) {
        const left = (dg.hand === 'lead') !== sp, w = left ? 15 : 16, k = dg.k * range(r, 0.7, 1.05);
        const by = mul(sub(est[w], est[left ? 16 : 15]), k), e = left ? 14 : 13;
        for (const i of left ? [16, 18, 20, 22] : [15, 17, 19, 21]) est[i] = add(est[i], by);
        est[e] = add(est[e], mul(by, dg.elbow));
      }
      const sn = spun.find((q) => t >= q.a && t < q.c);
      if (sn) turnRound(est, (sn.hand === 'lead') !== sp, t < sn.b ? range(r, 0.85, 1.05) : range(r, 0.2, 0.7), hipC, r);
      if (c.collapse) for (const [s, e, w, hand] of [[11, 13, 15, [15, 17, 19, 21]], [12, 14, 16, [16, 18, 20, 22]]] as const) {
        // an arm pointing at the lens is hidden behind its own fist: the tracker pulls it back towards the shoulder
        const d = sub(est[w], est[s]), at = Math.max(0, Math.min(1, (-d.z / (this.f.U + this.f.F) - 0.32) / 0.4)), k = smooth(at) * c.collapse;
        for (const i of hand) est[i] = add(est[i], V(0, 0, -d.z * 0.85 * k));
        est[e] = add(est[e], V(0, 0, -(est[e].z - est[s].z) * 0.3 * k));
      }
      const rho = Math.exp(-dt / 90), q = Math.sqrt(1 - rho * rho);
      const world: Landmark[] = [], image: Landmark[] = [];
      for (let i = 0; i < 33; i++) {
        const arm = i >= 13 && i <= 22;
        const sg = (arm ? 0.011 : i < 11 ? 0.005 : 0.007) * c.noise * (visA[i] < 0.5 ? 2 : 1);
        for (let a = 0; a < 3; a++) ou[i * 3 + a] = ou[i * 3 + a] * rho + q * gauss(r);
        const e = est[i];
        const nx = ou[i * 3] * sg + gauss(r) * sg * 0.35 + bias[i * 3], ny = ou[i * 3 + 1] * sg + gauss(r) * sg * 0.35 + bias[i * 3 + 1], nz = ou[i * 3 + 2] * sg * 2 + gauss(r) * sg * 0.7 + bias[i * 3 + 2] * 2;
        const zr = arm ? (shZ - hipC.z) * c.depth + (e.z - shZ) * c.depth * c.armDepth - (SIM.human && !sn ? (i === 13 || i === 14 ? 0.03 : 0.2) * (1 - c.armDepth) : 0) : (e.z - hipC.z) * c.depth;
        world.push({ x: e.x - hipC.x + nx, y: e.y - hipC.y + ny, z: zr + nz, visibility: visA[i] });
        const Z = Math.max(0.35, e.z + c.dist), ix = 0.5 + (focal * (e.x + nx)) / Z / c.aspect, iy = 0.5 + (focal * (e.y + ny + 0.02)) / Z;
        const off = ix < 0 || ix > 1 || iy < 0 || iy > 1;
        image.push({ x: ix, y: iy, z: zr + nz, visibility: off ? Math.min(visA[i], 0.2) : visA[i] });
        if (off) world[i].visibility = image[i].visibility;
      }
      out.push({ t, frame: r() < c.dropRate ? null : { t, world, image, aspect: c.aspect } });
      const step = 1000 / c.fps;
      t += Math.max(8, step * (1 + gauss(r) * c.jitter * 0.5)) + (r() < 0.004 ? range(r, 60, 200) : 0);
    }
    return out;
  }
}
/** The tracker sees a back instead of a chest: sides swap, depth flips. The elbows swap with them; the
 * fist that has crossed over keeps its own name. `k` = how far into that belief it is (0..1). */
function turnRound(est: Vec3[], left: boolean, k: number, hipC: Vec3, r: Rng) {
  const src = est.map((p) => ({ ...p })), n = () => gauss(r) * 0.03;
  const w = left ? 15 : 16, hand = left ? [15, 17, 19, 21] : [16, 18, 20, 22], hidden = left ? [16, 18, 20, 22] : [15, 17, 19, 21];
  const slip = r() * 0.5; // the hidden hand is a guess, drawn towards the one in front
  for (let i = 0; i < 25; i++) {
    const q = hand.includes(i) || hidden.includes(i) ? src[i] : src[MIRROR[i]], j = hidden.includes(i) ? slip : 0;
    est[i] = mix(src[i], V(q.x + n() + j * (src[w].x - q.x), q.y + n(), 2 * hipC.z - q.z + n()), k);
  }
}
const MIRROR: number[] = (() => { const m = Array.from({ length: 33 }, (_, i) => i); for (const [a, b] of [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]]) { m[a] = b; m[b] = a; } return m; })();

// ------------------------------------------------------------------------------------- rounds ---
const COMBOS: PunchBase[][] = [
  ['jab'], ['jab'], ['cross'], ['leadHook'], ['rearHook'], ['leadUppercut'], ['rearUppercut'],
  ['jab', 'jab'], ['jab', 'cross'], ['jab', 'cross'], ['jab', 'jab', 'cross'], ['jab', 'cross', 'leadHook'],
  ['cross', 'leadHook', 'cross'], ['jab', 'cross', 'leadHook', 'cross'], ['jab', 'rearUppercut', 'leadHook', 'cross'],
  ['leadUppercut', 'cross', 'leadHook'], ['jab', 'cross', 'leadUppercut', 'rearHook'], ['leadHook', 'rearHook'],
  ['jab', 'jab', 'cross', 'leadHook', 'cross'], ['cross', 'leadUppercut', 'cross', 'leadHook', 'rearUppercut', 'leadHook'],
];
/** Real rounds are full of these: the same hand flicked out again before it's really home. */
const JABS: PunchBase[][] = [['jab', 'jab'], ['jab', 'jab', 'cross'], ['jab', 'jab', 'jab'], ['jab', 'jab', 'jab', 'cross'], ['jab', 'cross', 'jab', 'jab'], ['jab', 'jab', 'leadHook'], ['cross', 'cross'], ['jab']];
const handOf = (b: PunchBase): Hand => (b === 'jab' || b === 'leadHook' || b === 'leadUppercut' ? 'lead' : 'rear');

/** Footwork: steps around, turning a little (or a lot) as the round goes on. */
function footwork(s: Scene, ms: number, maxYaw: number, r: Rng) {
  let t = 0, y = 0, x = 0, z = 0;
  const cl = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  while (t < ms) {
    const d = range(r, 350, 1400), v = range(r, 0, 0.45) * (d / 1000), a = r() * 2 * Math.PI; // up to 0.45 m/s
    t += d; y = cl(y + range(r, -25, 25) * Math.min(1, d / 700), maxYaw); x = cl(x + v * Math.cos(a), 0.35); z = cl(z + v * Math.sin(a), 0.3);
    s.walkTo(t, x, z, y);
  }
}

/** A stretch of shadow boxing: combos in mixed styles, head movement, footwork. */
export function boxingRound(seed: number, ms = 20000, opts: { fighter?: Fighter; camera?: Camera; styles?: PunchStyle[] } = {}) {
  const r = rng(seed), f = opts.fighter ?? randomFighter(r), c = opts.camera ?? randomCamera(r), s = new Scene(f, r);
  footwork(s, ms, r() < 0.3 ? 80 : 25, r);
  let t = 900;
  while (t < ms - 2500) {
    const combo = SIM.human && r() < 0.35 ? pick(r, JABS) : pick(r, COMBOS), flick = SIM.human && r() < 0.6;
    const style: PunchStyle = pick(r, opts.styles ?? ['snappy', 'snappy', 'snappy', 'arm', 'looping', 'short', 'lazy']);
    const overlap = range(r, 0.15, 0.95); // how far the last hand is on its way home when the next goes
    const free: Record<Hand, number> = { lead: 0, rear: 0 };
    let at = t;
    combo.forEach((b, i) => {
      const h = handOf(b), next = combo[i + 1], same = next && handOf(next) === h;
      at = Math.max(at, free[h]);
      // hooks and uppercuts get loaded; a straight mostly leaves straight from the guard
      if (f.telegraph && r() < (b === 'jab' || b === 'cross' ? f.telegraph * 0.35 : f.load ? 0.35 + 0.6 * f.load : f.telegraph)) at = s.windUp(b, at);
      const p = s.punch(b, at, style, r() < 0.15, same ? (flick ? range(r, 0.3, 0.85) : range(r, 0.6, 1)) : 1);
      free[h] = p.home;
      at = same ? p.home - (flick ? (p.home - p.land) * range(r, 0, 0.3) : 0) : p.land + (p.home - p.land) * overlap;
    });
    const done = Math.max(free.lead, free.rear);
    t = done + range(r, 150, 1300);
    if (f.restless && r() < f.restless) t = s.restless(done + range(r, 30, 300), t) + range(r, 60, 300);
    if (r() < 0.3 && t < ms - 2500) t = s.headMove(pick(r, ['slipLeft', 'slipRight', 'duck', 'roll', 'pullBack'] as const), t) + range(r, 120, 600);
  }
  return { seed, fighter: f, camera: c, frames: s.film(c, ms, r), punches: s.punches, heads: s.headTruth() };
}

// ------------------------------------------------------------------------- things that aren't ---
export const ACTIVITIES = ['walk', 'bounce', 'footwork', 'twist', 'headMoves', 'stretchUp', 'stretchAcross', 'stretchWide', 'gloves', 'wipeFace', 'drink', 'raiseHands', 'reachPhone', 'shakeOut', 'dropGuard', 'parry', 'bop'] as const;
export type Activity = (typeof ACTIVITIES)[number];

/** Someone in front of the camera who throws nothing at all. */
export function idleRound(kind: Activity, seed: number, ms = 12000, opts: { fighter?: Fighter; camera?: Camera } = {}) {
  const r = rng(seed), f = opts.fighter ?? randomFighter(r), c = opts.camera ?? randomCamera(r), s = new Scene(f, r);
  const out = V(0.2, 0.9, 0.3), outR = V(-0.2, 0.9, 0.3);
  const low: Record<Hand, Vec3> = { lead: V(0.24, 0.42, -0.05), rear: V(-0.24, 0.42, -0.02) };
  const both = (t: number, d: number, l: Vec3, rr: Vec3, pl?: Vec3) => { s.move('lead', t, d, l, { pole: pl }); s.move('rear', t, d, rr, { pole: pl && V(-pl.x, pl.y, pl.z) }); };
  let t = 700;
  if (kind === 'walk' || kind === 'shakeOut' || kind === 'reachPhone') both(50, 300, low.lead, low.rear, out);
  if (kind === 'walk') { let w = 0, x = 0; while (w < ms) { w += range(r, 900, 2000); x = range(r, -0.7, 0.7); s.walkTo(w, x, range(r, -0.4, 0.4), range(r, -90, 90)); } }
  else if (kind === 'footwork') footwork(s, ms, 60, r);
  else footwork(s, ms, 12, r);
  while (t < ms - 2600) {
    const h: Hand = r() < 0.5 ? 'lead' : 'rear', sg = h === 'lead' ? 1 : -1;
    const d = range(r, 220, 700);
    switch (kind) {
      case 'walk': { const p = range(r, 420, 620); both(t, p, add(low.lead, V(0, -0.04, -0.2)), add(low.rear, V(0, 0, 0.1)), out); both(t + p, p, add(low.lead, V(0, 0, 0.1)), add(low.rear, V(0, -0.04, -0.2)), out); t += 2 * p; break; }
      case 'bounce': case 'footwork': t += 1000; break;
      case 'twist': s.turn({ t0: t, t1: t + d, t2: t + d + 60, t3: t + 2 * d + 60, sh: range(r, -50, 50), hip: range(r, -20, 20), drop: 0, lean: 0, side: 0 }); t += 2 * d + range(r, 60, 500); break;
      case 'headMoves': t = s.headMove(pick(r, ['slipLeft', 'slipRight', 'duck', 'roll', 'pullBack'] as const), t) + range(r, 100, 600); break;
      case 'stretchUp': both(t, d + 200, V(0.1, -0.62, 0), V(-0.1, -0.62, 0), V(1, 0.2, 0)); both(t + d + 1000, d + 200, s.guardPos.lead, s.guardPos.rear); t += 2 * d + range(r, 1500, 2400); break;
      case 'stretchAcross': s.move(h, t, d + 250, V(-sg * 0.35, 0.02, -0.3), { pole: V(sg, 0, 0) }); s.home(h, t + d + 1100, d + 200); t += 2 * d + range(r, 1500, 2300); break;
      case 'stretchWide': both(t, d + 150, V(0.62, 0, 0.02), V(-0.62, 0, 0.02), out); both(t + d + 700, d + 150, s.guardPos.lead, s.guardPos.rear); t += 2 * d + range(r, 1200, 2000); break;
      case 'gloves': {
        if (t < 900) { both(t, 400, V(0.03, 0.18, -0.3), V(-0.03, 0.18, -0.28), V(1, 0.6, 0)); t += 450; }
        const p = range(r, 110, 240); s.move(h, t, p, V(sg * range(r, 0.02, 0.11), 0.18 + range(r, -0.05, 0.05), -0.28), { pole: V(sg, 0.6, 0) }); s.move(h, t + p, p, V(sg * 0.03, 0.18, -0.29), { pole: V(sg, 0.6, 0) }); t += 2 * p + range(r, 0, 250); break;
      }
      case 'wipeFace': { const p = range(r, 130, 260); s.move(h, t, d, V(sg * 0.08, -0.24, -0.15), { pole: V(sg, 0.6, 0) }); s.move(h, t + d, p, V(-sg * 0.06, -0.24, -0.16), { pole: V(sg, 0.6, 0) }); s.move(h, t + d + p, p, V(sg * 0.08, -0.23, -0.15), { pole: V(sg, 0.6, 0) }); s.home(h, t + d + 2 * p, d); t += 2 * d + 2 * p + range(r, 300, 900); break; }
      case 'drink': s.move(h, t, d + 200, low[h], { pole: h === 'lead' ? out : outR }); s.move(h, t + d + 500, d + 250, V(sg * 0.03, -0.16, -0.2), { pole: V(sg, 0.2, 0) }); s.move(h, t + 2 * d + 1700, d + 200, low[h], { pole: h === 'lead' ? out : outR }); s.home(h, t + 3 * d + 2200, d); t += 4 * d + 2500; break;
      case 'raiseHands': both(t, d, V(0.25, -0.55, -0.05), V(-0.25, -0.55, -0.05), V(1, 0.4, 0)); both(t + d + 500, d, s.guardPos.lead, s.guardPos.rear); t += 2 * d + range(r, 800, 1500); break;
      case 'reachPhone': s.walkTo(t + 900, 0, -0.5, 0); s.move(h, t + 500, d + 350, V(sg * 0.05, 0.1, -0.5)); s.move(h, t + 500 + d + 350 + 600, d + 250, low[h], { pole: h === 'lead' ? out : outR }); t += 2 * d + range(r, 1900, 2600); break;
      case 'shakeOut': { const p = range(r, 90, 130); both(t, p, add(low.lead, V(0.06, -0.05, -0.05)), add(low.rear, V(-0.06, -0.05, -0.05)), out); both(t + p, p, low.lead, low.rear, out); t += 2 * p; break; }
      case 'dropGuard': both(t, d, low.lead, low.rear, out); both(t + d + 500, range(r, 180, 400), s.guardPos.lead, s.guardPos.rear); t += d + range(r, 1200, 2200); break;
      case 'bop': t = s.restless(t, t + 1500); break;
      case 'parry': { const p = range(r, 90, 170), g = s.guardPos[h]; s.move(h, t, p, add(g, V(-sg * range(r, 0.05, 0.13), range(r, -0.02, 0.06), -range(r, 0, 0.07)))); s.home(h, t + p + 20, p * 1.4); t += 2.5 * p + range(r, 200, 900); break; }
    }
  }
  return { seed, kind, fighter: f, camera: c, frames: s.film(c, ms, r), heads: s.headTruth() };
}

/** The calibration flow, filmed: guard held for 5.5 s, then five of each punch. */
export function calibrationRound(f: Fighter, cam: Camera, seed: number) {
  const r = rng(seed), s = new Scene(f, r);
  const c: Camera = { ...cam, failRate: 0, dropRate: 0 };
  const order: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
  const guard = 5200; let t = guard + 300;
  const slots: { base: PunchBase; until: number }[] = [];
  for (const b of order) { for (let i = 0; i < 6; i++) t = s.punch(b, t, 'snappy').home + range(r, 350, 700); t += 300; slots.push({ base: b, until: t }); }
  return { frames: s.film(c, t + 500, r), slots };
}

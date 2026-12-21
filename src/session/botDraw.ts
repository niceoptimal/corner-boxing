// The pad holder: a 3D human (see three/figure.ts) holding focus mitts. This file turns the
// BotCombo state + time into a body pose and draws the 2D overlay on top (approach rings, grades,
// tell labels, banners).
//
// He has weight: hands, hips and shoulders are springs chasing their targets, so nothing pops, the
// pads snap up and settle, and a hit knocks the pad back through the arm into his shoulders. Feet
// stay planted until the body has moved away from them, then take a step.
import { displayToken } from '../engine/combos';
import type { AttackCue, BotCombo, ComboShow, MittCue, TellKind } from '../engine/padBot';
import type { PunchBase, Vec3 } from '../engine/types';
import type { Pose } from '../engine/synthPose';
import type { HandStyle } from '../three/figure';
import { bodyAt, build, stance, type Body } from '../three/technique';
import type { DemoMove } from '../ui/StickFigure';

export interface BotScene {
  stance: 'orthodox' | 'southpaw';
  beatMs: number;
  combo: BotCombo | null;
  /** he's showing a combination: throws it himself instead of holding for you */
  show?: ComboShow | null;
  /** how obvious tells are: 1 = teaching, 0.55 = subtle (high level) */
  tellAmp: number;
  /** show the tell's name on screen while it happens (learning mode) */
  labelTells: boolean;
  taggedAt: number;
  banner: { text: string; color: string; t: number } | null;
  resting: boolean;
  /** optional: a measured hit. side −1 = his right mitt (screen-left), +1 = his left; power 0..1; t = performance.now() */
  hit?: { side: number; power: number; t: number } | null;
}

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const lerp3 = (a: Vec3, b: Vec3, t: number) => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const ease = (t: number) => { t = clamp01(t); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

export const ACCENT = '#ffd400', GOOD = '#22e07a', BAD = '#ff3b3b';

/** Where the mitt goes for a punch (bot coords: MediaPipe, bot's left = +x, toward you = −z).
 * `side` −1 = the bot's right hand (screen-left), +1 = his left hand (screen-right).
 * Like a real pad holder: STRAIGHTS are caught diagonally — your jab goes into the mitt across
 * from your lead hand, held beside his face so you can still see him (or at the belly for 1B/2B),
 * angled toward your fist. HOOKS and UPPERCUTS are caught on the same side as the hand
 * throwing them: your lead hook lands on the mitt by his right ear, facing in. */
function mittSpot(base: PunchBase, body: boolean, leadSide: number): { p: Vec3; side: number; normal: Vec3 } {
  const lead = base === 'jab' || base === 'leadHook' || base === 'leadUppercut';
  const across = lead ? leadSide : -leadSide; // the mitt in front of the punching hand
  if (base === 'jab' || base === 'cross') {
    const s = -across; // diagonal
    return body
      ? { p: v(s * 0.13, -0.16, -0.36), side: s, normal: v(-s * 0.25, 0, -1) }
      : { p: v(s * 0.165, -0.56, -0.42), side: s, normal: v(-s * 0.25, 0, -1) };
  }
  const s = across;
  if (base === 'leadHook' || base === 'rearHook') {
    return body
      ? { p: v(s * 0.3, -0.15, -0.24), side: s, normal: v(-s * 0.85, 0, -0.65) }
      : { p: v(s * 0.32, -0.58, -0.28), side: s, normal: v(-s * 0.85, 0, -0.65) };
  }
  return { p: v(s * 0.14, -0.36, -0.38), side: s, normal: v(0, 0.85, -0.7) };
}

/** A damped spring on one value: `w` how fast (rad/s), `z` damping (1 = no overshoot). */
class Spring {
  x = 0; v = 0;
  step(to: number, w: number, z: number, dt: number) {
    for (let left = dt; left > 1e-6;) { // small steps keep it stable at low frame rates
      const h = Math.min(left, 0.006); left -= h;
      this.v += (w * w * (to - this.x) - 2 * z * w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  set(to: number) { this.x = to; this.v = 0; }
}
class Spring3 {
  x = new Spring(); y = new Spring(); z = new Spring();
  step(to: Vec3, w: number, z: number, dt: number) { this.x.step(to.x, w, z, dt); this.y.step(to.y, w, z, dt); this.z.step(to.z, w, z, dt); }
  set(to: Vec3) { this.x.set(to.x); this.y.set(to.y); this.z.set(to.z); }
  kick(x: number, y: number, z: number) { this.x.v += x; this.y.v += y; this.z.v += z; }
  get(): Vec3 { return v(this.x.x, this.y.x, this.z.x); }
}
interface Foot { at: Vec3; from: Vec3; to: Vec3; t0: number; lift: number }
interface State {
  last: number; hand: [Spring3, Spring3]; normal: [Spring3, Spring3];
  root: Spring3; lean: Spring3; hips: Spring; chest: Spring; drop: Spring; tilt: Spring; lift: Spring;
  /** 0 = left foot in front, 1 = right foot; `south` = where he's heading */
  turn: Spring; south: boolean; feet: [Foot, Foot]; stepped: number; effort: number; seen: WeakSet<MittCue>; hitT: number;
}
const states = new WeakMap<BotScene, State>();
/** Where his feet stand relative to his hips: [left (lead), right (rear)]. */
const STAND = [v(0.16, 0.86, -0.15), v(-0.17, 0.86, 0.15)] as const;
/** the same with his right foot in front, while he shows a southpaw how it goes */
const STAND_SOUTH = [v(0.17, 0.86, 0.15), v(-0.16, 0.86, -0.15)] as const;
const STEP_MS = 230;
const foot = (i: number): Foot => ({ at: { ...STAND[i] }, from: { ...STAND[i] }, to: { ...STAND[i] }, t0: -1e9, lift: 0 });

/** Smooth wandering of the body around the ring centre (metres). */
function wander(t: number): Vec3 {
  return v(0.085 * Math.sin(t * 0.11 * TAU) + 0.035 * Math.sin(t * 0.27 * TAU + 1.3), 0, 0.05 * Math.sin(t * 0.08 * TAU + 2.1) + 0.025 * Math.sin(t * 0.19 * TAU));
}

export interface BotFrame {
  pose: Pose;
  /** pass to Figure3D.setPose as they are: `mood` carries his face, breathing and gaze */
  hands: { left: HandStyle; right: HandStyle; mood?: { effort: number; exertion: number; watchViewer: number } };
  mitts: { side: number; cue: MittCue; lit: number }[];
  attack: AttackCue | null;
  /** the move he's showing right now, and on which side of the picture it lands */
  demo: { label: string; side: number; age: number } | null;
}

/** The body of the move he's showing, as a boxer in your stance. */
function showBody(sc: BotScene, now: number): { b: Body; i: number; move: DemoMove; side: number } | null {
  const s = sc.show;
  if (!s) return null;
  const i = s.index(now + SHOW_LAG_MS), tok = s.combo[i], south = sc.stance === 'southpaw';
  if (!tok) return { b: showStance(bodyAt('guard', 0), south), i, move: 'guard', side: 0 };
  const move: DemoMove = tok.kind === 'defense' ? tok.move : tok.target === 'body' && !tok.base.endsWith('Uppercut') ? (`${tok.base}Body` as DemoMove) : tok.base;
  const lead = tok.kind === 'punch' && tok.num % 2 === 1;
  const side = tok.kind === 'defense' ? 0 : (lead ? 1 : -1) * (south ? -1 : 1);
  return { b: showStance(bodyAt(move, s.progress(now + SHOW_LAG_MS, i), south), south), i, move, side };
}
/** the springs trail by about this much */
const SHOW_LAG_MS = 50;
/** bodyAt is always orthodox: mirror it for a southpaw. */
function showStance(b: Body, south: boolean): Body {
  const flip = (q: Vec3 | null | undefined) => (q ? v(-q.x, q.y, q.z) : null);
  if (!south) return { ...b, hips: b.hips * 0.8 };
  return { ...b, hips: -b.hips * 0.8, chest: -b.chest * 0.8, tilt: -b.tilt, lean: flip(b.lean)!, head: flip(b.head)!, liftL: b.liftR, liftR: b.liftL,
    lw: flip(b.rw), rw: flip(b.lw), lBend: flip(b.rBend) ?? undefined, rBend: flip(b.lBend) ?? undefined, headYaw: -(b.headYaw ?? 0) };
}

export function botFrame(sc: BotScene, now: number): BotFrame {
  const t = now / 1000;
  let st = states.get(sc);
  const fresh = !st || now < st.last || now - st.last > 250;
  if (!st) {
    const s3 = () => new Spring3();
    st = { last: now, hand: [s3(), s3()], normal: [s3(), s3()], root: s3(), lean: s3(), hips: new Spring(), chest: new Spring(), drop: new Spring(), tilt: new Spring(), lift: new Spring(), turn: new Spring(), south: false,
      feet: [foot(0), foot(1)], stepped: 0, effort: 0, seen: new WeakSet(), hitT: -1e9 };
    states.set(sc, st);
  }
  const dt = fresh ? 0 : (now - st.last) / 1000;
  st.last = now;

  const leadSide = sc.stance === 'orthodox' ? -1 : 1;
  const beat = ((now % sc.beatMs) / sc.beatMs) * TAU;
  const cues = sc.combo?.cues ?? [];
  const demo = sc.resting ? null : showBody(sc, now);
  const idleBetween = (!sc.combo && !demo) || sc.resting;
  const attack = cues.find((c): c is AttackCue => c.kind === 'attack' && now >= c.tellAt - 50 && now <= c.at + 650) ?? null;
  // His own swinging hand: a jab or lead hook comes from his lead (left) hand = +x.
  const atk = attack ? (attack.attack === 'jab' || attack.attack === 'leadHook' ? 1 : -1) : 0;
  const hook = !!attack && attack.attack.includes('Hook');
  const tellP = attack ? clamp01((now - attack.tellAt) / Math.max(1, attack.at - attack.tellAt)) : 0;
  const amp = attack ? sc.tellAmp * Math.sin(Math.min(1, tellP * 1.15) * Math.PI * 0.5) : 0;
  // the springs trail by about 85 ms, so the swing is aimed that much early and lands on time
  const strike = attack && !attack.feint ? clamp01((now + 85 - (attack.at - 230)) / 230) : 0;
  const after = attack && now > attack.at ? clamp01((now - attack.at) / 340) : 0;
  const dodged = !!attack && (attack.grade === 'perfect' || attack.grade === 'dodged');
  const thrown = strike > 0 ? ease(strike) * (1 - ease(after)) : 0;
  const tell = attack ? attack.tell : null;

  // --- where the body wants to be ---
  const bounce = (idleBetween ? 0.007 : 0.015) * (0.5 - 0.5 * Math.cos(beat));
  const sway = 0.016 * Math.sin(t * 0.37 * TAU) + 0.008 * Math.sin(t * 0.91 * TAU + 1);
  const root = wander(t);
  root.z += 0.1; // a little deeper in the ring, so his front boot stays in the picture
  root.z -= (tell === 'step' ? 0.2 * amp * (1 - after) : 0) + 0.26 * thrown;
  root.x += sway + (tell === 'weight' ? atk * 0.07 * amp * (1 - after) : 0);
  let hips = -20, chest = -14 + 3 * Math.sin(t * 0.21 * TAU), drop = 0.035 + bounce, tilt = 0, lift = 0;
  const lean = v(sway * 0.7, 0, -0.025);
  if (sc.resting) { hips = -12; chest = -8; drop = 0.015 + bounce * 0.4; lean.z = -0.01; }
  if (attack) {
    const k = 1 - after;
    if (tell === 'weight') lean.x += atk * 0.06 * amp * k;
    if (tell === 'dip') drop += 0.11 * amp * k;
    if (tell === 'shoulder') lift = 0.05 * amp * k * (0.7 + 0.3 * Math.sin(tellP * Math.PI * 4));
    // wind up: the swinging side loads back, then hips and chest turn through
    const wind = amp * k * (1 - ease(strike)) * (tell === 'cock' ? 1 : 0.45);
    chest += atk * 16 * wind - atk * (hook ? 44 : 38) * thrown;
    hips += atk * 8 * wind - atk * 24 * thrown;
    lean.z -= 0.07 * thrown;
  }

  if (demo) {
    hips = demo.b.hips; chest = demo.b.chest; drop = demo.b.drop + 0.01; tilt = demo.b.tilt; lift = 0;
    lean.x = demo.b.lean.x; lean.y = demo.b.lean.y; lean.z = demo.b.lean.z;
    root.x -= sway; root.z -= 0.04;
  }

  // --- hits: the pad is knocked back, the shoulder gives, the body rocks ---
  const hit = (side: number, power: number, spot: { normal: Vec3 } | null) => {
    const i = side > 0 ? 0 : 1, n = spot ? spot.normal : v(0, 0, -1), l = Math.hypot(n.x, n.y, n.z) || 1, k = 1.3 + 2.6 * power;
    st!.hand[i].kick((-n.x / l) * k, (-n.y / l) * k * 0.8 - 0.3 * power, (-n.z / l) * k);
    st!.chest.v += side * (90 + 170 * power);
    st!.lean.kick(0, 0, 0.18 + 0.4 * power);
    st!.drop.v += 0.12 * power;
    st!.effort = Math.max(st!.effort, 0.35 + 0.5 * power);
  };
  if (sc.hit && sc.hit.t !== st.hitT && !fresh) { if (now - sc.hit.t < 250) hit(sc.hit.side, clamp01(sc.hit.power), null); }
  if (sc.hit) st.hitT = sc.hit.t;
  for (const c of cues) {
    if (c.kind !== 'mitt' || !c.grade || st.seen.has(c)) continue;
    st.seen.add(c);
    if (fresh || now - (c.resolvedAt ?? 0) > 250 || (sc.hit && Math.abs(sc.hit.t - (c.resolvedAt ?? 0)) < 250)) continue;
    const pw = c.grade === 'perfect' ? 1 : c.grade === 'good' ? 0.75 : c.grade === 'flawed' ? 0.45 : 0;
    if (pw) { const spot = mittSpot(c.token.base, c.token.target === 'body', leadSide); hit(spot.side, pw, spot); }
  }

  // --- springs ---
  if (fresh) {
    st.root.set(root); st.lean.set(lean); st.hips.set(hips); st.chest.set(chest); st.drop.set(drop); st.tilt.set(tilt); st.lift.set(lift);
    for (let i = 0; i < 2; i++) { st.feet[i] = foot(i); st.feet[i].at.x += root.x; st.feet[i].at.z += root.z; }
  } else {
    const quick = strike > 0 || demo ? 26 : 11;
    st.root.step(root, strike > 0 ? 18 : 8, 1, dt); st.lean.step(lean, quick, 0.75, dt);
    st.hips.step(hips, quick, 0.85, dt); st.chest.step(chest, quick, 0.7, dt);
    st.drop.step(drop, demo ? 24 : 14, 0.8, dt); st.tilt.step(tilt, 12, 0.9, dt); st.lift.step(lift, 18, 0.8, dt);
  }
  st.effort += ((attack ? 0.35 * amp + 0.65 * thrown : demo && demo.side ? 0.45 : 0) - st.effort) * (1 - Math.exp(-dt * 7));

  // --- feet: planted, one step at a time, when the body has left them behind ---
  const rx = st.root.x.x, rz = st.root.z.x;
  const south = !!demo && sc.stance === 'southpaw', stand = south ? STAND_SOUTH : STAND;
  if (south !== st.south) { // both feet at once: the little hop boxers switch stance with
    st.south = south;
    st.feet.forEach((f, i) => {
      if (fresh) { f.at = v(rx + stand[i].x, stand[i].y, rz + stand[i].z); return; }
      f.from = { ...f.at }; f.to = f.at; f.t0 = now;
    });
    st.stepped = now;
  }
  if (fresh) st.turn.set(south ? 1 : 0); else st.turn.step(south ? 1 : 0, 16, 1, dt);
  st.feet.forEach((f, i) => {
    const k = (now - f.t0) / STEP_MS, want = v(rx + stand[i].x, stand[i].y, rz + stand[i].z);
    if (k < 1) {
      if (k < 0.6) f.to = want;
      f.at = lerp3(f.from, f.to, ease(k)); f.lift = Math.sin(k * Math.PI) * 0.035;
      return;
    }
    f.lift = 0;
    const off = Math.hypot(want.x - f.at.x, want.z - f.at.z), other = st!.feet[1 - i];
    if (!fresh && off > (strike > 0 ? 0.09 : 0.055) && now - other.t0 > STEP_MS && (now - st!.stepped > 300 || strike > 0)) {
      f.from = { ...f.at }; f.to = want; f.t0 = now; st!.stepped = now;
    }
  });

  // --- body ---
  const b: Body = stance();
  b.root = v(rx, 0, rz); b.hips = st.hips.x; b.chest = st.chest.x; b.drop = st.drop.x; b.tilt = st.tilt.x; b.lean = st.lean.get();
  b.liftL = atk > 0 ? st.lift.x : 0; b.liftR = atk < 0 ? st.lift.x : 0; b.tuck = 0.012;
  b.leadFoot = st.feet[0].at; b.rearFoot = st.feet[1].at; b.leadLift = st.feet[0].lift; b.rearLift = st.feet[1].lift;
  const sw = st.turn.x;
  b.leadPivot = 8 + 20 * sw; b.rearPivot = -28 + 20 * sw; b.rearHeel = 0.012 * (1 - sw) + 0.07 * thrown * (atk < 0 ? 1 : 0.4);
  b.head = v(0.012 * Math.sin(t * 0.23 * TAU + 2), 0.006 * Math.sin(t * 0.41 * TAU + 0.5), 0);
  if (tell === 'eyes') b.head = add(b.head, v(-atk * 0.03 * amp, 0.03 * amp, -0.03 * amp));

  if (demo) { b.liftL = demo.b.liftL; b.liftR = demo.b.liftR; b.tuck = demo.b.tuck; b.head = add(b.head, demo.b.head); }

  // --- hands: relative to the hips and the height of the chest ---
  const cy = st.drop.x - 0.45;
  const rel = (q: Vec3) => v(rx + q.x + st!.lean.x.x * 0.8, cy + 0.45 + q.y, rz + q.z);
  const idle = (s: number) => sc.resting
    ? rel(v(s * 0.25, -0.1 + 0.006 * Math.sin(t * 1.5 + s), -0.15))
    : rel(v(s * 0.215 + 0.012 * Math.cos(t * 1.7 + s), -0.40 + 0.014 * Math.sin(t * 1.7 + s), -0.28));
  const idleN = (s: number) => (sc.resting ? v(-s * 0.7, 0.35, -0.7) : v(-s * 0.3, 0.2, -1));
  const aim = [1, -1].map((s) => ({ p: idle(s), n: idleN(s), w: 9, z: 0.9, style: { kind: 'mitt' } as HandStyle }));
  const of = (s: number) => aim[s > 0 ? 0 : 1];
  // between combos he claps the mitts together now and then
  if (idleBetween && !sc.resting) {
    const ph = t % 5.2;
    if (ph < 0.62) {
      const k = Math.max(0, Math.sin((ph / 0.62) * TAU * 1.5 - 0.6)) * (ph < 0.6 ? 1 : 0);
      for (const s of [1, -1]) { const h = of(s); h.p = lerp3(rel(v(s * 0.15, -0.42, -0.34)), rel(v(s * 0.035, -0.42, -0.34)), k); h.n = v(-s, 0, -0.35); h.w = 24; h.z = 0.8; }
    }
  }
  const mitts: BotFrame['mitts'] = [];
  const firstOpen = cues.find((c) => !c.grade) ?? null;
  for (const c of cues) {
    if (c.kind !== 'mitt' || (c.grade && now - (c.resolvedAt ?? 0) >= 300)) continue;
    if (mitts.length >= 2) break;
    const spot = mittSpot(c.token.base, c.token.target === 'body', leadSide);
    if (mitts.some((m) => m.side === spot.side)) continue;
    const h = of(spot.side), lit = c === firstOpen ? 1 : 0.3;
    if (now >= c.at - sc.beatMs * 1.3) { // snaps up with a touch of overshoot, then holds firm for the punch
      const since = (now - (c.at - sc.beatMs * 1.3)) / 1000;
      h.p = rel(spot.p); h.n = spot.normal; h.w = c.grade ? 15 : 24; h.z = c.grade ? 0.5 : 0.72;
      if (!c.grade && now > c.at - 160) h.p.z -= 0.035 * ease((now - c.at + 160) / 160); // meets the punch
      else if (since < 0.07) h.p = add(h.p, v(0, 0.05, 0.06)); // small dip first
    }
    const col = c.grade === 'perfect' ? 0x22e07a : c.grade === 'good' ? 0x8be04a : c.grade ? 0xff3b3b : lit >= 1 ? 0xffd400 : 0xe8e8e8;
    h.style.color = col;
    h.style.glow = c.grade ? 0.45 : lit >= 1 ? 0.3 + 0.2 * Math.sin(now / 90) : 0;
    mitts.push({ side: spot.side, cue: c, lit });
  }
  if (attack) {
    const s = atk, h = of(s), k = ease(strike);
    if (tell === 'elbow' && hook) h.p = rel(v(s * (0.2 + 0.2 * amp), -0.54 - 0.05 * amp, -0.2));
    else if (tell === 'cock') h.p = rel(v(s * (0.2 + 0.04 * amp), -0.46, -0.28 + 0.2 * amp));
    else if (hook) h.p = rel(v(s * (0.22 + 0.14 * amp), -0.48 - 0.06 * amp, -0.24));
    h.n = v(0, 0, -1); h.w = 16;
    if (strike > 0) {
      const from = hook ? rel(v(s * 0.46, -0.6, -0.26)) : h.p, to = rel(v(hook ? -s * 0.06 : s * 0.02, -0.66, hook ? -0.62 : -0.74));
      h.p = lerp3(from, to, k);
      if (hook) h.p.x += s * Math.sin(k * Math.PI) * 0.14;
      h.w = 60; h.z = 0.9;
      if (after > 0) {
        if (dodged && after < 0.5) { // you slipped it: the swing sails on past where your head was
          h.p.x += (attack.move === 'slipLeft' ? 0.3 : attack.move === 'slipRight' ? -0.3 : 0) * after - (hook ? s * 0.5 * after : 0);
          h.p.z -= 0.12 * after;
        } else h.p = lerp3(h.p, idle(s), ease(after));
        h.w = 22;
      }
    }
    if (attack.feint && now > attack.at) { h.p = lerp3(h.p, idle(s), after); h.w = 20; }
    h.style.color = 0xff3b3b; h.style.glow = strike > 0 ? 0.5 * (1 - after) : 0.12 * amp;
    const g = of(-s); // the other mitt stays home and covers his chin
    if (!mitts.some((m) => m.side === -s)) g.p = lerp3(g.p, rel(v(-s * 0.13, -0.52, -0.24)), amp * (1 - after));
  }
  if (demo) for (const s of [1, -1]) { // he throws it himself, mitts on
    const h = of(s), q = s > 0 ? demo.b.lw : demo.b.rw, on = demo.side === s;
    if (!q) continue;
    h.p = v(rx + q.x, st.drop.x - demo.b.drop + q.y, rz + q.z);
    h.n = !on ? v(-s * 0.3, 0.1, -1) : demo.move.includes('Hook') ? v(-s * 0.8, 0, -0.6) : demo.move.includes('Upper') ? v(0, -0.8, -0.6) : v(0, 0, -1);
    h.w = 40; h.z = 0.95;
    if (on) { h.style.color = 0xffd400; h.style.glow = 0.35; }
  }
  // the springs run relative to the hips, so his hands travel with him when he steps
  const hip = v(rx, st.drop.x, rz), off = v(-rx, -st.drop.x, -rz);
  aim.forEach((h, i) => {
    h.p = add(h.p, off);
    if (fresh) { st!.hand[i].set(h.p); st!.normal[i].set(h.n); }
    else { st!.hand[i].step(h.p, h.w, h.z, dt); st!.normal[i].step(h.n, Math.min(h.w, 26), 0.9, dt); }
    h.style.normal = st!.normal[i].get();
  });
  b.lw = add(hip, st.hand[0].get()); b.rw = add(hip, st.hand[1].get());
  const up = (s: number) => (hook && atk === s ? Math.max(thrown, tell === 'elbow' ? amp * (1 - after) : 0) : 0);
  b.lBend = lerp3(v(0.45, 1, 0.3), v(1, -0.4, 0.3), up(1)); b.rBend = lerp3(v(-0.45, 1, 0.3), v(-1, -0.4, 0.3), up(-1));
  if (demo) { b.lBend = demo.b.lBend ?? b.lBend; b.rBend = demo.b.rBend ?? b.rBend; }

  return {
    pose: build(b),
    hands: { left: aim[0].style, right: aim[1].style, mood: { effort: clamp01(st.effort), exertion: sc.resting ? 0.75 : idleBetween ? 0.35 : 0.55, watchViewer: tell === 'eyes' ? 0.1 : 0.55 } },
    mitts, attack,
    demo: demo && demo.i >= 0 ? { label: displayToken(sc.show!.combo[demo.i]), side: demo.side, age: now - sc.show!.at[demo.i] } : null,
  };
}

const TELL_LABEL: Record<TellKind, string> = { shoulder: 'Shoulder!', cock: 'Hand back!', elbow: 'Elbow up!', weight: 'Weight shift!', dip: 'Knees dip!', eyes: 'Eyes!', step: 'Step in!' };
const FONT = (px: number) => `900 italic ${Math.round(px)}px -apple-system, "Arial Black", sans-serif`;

/** 2D overlay on top of the 3D bot. `mittAt(side)` = a mitt's screen position + radius. */
export function drawOverlay(ctx: CanvasRenderingContext2D, W: number, H: number, sc: BotScene, now: number, f: BotFrame,
  mittAt: (side: number) => { x: number; y: number; r: number }) {
  const unit = Math.min(W, H) / 5;
  ctx.clearRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const m of f.mitts) {
    const q = mittAt(m.side), c = m.cue, r = Math.max(18, q.r);
    const good = c.grade === 'perfect' || c.grade === 'good';
    const age = c.grade && c.resolvedAt ? now - c.resolvedAt : -1;
    ctx.save();
    if (age >= 0 && age < 110 && good) { // flash on impact
      ctx.globalAlpha = 1 - age / 110; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(q.x, q.y, r * (1.1 + age / 160), 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    }
    if (!c.grade && m.lit >= 1) { // the ring closes on the pad as the beat arrives; dark casing keeps it crisp
      const left = c.at - now, k = clamp01(left / (sc.beatMs * 1.5)), now_ = left < sc.beatMs * 0.25, w = Math.max(6, r * 0.17);
      const R = r * (1.25 + 2 * k);
      ctx.beginPath(); ctx.arc(q.x, q.y, R, 0, TAU);
      ctx.lineWidth = w + 5; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.stroke();
      ctx.lineWidth = w; ctx.strokeStyle = now_ ? GOOD : ACCENT; ctx.stroke();
      ctx.beginPath(); ctx.arc(q.x, q.y, r * 1.25, 0, TAU); ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.stroke();
    }
    if (age < 0) {
      ctx.globalAlpha = m.lit >= 1 ? 1 : 0.7;
      ctx.font = FONT(r * (m.lit >= 1 ? 1.45 : 1.05));
      ctx.lineWidth = Math.max(7, r * 0.22); ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
      const txt = displayToken(c.token);
      if (txt.length > 2) ctx.font = FONT(r * (m.lit >= 1 ? 0.8 : 0.6));
      ctx.strokeText(txt, q.x, q.y + r * 0.04); ctx.fillText(txt, q.x, q.y + r * 0.04);
    } else if (age < 700) {
      const k = age / 700, e = 1 - (1 - k) ** 3;
      if (good) {
        const n = c.grade === 'perfect' ? 16 : 10, col = c.grade === 'perfect' ? '#fff2a8' : ACCENT;
        ctx.lineCap = 'round';
        ctx.globalAlpha = (1 - k) ** 1.5; ctx.strokeStyle = col;
        for (let i = 0; i < n; i++) { // sparks fly out, slow down and shrink
          const h = Math.sin(i * 127.1 + c.at * 0.013) * 43758.5453, u = h - Math.floor(h);
          const ang = ((i + u * 0.8) / n) * TAU, d = r * (1 + e * (1.5 + 2.2 * u)), l = r * 0.55 * (1 - k) * (0.5 + u);
          ctx.lineWidth = Math.max(2, r * 0.11 * (1 - k));
          const dx = Math.cos(ang), dy = Math.sin(ang), fall = r * 1.2 * k * k;
          ctx.beginPath(); ctx.moveTo(q.x + dx * d, q.y + dy * d + fall); ctx.lineTo(q.x + dx * (d + l), q.y + dy * (d + l) + fall); ctx.stroke();
        }
        ctx.globalAlpha = (1 - k) ** 2 * 0.9; ctx.lineWidth = Math.max(2, r * 0.2 * (1 - k)); ctx.strokeStyle = '#fff';
        ctx.beginPath(); ctx.arc(q.x, q.y, r * (1.1 + 1.9 * e), 0, TAU); ctx.stroke();
      }
      const label = c.grade === 'perfect' ? 'PERFECT' : c.grade === 'good' ? ((c.offBy ?? 0) > 0 ? 'LATE' : 'EARLY') : c.grade === 'miss' ? 'MISS' : c.grade === 'flawed' ? 'FORM' : c.grade === 'wrong' ? 'WRONG' : '?';
      const pop = 1 + 0.35 * Math.max(0, 1 - age / 120), y = q.y - r * 2.1 - e * 26;
      ctx.globalAlpha = k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45;
      ctx.font = FONT(unit * 0.36 * pop);
      const x = Math.max(ctx.measureText(label).width / 2 + 8, Math.min(W - ctx.measureText(label).width / 2 - 8, q.x));
      ctx.lineWidth = 8; ctx.strokeStyle = '#000';
      ctx.fillStyle = c.grade === 'perfect' ? GOOD : c.grade === 'good' ? ACCENT : BAD;
      ctx.strokeText(label, x, y); ctx.fillText(label, x, y);
    }
    ctx.restore();
  }
  if (sc.show && !sc.resting) {
    ctx.font = FONT(unit * 0.36);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 7; ctx.fillStyle = ACCENT;
    ctx.strokeText('WATCH', W / 2, H * 0.19); ctx.fillText('WATCH', W / 2, H * 0.19);
    const d = f.demo;
    if (d && d.age > -60) { // the call pops up where the punch lands
      const q = d.side ? mittAt(d.side) : { x: W / 2, y: H * 0.3, r: 30 }, r = Math.max(18, q.r), pop = 1 + 0.35 * Math.max(0, 1 - (d.age + 60) / 120);
      ctx.font = FONT(r * (d.label.length > 2 ? 0.95 : 1.6) * pop);
      ctx.lineWidth = Math.max(7, r * 0.22); ctx.fillStyle = '#fff';
      const x = Math.max(ctx.measureText(d.label).width / 2 + 8, Math.min(W - ctx.measureText(d.label).width / 2 - 8, q.x));
      ctx.strokeText(d.label, x, q.y); ctx.fillText(d.label, x, q.y);
    }
  }
  const a = f.attack;
  if (a && sc.labelTells && now < a.at + 400) {
    ctx.font = FONT(unit * 0.36);
    ctx.fillStyle = BAD; ctx.strokeStyle = '#000'; ctx.lineWidth = 7;
    const txt = TELL_LABEL[a.tell].toUpperCase();
    ctx.strokeText(txt, W / 2, H * 0.14); ctx.fillText(txt, W / 2, H * 0.14);
  }
  if (now - sc.taggedAt < 320) {
    ctx.fillStyle = `rgba(255,30,30,${0.45 * (1 - (now - sc.taggedAt) / 320)})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (sc.banner && now - sc.banner.t < 900) {
    const k = (now - sc.banner.t) / 900;
    ctx.save();
    ctx.globalAlpha = 1 - k * k;
    ctx.font = FONT(unit * 0.7 * (1 + 0.15 * (1 - k)));
    ctx.lineWidth = 10; ctx.strokeStyle = '#000'; ctx.fillStyle = sc.banner.color;
    ctx.strokeText(sc.banner.text, W / 2, H * 0.27 - k * 30); ctx.fillText(sc.banner.text, W / 2, H * 0.27 - k * 30);
    ctx.restore();
  }
}

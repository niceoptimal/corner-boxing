// The pad holder: a 3D human (see three/figure.ts) holding focus mitts. This file turns the
// BotCombo state + time into a body pose (pure function of state and time), and draws the 2D
// overlay on top (approach rings, grades, tell labels, banners).
//
// He moves like a person: breathes, bounces on the beat, sways and drifts around with real
// foot steps, glances about, taps his mitts together between combos, steps in to swing.
import type { AttackCue, BotCombo, Cue, MittCue, TellKind } from '../engine/padBot';
import type { PunchBase, Vec3 } from '../engine/types';
import { LM } from '../engine/landmarks';
import { FORE, UPPER, guardPose, type Pose } from '../engine/synthPose';
import type { HandStyle } from '../three/figure';

export interface BotScene {
  stance: 'orthodox' | 'southpaw';
  beatMs: number;
  combo: BotCombo | null;
  /** how obvious tells are: 1 = teaching, 0.55 = subtle (high level) */
  tellAmp: number;
  /** show the tell's name on screen while it happens (learning mode) */
  labelTells: boolean;
  taggedAt: number;
  banner: { text: string; color: string; t: number } | null;
  resting: boolean;
}

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => v(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, s: number) => v(a.x * s, a.y * s, a.z * s);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const lerp3 = (a: Vec3, b: Vec3, t: number) => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const ease = (t: number) => { t = clamp01(t); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

export const ACCENT = '#ffd400', GOOD = '#22e07a', BAD = '#ff3b3b';

/** Where the mitt goes for a punch (bot coords: MediaPipe, bot's left = +x, toward you = −z).
 * `side` −1 = the bot's right hand (screen-left), +1 = his left hand (screen-right).
 * Like a real pad holder: STRAIGHTS are caught diagonally — your jab goes into the mitt across
 * from your lead hand, held near his centre line in front of his face (or belly for 1B/2B),
 * angled toward your fist. HOOKS and UPPERCUTS are caught on the same side as the hand
 * throwing them: your lead hook lands on the mitt by his right ear, facing in. */
function mittSpot(base: PunchBase, body: boolean, leadSide: number): { p: Vec3; side: number; normal: Vec3 } {
  const lead = base === 'jab' || base === 'leadHook' || base === 'leadUppercut';
  const across = lead ? leadSide : -leadSide; // the mitt in front of the punching hand
  if (base === 'jab' || base === 'cross') {
    const s = -across; // diagonal
    return body
      ? { p: v(s * 0.07, -0.16, -0.34), side: s, normal: v(-s * 0.3, 0, -1) }
      : { p: v(s * 0.07, -0.6, -0.4), side: s, normal: v(-s * 0.3, 0, -1) };
  }
  const s = across;
  if (base === 'leadHook' || base === 'rearHook') {
    return body
      ? { p: v(s * 0.3, -0.15, -0.2), side: s, normal: v(-s, 0, -0.45) }
      : { p: v(s * 0.33, -0.6, -0.24), side: s, normal: v(-s, 0, -0.45) };
  }
  return { p: v(s * 0.1, -0.38, -0.36), side: s, normal: v(0, 1, -0.45) };
}

/** Two-bone IK (target clamped to reach). `bend` hints which way the elbow points. */
function armIK(sh: Vec3, target: Vec3, bend: Vec3): { elbow: Vec3; wrist: Vec3 } {
  let d = sub(target, sh);
  const reach = (UPPER + FORE) * 0.985;
  const dl0 = Math.max(1e-4, len(d));
  if (dl0 > reach) d = mul(d, reach / dl0);
  const dl = Math.max(1e-4, len(d));
  const u = mul(d, 1 / dl);
  const along = (UPPER * UPPER - FORE * FORE + dl * dl) / (2 * dl);
  const h = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
  const dot = bend.x * u.x + bend.y * u.y + bend.z * u.z;
  let bp = sub(bend, mul(u, dot));
  bp = mul(bp, 1 / (len(bp) || 1));
  return { elbow: add(add(sh, mul(u, along)), mul(bp, h)), wrist: add(sh, d) };
}

/** Smooth wandering of the body around the ring centre (metres). */
function wander(t: number): Vec3 {
  return v(
    0.1 * Math.sin(t * 0.11 * TAU) + 0.05 * Math.sin(t * 0.27 * TAU + 1.3),
    0,
    0.06 * Math.sin(t * 0.08 * TAU + 2.1) + 0.03 * Math.sin(t * 0.19 * TAU),
  );
}

/** Feet step instead of sliding: each foot jumps to the body's position every 1.3 s
 * (alternating), lifting during the 0.24 s step. Returns offset + lift for a foot. */
function footStep(t: number, phase: number): { off: Vec3; lift: number } {
  const P = 1.3, D = 0.24;
  const k = Math.floor((t - phase) / P);
  const t0 = k * P + phase, into = t - t0;
  const from = wander(t0), to = wander(t0 + P);
  if (into < D) {
    const e = ease(into / D);
    return { off: lerp3(from, to, e), lift: Math.sin((into / D) * Math.PI) * 0.045 };
  }
  return { off: to, lift: 0 };
}

export interface BotFrame {
  pose: Pose;
  hands: { left: HandStyle; right: HandStyle };
  mitts: { side: number; cue: MittCue; lit: number }[];
  attack: AttackCue | null;
}

export function botFrame(sc: BotScene, now: number): BotFrame {
  const t = now / 1000;
  const p: Pose = guardPose();
  const leadSide = sc.stance === 'orthodox' ? -1 : 1;
  const beatPh = ((now % sc.beatMs) / sc.beatMs) * TAU;
  const cues = sc.combo?.cues ?? [];
  const idleBetween = !sc.combo || sc.resting;
  const attack = cues.find((c): c is AttackCue => c.kind === 'attack' && now >= c.tellAt - 50 && now <= c.at + 650) ?? null;
  // The bot's own hand that swings: a jab/lead hook comes from his lead (left) hand = +x.
  const atkSide = attack ? (attack.attack === 'jab' || attack.attack === 'leadHook' ? 1 : -1) : 0;
  const tellP = attack ? clamp01((now - attack.tellAt) / Math.max(1, attack.at - attack.tellAt)) : 0;
  const amp = attack ? sc.tellAmp * Math.sin(Math.min(1, tellP * 1.15) * Math.PI * 0.5) : 0;
  const strikeP = attack && !attack.feint ? (now < attack.at - 230 ? 0 : clamp01((now - (attack.at - 230)) / 230)) : 0;
  const isFoot = (i: number) => i >= LM.leftAnkle;
  const each = (fn: (i: number, q: Vec3) => Vec3) => { for (const k of Object.keys(p)) { const i = +k; p[i] = fn(i, p[i]); } };

  // --- living body: bounce on the beat, breathing, sway, glances ---
  const bounce = (idleBetween ? 0.006 : 0.016) * (0.5 - 0.5 * Math.cos(beatPh));
  const breath = 0.006 * Math.sin(t * 0.27 * TAU);
  const sway = 0.02 * Math.sin(t * 0.37 * TAU) + 0.01 * Math.sin(t * 0.91 * TAU + 1);
  each((i, q) => {
    if (isFoot(i)) return q;
    if (i === LM.leftKnee || i === LM.rightKnee) return v(q.x + sway * 0.4, q.y + bounce * 0.5, q.z - bounce * 0.8);
    const upper = i < LM.leftHip ? 1 : 0.5;
    return v(q.x + sway * upper, q.y + bounce - (i <= LM.rightShoulder && i >= LM.leftShoulder ? breath : 0), q.z);
  });
  // head: glances and small nods (eyes stay on you most of the time)
  const look = v(0.018 * Math.sin(t * 0.23 * TAU + 2) + 0.01 * Math.sin(t * 0.61 * TAU), 0.008 * Math.sin(t * 0.41 * TAU + 0.5), 0);
  for (let i = 0; i <= 10; i++) p[i] = add(p[i], look);

  // --- footwork: drift around, feet step ---
  const root = wander(t);
  const fl = footStep(t, 0), fr = footStep(t, 0.65);
  each((i, q) => {
    if (!isFoot(i)) return add(q, root);
    const left = i === LM.leftAnkle || i === LM.leftHeel || i === LM.leftFoot;
    const f = left ? fl : fr;
    return v(q.x + f.off.x, q.y - f.lift, q.z + f.off.z);
  });

  // --- tells & strike body motion ---
  if (attack) {
    const T = attack.tell;
    if (T === 'weight') each((i, q) => (isFoot(i) ? q : v(q.x + atkSide * 0.09 * amp * (i >= LM.leftHip ? 0.5 : 1), q.y, q.z)));
    if (T === 'dip') each((i, q) => (isFoot(i) ? q : (i === LM.leftKnee || i === LM.rightKnee) ? v(q.x, q.y + 0.06 * amp, q.z - 0.09 * amp) : v(q.x, q.y + 0.12 * amp, q.z)));
    if (T === 'eyes') for (let i = 0; i <= 10; i++) p[i] = v(p[i].x - atkSide * 0.03 * amp, p[i].y + 0.03 * amp, p[i].z - 0.04 * amp);
    if (T === 'shoulder') {
      const si = atkSide > 0 ? LM.leftShoulder : LM.rightShoulder;
      p[si] = add(p[si], v(0, -0.05 * amp * (0.6 + 0.4 * Math.sin(tellP * Math.PI * 4)), -0.07 * amp));
    }
    // step in: towards you (−z) during a 'step' tell, and always while striking
    const step = (T === 'step' ? 0.22 * amp : 0) + 0.3 * ease(strikeP);
    if (step) each((i, q) => {
      const front = atkSide > 0 ? (i === LM.leftAnkle || i === LM.leftHeel || i === LM.leftFoot) : (i === LM.rightAnkle || i === LM.rightHeel || i === LM.rightFoot);
      return isFoot(i) && !front ? v(q.x, q.y, q.z - step * 0.4) : v(q.x, q.y, q.z - step);
    });
    if (strikeP > 0) {
      // shoulders and hips turn into the punch
      const r = -atkSide * 0.55 * ease(strikeP);
      const c = { x: (p[LM.leftHip].x + p[LM.rightHip].x) / 2, z: (p[LM.leftHip].z + p[LM.rightHip].z) / 2 };
      for (const [i, k] of [[LM.leftShoulder, 1], [LM.rightShoulder, 1], [LM.leftHip, 0.5], [LM.rightHip, 0.5]] as const) {
        const q = p[i], a = r * k, x = q.x - c.x, z = q.z - c.z;
        p[i] = v(c.x + x * Math.cos(a) - z * Math.sin(a), q.y, c.z + x * Math.sin(a) + z * Math.cos(a));
      }
    }
  }

  // --- hands ---
  const chest = (p[LM.leftShoulder].y + p[LM.rightShoulder].y) / 2;
  const base = v((p[LM.leftHip].x + p[LM.rightHip].x) / 2, 0, (p[LM.leftHip].z + p[LM.rightHip].z) / 2);
  const rel = (q: Vec3) => v(base.x + q.x, chest + 0.45 + q.y, base.z + q.z);
  const idle = (s: number) => {
    if (sc.resting) return rel(v(s * 0.24, -0.08, -0.12));
    const circ = 0.012;
    return rel(v(s * 0.21 + circ * Math.cos(t * 1.7 + s), -0.38 + circ * Math.sin(t * 1.7 + s), -0.26));
  };
  // idle mitts angle slightly in and down towards you, like a real pad holder's
  const idleN = (s: number) => v(-s * 0.3, 0.25, -1);
  const target: Record<number, { t: Vec3; style: HandStyle; bendUp?: boolean }> = {
    [-1]: { t: idle(-1), style: { kind: 'mitt', normal: idleN(-1) } },
    [1]: { t: idle(1), style: { kind: 'mitt', normal: idleN(1) } },
  };
  // between combos he taps the mitts together now and then
  if (idleBetween && !sc.resting) {
    const ph = t % 3.4;
    if (ph < 0.32) {
      const k = Math.sin((ph / 0.32) * Math.PI);
      for (const s of [-1, 1]) target[s].t = lerp3(target[s].t, rel(v(s * 0.06, -0.52, -0.3)), k);
      target[-1].style.normal = v(0.8, 0, -0.5); target[1].style.normal = v(-0.8, 0, -0.5);
    }
  }

  const mitts: BotFrame['mitts'] = [];
  const firstOpen = cues.find((c) => !c.grade) ?? null;
  const shown = cues.filter((c): c is MittCue => c.kind === 'mitt' && (!c.grade || now - (c.resolvedAt ?? 0) < 300));
  for (const c of shown.slice(0, 3)) {
    const spot = mittSpot(c.token.base, c.token.target === 'body', leadSide);
    if (mitts.some((m) => m.side === spot.side)) continue;
    const rise = ease((now - (c.at - sc.beatMs * 1.3)) / 200);
    let tp = lerp3(idle(spot.side), rel(spot.p), rise);
    // pads "give" when hit
    if (c.grade && c.resolvedAt && (c.grade === 'perfect' || c.grade === 'good' || c.grade === 'flawed')) {
      tp = add(tp, v(0, 0, Math.sin(clamp01((now - c.resolvedAt) / 240) * Math.PI) * 0.11));
    }
    const lit = c === firstOpen ? 1 : 0.3;
    const col = c.grade === 'perfect' ? 0x22e07a : c.grade === 'good' ? 0x8be04a : c.grade ? 0xff3b3b : lit >= 1 ? 0xffd400 : 0xe8e8e8;
    target[spot.side] = {
      t: tp,
      style: { kind: 'mitt', normal: lerp3(idleN(spot.side), spot.normal, rise), color: col, glow: c.grade ? 0.45 : lit >= 1 ? 0.35 + 0.25 * Math.sin(now / 90) : 0 },
    };
    mitts.push({ side: spot.side, cue: c, lit });
  }

  if (attack) {
    const s = atkSide;
    const hook = attack.attack.includes('Hook');
    let tp = idle(s);
    const T = attack.tell;
    if (T === 'elbow' && hook) tp = rel(v(s * (0.16 + 0.22 * amp), -0.55 - 0.06 * amp, -0.2));
    if (T === 'cock') tp = rel(v(s * (0.17 + 0.03 * amp), -0.47 + 0.04 * amp, -0.28 + 0.2 * amp));
    if (strikeP > 0) {
      const k = ease(strikeP);
      const tgt = rel(v(hook ? -s * 0.05 : s * 0.03, -0.66, -0.9));
      const from = hook ? rel(v(s * 0.45, -0.6, -0.25)) : tp;
      tp = hook ? add(lerp3(from, tgt, k), v(s * Math.sin(k * Math.PI) * 0.2, 0, 0)) : lerp3(from, tgt, k);
      if (attack.grade && now > attack.at) {
        const after = clamp01((now - attack.at) / 320);
        if (attack.grade === 'perfect' || attack.grade === 'dodged') {
          // you slipped it: the swing sails on past where your head was
          const dx = attack.move === 'slipLeft' ? 0.5 : attack.move === 'slipRight' ? -0.5 : 0;
          tp = add(tp, v(dx * after - (hook ? s * 0.4 * after : 0), attack.move === 'duck' || attack.move === 'roll' ? 0 : -0.05 * after, -0.3 * after));
        } else tp = lerp3(tp, idle(s), ease(after));
      }
    }
    if (attack.feint && now > attack.at) tp = lerp3(tp, idle(s), clamp01((now - attack.at) / 220));
    target[s] = { t: tp, style: { kind: 'mitt', normal: v(0, 0, -1), color: 0xff3b3b, glow: strikeP > 0 ? 0.5 : 0 }, bendUp: hook };
  }

  // arms via IK; bot's left = +x
  for (const s of [-1, 1]) {
    const sh = p[s > 0 ? LM.leftShoulder : LM.rightShoulder];
    const tg = target[s];
    const a = armIK(sh, tg.t, tg.bendUp ? v(s, -0.5, 0.4) : v(s * 0.8, 0.9, 0.25));
    p[s > 0 ? LM.leftElbow : LM.rightElbow] = a.elbow;
    p[s > 0 ? LM.leftWrist : LM.rightWrist] = a.wrist;
  }

  return { pose: p, hands: { left: target[1].style, right: target[-1].style }, mitts, attack };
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
    const q = mittAt(m.side);
    const r = Math.max(14, q.r);
    const c = m.cue;
    ctx.save();
    ctx.font = FONT(r * 0.95);
    ctx.lineWidth = 6; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
    const txt = `${c.token.num}${c.token.target === 'body' ? 'B' : ''}`;
    ctx.strokeText(txt, q.x, q.y); ctx.fillText(txt, q.x, q.y);
    if (!c.grade && m.lit >= 1) {
      const dt = c.at - now;
      const k = clamp01(dt / (sc.beatMs * 1.5));
      ctx.strokeStyle = dt < sc.beatMs * 0.25 ? GOOD : ACCENT;
      ctx.lineWidth = Math.max(5, r * 0.14);
      ctx.beginPath(); ctx.arc(q.x, q.y, r * (1.2 + 2 * k), 0, TAU); ctx.stroke();
    }
    if (c.grade && c.resolvedAt && now - c.resolvedAt < 700) {
      const k = (now - c.resolvedAt) / 700;
      const label = c.grade === 'perfect' ? 'PERFECT' : c.grade === 'good' ? ((c.offBy ?? 0) > 0 ? 'LATE' : 'EARLY') : c.grade === 'miss' ? 'MISS' : c.grade === 'flawed' ? 'FORM' : c.grade === 'wrong' ? 'WRONG' : '?';
      ctx.globalAlpha = 1 - k;
      ctx.font = FONT(unit * 0.3);
      ctx.fillStyle = c.grade === 'perfect' ? GOOD : c.grade === 'good' ? ACCENT : BAD;
      ctx.strokeText(label, q.x, q.y - r * 1.8 - k * 30); ctx.fillText(label, q.x, q.y - r * 1.8 - k * 30);
      if (c.grade === 'perfect' || c.grade === 'good') {
        ctx.strokeStyle = ACCENT; ctx.lineWidth = 4;
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU, r1 = r * (1.2 + k * 1.4), r2 = r * (1.5 + k * 1.9);
          ctx.beginPath(); ctx.moveTo(q.x + Math.cos(a) * r1, q.y + Math.sin(a) * r1); ctx.lineTo(q.x + Math.cos(a) * r2, q.y + Math.sin(a) * r2); ctx.stroke();
        }
      }
    }
    ctx.restore();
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

/** Cue label for the HUD chips. */
export function cueLabel(c: Cue): string {
  if (c.kind === 'mitt') return `${c.token.num}${c.token.target === 'body' ? 'B' : ''}`;
  return c.feint ? 'FEINT' : c.attack.includes('Hook') ? 'ROLL' : 'SLIP';
}

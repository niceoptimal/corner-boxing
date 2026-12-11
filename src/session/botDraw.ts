// Draws the pad-holder bot: a robotic exoskeleton holding focus mitts, with tells and swings.
// Pure canvas drawing from the BotCombo state + time. Big and high-contrast: read from 2-3 m.
import type { AttackCue, BotCombo, Cue, MittCue, TellKind } from '../engine/padBot';
import type { PunchBase } from '../engine/types';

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

type V3 = { x: number; y: number; z: number };
const v = (x: number, y: number, z = 0): V3 => ({ x, y, z });
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number) => v(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t));
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const ease = (t: number) => { t = clamp01(t); return t * t * (3 - 2 * t); };

const ACCENT = '#ffd400', GOOD = '#22e07a', BAD = '#ff3b3b';
const METAL = '#3a3f4a', METAL_D = '#23262d', METAL_L = '#6b7383';

/** Where each punch should land, in bot space (x screen-right, y down, z toward you).
 * `side` = -1 for screen-left. The user's lead hand is on screen-left when orthodox (mirror view). */
function mittSpot(base: PunchBase, body: boolean, leadSide: number): { p: V3; side: number; kind: 'face' | 'hook' | 'upper' } {
  const lead = base === 'jab' || base === 'leadHook' || base === 'leadUppercut';
  const side = lead ? leadSide : -leadSide;
  let p: V3, kind: 'face' | 'hook' | 'upper' = 'face';
  if (base === 'jab' || base === 'cross') p = v(side * 0.32, -0.95, 0.45);
  else if (base === 'leadHook' || base === 'rearHook') { p = v(side * 0.95, -0.9, 0.2); kind = 'hook'; }
  else { p = v(side * 0.3, -0.25, 0.45); kind = 'upper'; }
  if (body) p = v(side * (kind === 'hook' ? 0.75 : 0.35), 0.3, 0.3);
  return { p, side, kind };
}

export function drawBot(ctx: CanvasRenderingContext2D, W: number, H: number, sc: BotScene, now: number) {
  const unit = Math.min(W / 3.3, H / 5.6);
  const cx = W / 2, cy = H * 0.5;
  const leadSide = sc.stance === 'orthodox' ? -1 : 1;
  // The bot faces you, so its lead (left) hand is on screen-right.
  const botLead = 1;

  // ---------- background ----------
  const shake = now - sc.taggedAt < 350 ? (1 - (now - sc.taggedAt) / 350) * unit * 0.12 : 0;
  ctx.save();
  if (shake) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  const bg = ctx.createRadialGradient(cx, cy - unit, unit * 0.3, cx, cy, Math.max(W, H) * 0.8);
  bg.addColorStop(0, '#2a2610'); bg.addColorStop(0.45, '#121214'); bg.addColorStop(1, '#050506');
  ctx.fillStyle = bg; ctx.fillRect(-20, -20, W + 40, H + 40);
  // ring ropes
  for (let i = 0; i < 3; i++) {
    const y = cy + unit * (0.1 + i * 0.42);
    ctx.strokeStyle = i === 1 ? 'rgba(255,212,0,.25)' : 'rgba(255,255,255,.12)';
    ctx.lineWidth = unit * 0.04;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.quadraticCurveTo(cx, y + unit * 0.08, W, y); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,.04)';
  ctx.beginPath(); ctx.ellipse(cx, cy + unit * 2.25, unit * 1.6, unit * 0.25, 0, 0, Math.PI * 2); ctx.fill();

  // ---------- body motion (beat bob + tells) ----------
  const beatPh = ((now % sc.beatMs) / sc.beatMs) * Math.PI * 2;
  let bodyX = 0, bodyY = Math.sin(beatPh) * 0.035, bodyScale = 1, lean = 0;
  const combo = sc.combo;
  const cues = combo?.cues ?? [];
  const attack = cues.find((c): c is AttackCue => c.kind === 'attack' && now >= c.tellAt - 50 && now <= c.at + 700) ?? null;
  let tellP = 0, strikeP = 0;
  let atkSide = 0;
  if (attack) {
    atkSide = attack.attack === 'jab' || attack.attack === 'leadHook' ? botLead : -botLead;
    tellP = clamp01((now - attack.tellAt) / Math.max(1, attack.at - attack.tellAt));
    strikeP = now < attack.at - 230 ? 0 : clamp01((now - (attack.at - 230)) / 230);
    const amp = sc.tellAmp * Math.sin(Math.min(1, tellP * 1.15) * Math.PI * 0.5);
    const T = attack.tell;
    if (T === 'weight') { bodyX += atkSide * 0.22 * amp; lean = atkSide * 0.12 * amp; }
    if (T === 'dip') bodyY += 0.22 * amp;
    if (T === 'step') bodyScale = 1 + 0.1 * amp;
  }
  const P = (p: V3) => {
    const z = p.z;
    const persp = 1 / Math.max(0.08, 1 - z * 0.42);
    const s = unit * persp * bodyScale;
    return { x: cx + (p.x + bodyX + lean * (p.y + 0.5) * -0.6) * s, y: cy + (p.y + bodyY) * s * (z > 1 ? 0.85 : 1) - (z > 1 ? (z - 1) * unit * 0.25 : 0), s };
  };

  // ---------- skeleton points ----------
  const shoulderDrop = (side: number) => {
    if (!attack || side !== atkSide) return v(0, 0, 0);
    const amp = sc.tellAmp * Math.sin(clamp01(tellP * 1.2) * Math.PI * 0.5);
    if (attack.tell === 'shoulder') return v(0, 0.13 * amp * Math.sin(tellP * Math.PI * 3), 0.12 * amp);
    if (attack.tell === 'cock') return v(side * 0.05 * amp, 0, -0.18 * amp);
    return v(0, 0, 0);
  };
  const head = v(0, -1.12);
  const neck = v(0, -0.72);
  const shoulder = (side: number) => { const d = shoulderDrop(side); return v(side * 0.62 + d.x, -0.56 + d.y, d.z); };
  const hip = (side: number) => v(side * 0.3, 0.72);
  const foot = (side: number) => v(side * 0.55, 2.2);
  const knee = (side: number) => v(side * 0.47, 1.45, 0.08);

  // ---------- where each hand goes ----------
  const idle = (side: number) => v(side * 0.4, -0.5 + Math.sin(beatPh + side) * 0.02, 0.25);
  const handTarget: Record<number, { p: V3; mitt: 'face' | 'hook' | 'upper' | 'glove'; cue?: MittCue; lit: number }> = {
    [-1]: { p: idle(-1), mitt: 'face', lit: 0 }, [1]: { p: idle(1), mitt: 'face', lit: 0 },
  };
  // Present the next one or two mitts.
  const upcoming = cues.filter((c): c is MittCue => c.kind === 'mitt' && (!c.grade || now - (c.resolvedAt ?? 0) < 260));
  const firstOpen = cues.findIndex((c) => !c.grade);
  const firstOpenCue = firstOpen >= 0 ? cues[firstOpen] : null;
  for (const c of upcoming.slice(0, 3)) {
    const spot = mittSpot(c.token.base, c.token.target === 'body', leadSide);
    if (handTarget[spot.side].cue) continue;
    // Mitt comes up ~1.3 beats before it's due.
    const rise = ease((now - (c.at - sc.beatMs * 1.3)) / 220);
    let p = lerp3(idle(spot.side), spot.p, rise);
    if (c.grade && c.resolvedAt) {
      // recoil when hit
      const k = clamp01((now - c.resolvedAt) / 260);
      const hit = c.grade !== 'miss';
      p = v(p.x, p.y, p.z - (hit ? Math.sin(k * Math.PI) * 0.35 : 0));
    }
    handTarget[spot.side] = { p, mitt: spot.kind, cue: c, lit: c === firstOpenCue ? 1 : 0.35 };
  }
  // Attacking arm overrides.
  if (attack) {
    const s = atkSide;
    const hook = attack.attack.includes('Hook');
    const amp = sc.tellAmp;
    let p = idle(s);
    if (attack.tell === 'elbow' && hook) p = v(s * (0.42 + 0.45 * amp * ease(tellP * 1.3)), -0.78 - 0.08 * amp * ease(tellP), 0.15);
    if (attack.tell === 'cock') p = v(s * (0.45 + 0.08 * amp * ease(tellP * 1.3)), -0.72, 0.28 - 0.45 * amp * ease(tellP * 1.3));
    if (strikeP > 0 && !attack.feint) {
      // swing at the camera
      const tgt = v(hook ? -s * 0.1 : s * 0.05, -0.9, 2.15);
      const from = hook ? v(s * 1.25, -0.85, 0.4) : p;
      const k = ease(strikeP);
      p = hook ? v(lerp(from.x, tgt.x, k) + s * Math.sin(k * Math.PI) * 0.6, lerp(from.y, tgt.y, k), lerp(from.z, tgt.z, k)) : lerp3(from, tgt, k);
      if (attack.grade && now > attack.at) {
        const after = clamp01((now - attack.at) / 300);
        const dodged = attack.grade === 'perfect' || attack.grade === 'dodged';
        if (dodged) p = v(p.x + (attack.move === 'slipLeft' ? 1 : -1) * after * 3, p.y - (attack.move === 'duck' || attack.move === 'roll' ? after * 0.8 : 0), 2.15 + after * 0.6);
        else p = lerp3(p, idle(s), after);
      }
    }
    if (attack.feint && now > attack.at) p = lerp3(p, idle(s), clamp01((now - attack.at) / 200));
    handTarget[s] = { p, mitt: 'glove', lit: 0 };
  }

  // ---------- draw body ----------
  const limb = (a: V3, b: V3, w: number, col = METAL) => {
    const A = P(a), B = P(b);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#000'; ctx.lineWidth = w * (A.s + B.s) / 2 + 6;
    ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = w * (A.s + B.s) / 2;
    ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = Math.max(2, w * (A.s + B.s) / 2 * 0.25);
    ctx.beginPath(); ctx.moveTo(A.x - 2, A.y - 2); ctx.lineTo(B.x - 2, B.y - 2); ctx.stroke();
  };
  const joint = (p: V3, r: number, col = METAL_L) => {
    const q = P(p);
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(q.x, q.y, r * q.s + 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q.x, q.y, r * q.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(q.x, q.y, r * q.s * 0.35, 0, Math.PI * 2); ctx.fill();
  };
  // legs
  for (const s of [-1, 1]) { limb(hip(s), knee(s), 0.2, METAL_D); limb(knee(s), foot(s), 0.17, METAL_D); joint(knee(s), 0.11); }
  // pelvis + spine + torso plate
  limb(hip(-1), hip(1), 0.22, METAL_D);
  limb(v(0, 0.7), neck, 0.12, METAL_D);
  {
    const a = P(v(-0.6, -0.62)), b = P(v(0.6, -0.62)), c = P(v(0.38, 0.45)), d = P(v(-0.38, 0.45));
    const g = ctx.createLinearGradient(a.x, a.y, c.x, c.y);
    g.addColorStop(0, '#4c5260'); g.addColorStop(1, '#262a31');
    ctx.fillStyle = g; ctx.strokeStyle = '#000'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.fill(); ctx.stroke();
    // rib struts
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 3;
    for (let i = 1; i <= 3; i++) { const y = -0.62 + i * 0.27; const l = P(v(-0.55 + i * 0.05, y)), r = P(v(0.55 - i * 0.05, y)); ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(r.x, r.y); ctx.stroke(); }
    // chest core: pulses on the beat, red during a tell ("breathing in")
    const core = P(v(0, -0.25));
    const pulse = 0.5 + 0.5 * Math.cos(beatPh);
    ctx.fillStyle = attack && !attack.feint && tellP > 0 ? BAD : `rgba(255,212,0,${0.35 + 0.5 * pulse})`;
    ctx.beginPath(); ctx.arc(core.x, core.y, unit * 0.1 * (1 + 0.15 * pulse), 0, Math.PI * 2); ctx.fill();
    // yellow stripe
    const s1 = P(v(-0.5, -0.5)), s2 = P(v(0.5, -0.5));
    ctx.strokeStyle = ACCENT; ctx.lineWidth = unit * 0.035; ctx.beginPath(); ctx.moveTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y); ctx.stroke();
  }
  // head
  {
    const h = P(head);
    ctx.fillStyle = METAL; ctx.strokeStyle = '#000'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.ellipse(h.x, h.y, unit * 0.3, unit * 0.36, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // visor
    let look = 0;
    const eyesTell = attack?.tell === 'eyes';
    if (eyesTell) look = atkSide * 0.6 * sc.tellAmp * Math.sin(clamp01(tellP * 1.3) * Math.PI * 0.5);
    const vg = ctx.createLinearGradient(h.x - unit * 0.24, 0, h.x + unit * 0.24, 0);
    const vc = eyesTell && tellP > 0.05 ? BAD : ACCENT;
    vg.addColorStop(0, 'rgba(0,0,0,.6)'); vg.addColorStop(0.5 + look * 0.4, vc); vg.addColorStop(1, 'rgba(0,0,0,.6)');
    ctx.fillStyle = vg;
    ctx.beginPath(); ctx.roundRect(h.x - unit * 0.24, h.y - unit * 0.08, unit * 0.48, unit * 0.13, unit * 0.06); ctx.fill();
    ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.stroke();
  }
  // arms (2-bone IK), back-to-front by z
  for (const s of [-1, 1]) {
    const sh = shoulder(s);
    const tgt = handTarget[s];
    const el = elbowIK(sh, tgt.p, 0.62, 0.6, s, tgt.mitt === 'hook' || (attack?.tell === 'elbow' && s === atkSide));
    limb(sh, el, 0.17);
    limb(el, tgt.p, 0.15);
    joint(sh, 0.14); joint(el, 0.1);
  }
  for (const s of [-1, 1]) {
    const tgt = handTarget[s];
    drawMitt(ctx, P(tgt.p), unit, tgt.mitt, s, tgt.cue, tgt.lit, now, sc);
  }

  // ---------- tell label (learning mode) ----------
  if (attack && sc.labelTells && now < attack.at + 400) {
    ctx.font = `900 italic ${Math.round(unit * 0.26)}px -apple-system, "Arial Black", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillStyle = BAD; ctx.strokeStyle = '#000'; ctx.lineWidth = 6;
    const txt = tellLabel(attack.tell).toUpperCase();
    ctx.strokeText(txt, cx, cy - unit * 1.95); ctx.fillText(txt, cx, cy - unit * 1.95);
  }

  ctx.restore();

  // ---------- tagged flash ----------
  if (now - sc.taggedAt < 300) {
    ctx.fillStyle = `rgba(255,30,30,${0.45 * (1 - (now - sc.taggedAt) / 300)})`;
    ctx.fillRect(0, 0, W, H);
  }
  // ---------- banner ----------
  if (sc.banner && now - sc.banner.t < 900) {
    const k = (now - sc.banner.t) / 900;
    ctx.save();
    ctx.globalAlpha = 1 - k * k;
    ctx.font = `900 italic ${Math.round(unit * 0.55 * (1 + 0.15 * (1 - k)))}px -apple-system, "Arial Black", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 10; ctx.strokeStyle = '#000'; ctx.fillStyle = sc.banner.color;
    ctx.strokeText(sc.banner.text, cx, H * 0.2 - k * 30); ctx.fillText(sc.banner.text, cx, H * 0.2 - k * 30);
    ctx.restore();
  }
}

function tellLabel(t: TellKind) {
  return { shoulder: 'Shoulder!', cock: 'Hand back!', elbow: 'Elbow up!', weight: 'Weight shift!', dip: 'Knees dip!', eyes: 'Eyes!', step: 'Step in!' }[t];
}

/** Elbow position for a 2-bone arm, bending outward (and down, or up for hooks). */
function elbowIK(sh: V3, hand: V3, a: number, b: number, side: number, up: boolean): V3 {
  const dx = hand.x - sh.x, dy = hand.y - sh.y, dz = hand.z - sh.z;
  const d = Math.max(0.01, Math.min(a + b - 0.001, Math.hypot(dx, dy, dz)));
  const along = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a * a - along * along));
  const ux = dx / d, uy = dy / d, uz = dz / d;
  // bend direction: outward + down (or up for hook), orthogonalised against the arm axis
  let bx = side * 0.8, by = up ? -0.2 : 0.7, bz = -0.2;
  const dot = bx * ux + by * uy + bz * uz;
  bx -= dot * ux; by -= dot * uy; bz -= dot * uz;
  const bl = Math.hypot(bx, by, bz) || 1;
  return v(sh.x + ux * along + (bx / bl) * h, sh.y + uy * along + (by / bl) * h, sh.z + uz * along + (bz / bl) * h);
}

function drawMitt(ctx: CanvasRenderingContext2D, q: { x: number; y: number; s: number }, unit: number, kind: 'face' | 'hook' | 'upper' | 'glove', side: number, cue: MittCue | undefined, lit: number, now: number, sc: BotScene) {
  const r = 0.27 * q.s;
  ctx.save();
  ctx.translate(q.x, q.y);
  if (kind === 'glove') {
    ctx.fillStyle = BAD; ctx.strokeStyle = '#000'; ctx.lineWidth = Math.max(5, r * 0.12);
    ctx.beginPath(); ctx.ellipse(0, 0, r * 1.05, r * 0.92, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.ellipse(-r * 0.3, -r * 0.3, r * 0.35, r * 0.2, -0.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(-r * 0.7, r * 0.55, r * 1.4, r * 0.25);
    ctx.restore();
    return;
  }
  // Mitt orientation: face-on, sideways for hooks, tilted down for uppercuts.
  const sx = kind === 'hook' ? 0.55 : 1, sy = kind === 'upper' ? 0.7 : 1;
  const grade = cue?.grade;
  const col = grade === 'perfect' ? GOOD : grade === 'good' ? '#8be04a' : grade ? BAD : lit >= 1 ? ACCENT : '#c9c9c9';
  ctx.scale(sx, sy);
  ctx.fillStyle = '#111'; ctx.beginPath(); ctx.ellipse(0, 0, r * 1.12, r * 1.18, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(0, 0, r, r * 1.06, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (cue) {
    // number
    ctx.save();
    ctx.font = `900 italic ${Math.round(r * 0.75)}px -apple-system, "Arial Black", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 6; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
    const txt = `${cue.token.num}${cue.token.target === 'body' ? 'B' : ''}`;
    ctx.strokeText(txt, q.x, q.y + 2); ctx.fillText(txt, q.x, q.y + 2);
    // approach ring: closes onto the mitt exactly when the punch should land
    if (!cue.grade && lit >= 1) {
      const dt = cue.at - now;
      const k = clamp01(dt / (sc.beatMs * 1.5));
      ctx.strokeStyle = dt < sc.beatMs * 0.25 ? GOOD : ACCENT;
      ctx.lineWidth = Math.max(4, r * 0.12);
      ctx.beginPath(); ctx.arc(q.x, q.y, r * (1.15 + 1.8 * k), 0, Math.PI * 2); ctx.stroke();
    }
    // grade popup
    if (cue.grade && cue.resolvedAt && now - cue.resolvedAt < 700) {
      const k = (now - cue.resolvedAt) / 700;
      const label = cue.grade === 'perfect' ? 'PERFECT' : cue.grade === 'good' ? ((cue.offBy ?? 0) > 0 ? 'LATE' : 'EARLY') : cue.grade === 'miss' ? 'MISS' : cue.grade === 'flawed' ? 'FORM' : cue.grade === 'wrong' ? 'WRONG' : '?';
      ctx.globalAlpha = 1 - k;
      ctx.font = `900 italic ${Math.round(unit * 0.22)}px -apple-system, "Arial Black", sans-serif`;
      ctx.fillStyle = cue.grade === 'perfect' ? GOOD : cue.grade === 'good' ? ACCENT : BAD;
      ctx.strokeText(label, q.x, q.y - r * 1.5 - k * 30); ctx.fillText(label, q.x, q.y - r * 1.5 - k * 30);
      if (cue.grade === 'perfect' || cue.grade === 'good') {
        // burst
        ctx.strokeStyle = ACCENT; ctx.lineWidth = 4;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2, r1 = r * (1.2 + k * 1.2), r2 = r * (1.5 + k * 1.6);
          ctx.beginPath(); ctx.moveTo(q.x + Math.cos(a) * r1, q.y + Math.sin(a) * r1); ctx.lineTo(q.x + Math.cos(a) * r2, q.y + Math.sin(a) * r2); ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
  void side;
}

/** Cue lookup helper for the HUD. */
export function cueLabel(c: Cue): string {
  if (c.kind === 'mitt') return `${c.token.num}${c.token.target === 'body' ? 'B' : ''}`;
  return c.feint ? 'FEINT' : c.attack.includes('Hook') ? 'ROLL' : 'SLIP';
}

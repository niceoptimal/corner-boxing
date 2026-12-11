// Pad-holder bot logic (framework-free).
//
// The bot calls a combo, then presents mitts one at a time on a beat. Each mitt has a target
// time and a timing window: land the right punch inside the window. Defence tokens become
// attacks: the bot shows a "tell" (shoulder dip, elbow flare, ...) then swings, and you have
// to be off the line when it lands. Feints show a tell and don't throw: don't bite.
//
// Matching is forgiving where tracking is weak (a close read of the right hand counts) and
// strict where it's reliable (hand, timing, guard).
import type { ComboToken, PunchToken } from './combos';
import { HEAD_THRESHOLDS, type HeadOffset } from './headMovement';
import type { ComboResult } from './padSession';
import type { HandRole, HeadMoveEvent, HeadMoveType, PunchBase, PunchEvent, RepVerdict } from './types';

export type AttackKind = 'jab' | 'cross' | 'leadHook' | 'rearHook';
export type TellKind = 'shoulder' | 'cock' | 'elbow' | 'weight' | 'dip' | 'eyes' | 'step';

export const TELL_TEXT: Record<TellKind, { name: string; spoken: string }> = {
  shoulder: { name: 'Shoulder twitch', spoken: 'See the shoulder twitch first?' },
  cock: { name: 'Hand pulled back', spoken: 'He pulled the hand back first — that’s the tell.' },
  elbow: { name: 'Elbow lifting', spoken: 'Elbow came up before the hook.' },
  weight: { name: 'Weight shift', spoken: 'Weight shifted first — the punch follows the weight.' },
  dip: { name: 'Knee dip', spoken: 'He dipped the knees before the shot.' },
  eyes: { name: 'Eyes on target', spoken: 'He looked at the target first.' },
  step: { name: 'Step in', spoken: 'He stepped in — the step brings the punch.' },
};

/** Which tells naturally come before which punch. */
export const TELLS_FOR: Record<AttackKind, TellKind[]> = {
  jab: ['shoulder', 'step', 'eyes'],
  cross: ['cock', 'weight', 'shoulder'],
  leadHook: ['elbow', 'weight', 'dip'],
  rearHook: ['elbow', 'cock', 'weight'],
};

/** What the user should do against each attack. First entry is the textbook answer. */
export const ANSWERS: Record<AttackKind, HeadMoveType[]> = {
  jab: ['slipRight', 'slipLeft', 'pullBack'],
  cross: ['slipLeft', 'slipRight', 'pullBack'],
  leadHook: ['roll', 'duck', 'pullBack'],
  rearHook: ['roll', 'duck', 'pullBack'],
};

export function attackFor(move: HeadMoveType, rand: () => number): AttackKind {
  if (move === 'slipLeft') return 'cross';
  if (move === 'slipRight' || move === 'pullBack') return 'jab';
  return rand() < 0.5 ? 'leadHook' : 'rearHook';
}

export type MittGrade = 'perfect' | 'good' | 'flawed' | 'unclear' | 'wrong' | 'miss';
export type AttackGrade = 'perfect' | 'dodged' | 'tagged' | 'held' | 'bit';

export interface MittCue {
  kind: 'mitt';
  token: PunchToken;
  hand: HandRole;
  at: number;
  grade?: MittGrade;
  resolvedAt?: number;
  reason?: string;
  hitId?: number;
  offBy?: number;
  wrongHandAt?: number;
}

export interface AttackCue {
  kind: 'attack';
  attack: AttackKind;
  tell: TellKind;
  feint: boolean;
  /** combo token this answers (undefined for a bot-initiated attack) */
  expect?: HeadMoveType;
  tellAt: number;
  at: number;
  grade?: AttackGrade;
  resolvedAt?: number;
  reason?: string;
  move?: HeadMoveType;
}

export type Cue = MittCue | AttackCue;

export interface BotConfig {
  beatMs: number;
  tellMs: number;
  stance: 'orthodox' | 'southpaw';
  /** extra ms before the first mitt, to let the call be heard */
  leadInMs: number;
}

export function botConfig(level: number, intensity = 1, stance: 'orthodox' | 'southpaw' = 'orthodox'): BotConfig {
  const L = Math.max(1, Math.min(10, level));
  const k = (L - 1) / 9;
  const i = Math.max(0.5, Math.min(1, intensity));
  return {
    beatMs: Math.round((720 - 330 * k) / i),
    tellMs: Math.round((1050 - 550 * k) / i),
    stance,
    leadInMs: Math.round(650 - 200 * k),
  };
}

const HAND: Record<PunchBase, HandRole> = { jab: 'lead', cross: 'rear', leadHook: 'lead', rearHook: 'rear', leadUppercut: 'lead', rearUppercut: 'rear' };
const NAME: Record<PunchBase, string> = { jab: 'jab', cross: 'cross', leadHook: 'hook', rearHook: 'right hook', leadUppercut: 'uppercut', rearUppercut: 'rear uppercut' };

export class BotCombo {
  cues: Cue[] = [];
  done = false;
  result: ComboResult | null = null;
  private shifted = false;
  private headEvents: HeadMoveEvent[] = [];
  private finishAt: number | null = null;
  firstFlaw: string | null = null;

  constructor(public combo: ComboToken[], public calledAt: number, public cfg: BotConfig, rand: () => number, opts: { feint?: boolean; tell?: TellKind } = {}) {
    const beat = cfg.beatMs;
    let t = calledAt + cfg.leadInMs + 200 * combo.length;
    combo.forEach((tok, i) => {
      if (tok.kind === 'punch') {
        if (i > 0) t += combo[i - 1].kind === 'defense' ? beat * 1.1 : beat;
        this.cues.push({ kind: 'mitt', token: tok, hand: HAND[tok.base], at: t });
      } else {
        const attack = attackFor(tok.move, rand);
        const tells = opts.tell ? [opts.tell] : TELLS_FOR[attack];
        // The tell needs room: it starts after the previous cue.
        t = i === 0 ? Math.max(t, calledAt + cfg.tellMs + 300) : t + beat * 0.5 + cfg.tellMs;
        this.cues.push({ kind: 'attack', attack, tell: tells[Math.floor(rand() * tells.length)], feint: !!opts.feint, expect: tok.move, tellAt: t - cfg.tellMs, at: t });
      }
    });
  }

  private early() { return this.cfg.beatMs * 0.5 + 90; }
  private late(idx: number) { return this.cfg.beatMs * 0.6 + 160 + (idx === 0 && !this.shifted ? 450 : 0); }

  /** The first unresolved cue (cues resolve in order). */
  current(): Cue | null { return this.cues.find((c) => !c.grade) ?? null; }

  /** Provisional punch event (at impact). Returns the mitt it landed on, if any. */
  onImpact(ev: PunchEvent): MittCue | null {
    if (this.done) return null;
    const idx = this.cues.findIndex((c) => !c.grade);
    if (idx < 0) return null;
    const c = this.cues[idx];
    if (c.kind !== 'mitt') return null; // punching while an attack is coming: ignore
    const t = ev.tPeak;
    if (t < c.at - this.early() * 1.6) return null; // way early: stray punch
    if (t > c.at + this.late(idx)) return null; // tick() will mark it missed
    if (ev.hand !== c.hand) { c.wrongHandAt = t; return null; }
    const tok = c.token;
    const p = ev.probs?.[tok.base] ?? (ev.base === tok.base ? 1 : 0);
    const clearlyOther = ev.base !== 'unclear' && ev.base !== tok.base && p < 0.22 && ev.confidence >= 0.6;
    const wristY = ev.features[6] ?? 0; // + = below the shoulder line
    if (clearlyOther) {
      this.resolve(c, 'wrong', t, `that was a ${NAME[ev.base as PunchBase]}, not a ${NAME[tok.base]}`);
    } else if (tok.target === 'body' && wristY < 0.22) {
      this.resolve(c, 'wrong', t, 'go to the body on that one');
    } else if (ev.verdict.code === 'otherHandDropped') {
      this.resolve(c, 'flawed', t, ev.verdict.reason);
    } else {
      const off = t - c.at;
      const grade: MittGrade = Math.abs(off) < this.cfg.beatMs * 0.22 + 70 ? 'perfect' : 'good';
      this.resolve(c, grade, t);
      c.offBy = off;
    }
    c.hitId = ev.id;
    // The bot follows your start, then holds its rhythm.
    if (idx === 0 && !this.shifted) {
      this.shifted = true;
      const shift = t - c.at;
      for (const o of this.cues.slice(1)) { o.at += shift; if (o.kind === 'attack') o.tellAt += shift; }
    }
    return c;
  }

  /** Final punch event (after the hand came back): slow / no return downgrades the hit. */
  onFinal(ev: PunchEvent): MittCue | null {
    const c = this.cues.find((x): x is MittCue => x.kind === 'mitt' && x.hitId !== undefined && x.hitId === ev.id);
    if (!c) return null;
    if ((c.grade === 'perfect' || c.grade === 'good') && (ev.verdict.code === 'slowReturn' || ev.verdict.code === 'noReturn')) {
      c.grade = 'flawed';
      c.reason = ev.verdict.reason;
      if (!this.firstFlaw) this.firstFlaw = ev.verdict.reason ?? null;
      return c;
    }
    return null;
  }

  onHead(ev: HeadMoveEvent) { this.headEvents.push(ev); }

  /** Apply timing: misses, attacks landing, finishing. */
  tick(now: number, head: HeadOffset | null): Cue[] {
    const changed: Cue[] = [];
    if (this.done) return changed;
    for (let i = 0; i < this.cues.length; i++) {
      const c = this.cues[i];
      if (c.grade) continue;
      if (c.kind === 'mitt') {
        // +150 ms: punch events arrive a frame or two after the impact itself.
        if (now > c.at + this.late(i) + 150) {
          this.resolve(c, 'miss', now, c.wrongHandAt ? 'wrong hand' : i === 0 ? 'too slow off the call' : `late on the ${c.token.num}`);
          changed.push(c);
        }
        break; // cues resolve in order
      }
      if (now < c.at) break;
      // Attack lands (or the feint ends) now.
      const from = c.tellAt + (c.at - c.tellAt) * 0.25, to = c.at + 250;
      const evs = this.headEvents.filter((e) => e.t >= from && e.t <= to);
      const moved = evs[0]?.type ?? offLine(head);
      if (c.feint) {
        this.resolve(c, moved ? 'bit' : 'held', now, moved ? 'that was a feint' : undefined);
      } else if (!moved) {
        this.resolve(c, 'tagged', now, c.attack.includes('Hook') ? 'roll under the hook' : 'move your head off the line');
      } else {
        const ok = ANSWERS[c.attack];
        if (!ok.includes(moved)) this.resolve(c, 'tagged', now, c.attack.includes('Hook') ? 'slipping into a hook — roll under it' : 'wrong way');
        else this.resolve(c, moved === ok[0] || (c.expect && moved === c.expect) ? 'perfect' : 'dodged', now);
        c.move = moved;
      }
      changed.push(c);
    }
    if (!this.cues.some((c) => !c.grade)) {
      // Wait a moment for the last punch's return check, then finish.
      if (this.finishAt === null) this.finishAt = now + 650;
      if (now >= this.finishAt) this.finish();
    }
    return changed;
  }

  private resolve(c: Cue, grade: MittGrade | AttackGrade, t: number, reason?: string) {
    (c as { grade?: string }).grade = grade;
    c.resolvedAt = t;
    if (reason) c.reason = reason;
    const bad = grade === 'wrong' || grade === 'miss' || grade === 'flawed' || grade === 'tagged' || grade === 'bit';
    if (bad && reason && !this.firstFlaw) this.firstFlaw = reason;
  }

  private finish() {
    this.done = true;
    const hits: ComboResult['hits'] = this.cues.filter((c) => !(c.kind === 'attack' && c.feint && c.expect === undefined)).map((c) => {
      const g = c.grade!;
      if (g === 'perfect' || g === 'good' || g === 'dodged' || g === 'held') return 'clean';
      if (g === 'flawed') return 'flawed';
      if (g === 'unclear') return 'unclear';
      if (g === 'miss' || g === 'tagged') return 'miss';
      return 'wrong';
    });
    const anyWrong = hits.some((h) => h === 'wrong' || h === 'miss');
    const anyFlawed = hits.includes('flawed');
    const verdict: RepVerdict = anyWrong
      ? { status: 'flawed', reason: this.firstFlaw ?? 'not quite', code: hits.includes('miss') ? 'late' : 'wrongPunch' }
      : anyFlawed ? { status: 'flawed', reason: this.firstFlaw ?? 'form', code: 'otherHandDropped' } : { status: 'clean' };
    const mitts = this.cues.filter((c): c is MittCue => c.kind === 'mitt' && c.resolvedAt !== undefined && c.grade !== 'miss');
    this.result = {
      combo: this.combo,
      hits,
      verdict,
      reactionMs: mitts[0] ? mitts[0].resolvedAt! - this.calledAt : null,
      durationMs: mitts.length > 1 ? mitts[mitts.length - 1].resolvedAt! - mitts[0].resolvedAt! : null,
    };
  }

  /** How well-timed the combo was: mean |off-beat| in ms over landed mitts. */
  timingMs(): number | null {
    const offs = this.cues.flatMap((c) => (c.kind === 'mitt' && c.offBy !== undefined ? [Math.abs(c.offBy)] : []));
    return offs.length ? offs.reduce((a, b) => a + b, 0) / offs.length : null;
  }
}

/** Is the head clearly off the line right now? (Covers a user who moved before the event window.) */
export function offLine(o: HeadOffset | null): HeadMoveType | undefined {
  if (!o) return undefined;
  const T = HEAD_THRESHOLDS, k = 0.75;
  if (o.drop >= T.duck * k) return 'duck';
  const lat = Math.abs(o.latRel) / T.slipRel >= Math.abs(o.lat) / T.slipAbs ? o.latRel / T.slipRel : o.lat / T.slipAbs;
  if (Math.abs(lat) >= k) return lat > 0 ? 'slipLeft' : 'slipRight';
  if (o.back >= T.pull * k) return 'pullBack';
  return undefined;
}

/** A bot-initiated single attack or feint (not called out loud). */
export function surpriseAttack(now: number, cfg: BotConfig, rand: () => number, feint: boolean, tell?: TellKind, moves: HeadMoveType[] = ['slipLeft', 'slipRight', 'roll', 'duck']): BotCombo {
  const move = moves[Math.floor(rand() * moves.length)];
  const b = new BotCombo([{ kind: 'defense', move }], now, cfg, rand, { feint, tell });
  if (feint) for (const c of b.cues) if (c.kind === 'attack') c.expect = undefined;
  return b;
}

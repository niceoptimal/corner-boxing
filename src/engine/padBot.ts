// Pad-holder bot logic (framework-free).
//
// The bot calls a combo, then presents mitts one at a time on a beat. Each mitt has a target
// time and a timing window: land the right punch inside the window. Defence tokens become
// attacks: the bot shows a "tell" (shoulder dip, elbow flare, ...) then swings, and you have
// to be off the line when it lands. Feints show a tell and don't throw: don't bite.
//
// Matching is forgiving where tracking is weak (a close read of the right hand counts) and
// strict where it's reliable (hand, timing, guard).
import { punchCall, type ComboToken, type PunchToken } from './combos';
import { HEAD_THRESHOLDS, type HeadOffset } from './headMovement';
import { asCalled, clearlyOther, type ComboResult } from './padSession';
import type { FlawCode, HandRole, HeadMoveEvent, HeadMoveType, PunchBase, PunchEvent, RepVerdict } from './types';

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
  jab: ['slipRight', 'slipLeft', 'pullBack', 'duck', 'roll'],
  cross: ['slipLeft', 'slipRight', 'pullBack', 'duck', 'roll'],
  leadHook: ['roll', 'duck', 'pullBack'],
  rearHook: ['roll', 'duck', 'pullBack'],
};

export function attackFor(move: HeadMoveType, rand: () => number): AttackKind {
  if (move === 'slipLeft') return 'cross';
  if (move === 'slipRight' || move === 'pullBack') return 'jab';
  return rand() < 0.5 ? 'leadHook' : 'rearHook';
}

/** How long after its own time an event can still arrive (camera + model + peak detection). */
export const EVENT_GRACE_MS = 300;
export const HEAD_GRACE_MS = 170;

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
  /** it landed, but looked like another punch */
  misread?: boolean;
  /** passed over because the next punch showed up first */
  skipped?: boolean;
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
const NAME: Record<PunchBase, string> = { jab: 'jab', cross: 'cross', leadHook: 'hook', rearHook: 'rear hook', leadUppercut: 'uppercut', rearUppercut: 'rear uppercut' };
const withA = (b: PunchBase) => `${/^[aeiou]/.test(NAME[b]) ? 'an' : 'a'} ${NAME[b]}`;

/** He shows you the combination first: every move once, on a beat you can follow. Nothing you do
 * meanwhile is judged. */
export class ComboShow {
  /** when each move lands */
  at: number[] = [];
  end: number;
  constructor(public combo: ComboToken[], public start: number, beatMs: number) {
    const step = Math.min(760, Math.max(520, beatMs * 1.1));
    let t = start + SHOW_LEAD_MS;
    combo.forEach((tok, i) => {
      if (i) t += tok.kind === 'defense' || combo[i - 1].kind === 'defense' ? step * 1.2 : step;
      this.at.push(t);
    });
    this.end = t + SHOW_TAIL_MS;
  }
  /** the move he is on: -1 before the first */
  index(now: number): number {
    let i = -1;
    while (i + 1 < this.at.length && now >= this.at[i + 1] - SHOW_OUT_MS) i++;
    return i;
  }
  /** how far that move is: 0 → 1 on the way out, 1 → 2 on the way back */
  progress(now: number, i: number): number {
    const d = now - this.at[i];
    return d < 0 ? 1 + d / SHOW_OUT_MS : Math.min(2, 1 + d / SHOW_BACK_MS);
  }
}
const SHOW_LEAD_MS = 650, SHOW_TAIL_MS = 480, SHOW_OUT_MS = 340, SHOW_BACK_MS = 420;

/** How often a new combination is worked before the next one comes. */
export const repsFor = (combo: readonly ComboToken[], level: number) => (combo.length < 2 || level >= 7 ? 2 : 3);

export class BotCombo {
  cues: Cue[] = [];
  done = false;
  result: ComboResult | null = null;
  private shifted = false;
  private headEvents: HeadMoveEvent[] = [];
  private finishAt: number | null = null;
  firstFlaw: string | null = null;
  /** the first judged form flaw, so the coach can word the correction */
  flaw: { code: FlawCode; base: PunchBase; hand: HandRole } | null = null;
  private delayed = 0;

  /** `firstAtMs`: earliest time of the first cue after the call (so a spoken call can finish). */
  constructor(public combo: ComboToken[], public calledAt: number, public cfg: BotConfig, rand: () => number, opts: { feint?: boolean; tell?: TellKind; firstAtMs?: number } = {}) {
    const beat = cfg.beatMs;
    let t = calledAt + Math.max(cfg.leadInMs + 200 * combo.length, opts.firstAtMs ?? 0);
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

  get started() { return this.cues.some((c) => c.grade); }

  /** Push the whole combo back (the call is still being spoken). Only before it has started. */
  delay(ms: number, maxTotal = 1500) {
    if (this.started || this.done || this.delayed >= maxTotal) return;
    const d = Math.min(ms, maxTotal - this.delayed);
    this.delayed += d;
    for (const c of this.cues) { c.at += d; if (c.kind === 'attack') c.tellAt += d; }
  }

  /** Nothing was thrown at all: the person is resting or away, not failing. */
  get noShow() {
    const m = this.cues.filter((c): c is MittCue => c.kind === 'mitt');
    return m.length > 0 && m.every((c) => c.grade === 'miss' && !c.wrongHandAt);
  }

  /** Provisional punch event (at impact). Returns the mitt it landed on, if any. */
  onImpact(ev: PunchEvent): MittCue | null {
    if (this.done) return null;
    // Hooks can be reported later than the straight that followed them: give the skipped mitt its punch.
    const late = this.cues.findIndex((c, i) => c.kind === 'mitt' && !!c.skipped && c.hand === ev.hand && Math.abs(ev.tPeak - c.at) < this.cfg.beatMs * 0.6
      && ev.tPeak < (this.cues[i + 1]?.resolvedAt ?? Infinity) + 60); // it did happen before the one that followed
    if (late >= 0) {
      const s = this.cues[late] as MittCue;
      if (this.firstFlaw && this.firstFlaw === s.reason) this.firstFlaw = null;
      s.skipped = false; s.grade = undefined; s.reason = undefined;
      return this.land(s, late, ev, false);
    }
    const idx = this.cues.findIndex((c) => !c.grade);
    if (idx < 0) return null;
    const c = this.cues[idx];
    if (c.kind !== 'mitt') return null; // punching while an attack is coming: ignore
    const t = ev.tPeak;
    // The first punch may come as soon as the call is out: the pad holder follows your start.
    const lead = idx === 0 ? Math.max(this.early() * 1.6, (c.at - this.calledAt) * 0.6) : this.early() * 1.6;
    if (t < c.at - lead) return null; // way early: stray punch
    if (ev.hand !== c.hand) {
      const n = this.cues[idx + 1];
      // You're already on the next punch: either this one was skipped or the camera missed it.
      // Two in a row with the same hand (1-1-2) and only one was seen: that one took the first mitt, and
      // the beat moved with it, so the other hand looks early although it's right on time.
      const before = this.cues[idx - 1];
      const twin = before?.kind === 'mitt' && before.hand === c.hand && !before.skipped && before.resolvedAt !== undefined
        && ev.base !== 'unclear' && ev.confidence >= 0.75 && t > before.resolvedAt + 120;
      if (n?.kind === 'mitt' && n.hand === ev.hand && (twin || t > c.at + this.cfg.beatMs * 0.35) && t <= n.at + this.late(idx + 1) + (idx === 0 ? 450 : 0)) {
        const mitts = this.cues.filter((x) => x.kind === 'mitt').length;
        const doubt = mitts >= 3 && !this.cues.some((x) => x.grade === 'unclear');
        this.resolve(c, doubt ? 'unclear' : 'miss', t, doubt ? `didn’t see the ${punchCall(c.token)}` : `missed the ${punchCall(c.token)}`);
        c.skipped = true;
        return this.land(n, idx + 1, ev);
      }
      // A stray flicker of the other hand, long before the beat or barely seen, says nothing about you.
      if (ev.base !== 'unclear' && ev.confidence >= 0.75 && t > c.at - this.early() * 1.2) c.wrongHandAt = t;
      return null;
    }
    if (t > c.at + this.late(idx)) return null; // tick() will mark it missed
    return this.land(c, idx, ev);
  }

  private land(c: MittCue, idx: number, ev: PunchEvent, follow = true): MittCue {
    const t = ev.tPeak;
    const tok = c.token;
    const wristY = ev.features[6] ?? 0; // + = below the shoulder line
    if (clearlyOther(ev, tok.base)) {
      // The right hand at the right time. The name is the camera's reading, so it's said but not held against you.
      this.resolve(c, 'unclear', t, `looked like ${withA(ev.base as PunchBase)}`);
      c.misread = true;
    } else if (tok.target === 'body' && wristY < 0.22) {
      this.resolve(c, 'wrong', t, 'go to the body on that one');
    } else if (ev.verdict.code === 'otherHandDropped') {
      this.resolve(c, 'flawed', t, ev.verdict.reason);
      this.flaw ??= { code: 'otherHandDropped', base: tok.base, hand: ev.hand };
    } else {
      const off = t - c.at;
      const grade: MittGrade = Math.abs(off) < this.cfg.beatMs * 0.22 + 70 ? 'perfect' : 'good';
      this.resolve(c, grade, t);
      c.offBy = off;
    }
    c.hitId = ev.id;
    if (!follow) return c;
    // The bot follows your start, then holds its rhythm.
    // Later on he still gives a little when you're behind, so small delays don't add up to a miss.
    // Quicker than his beat? Then he goes along at your speed.
    if (this.shifted && t < c.at) { this.speedUp(idx, t); return c; }
    const shift = !this.shifted ? t - c.at : (t - c.at) * 0.5;
    this.shifted = true;
    if (shift) for (const o of this.cues.slice(idx + 1)) { o.at += shift; if (o.kind === 'attack') o.tellAt += shift; }
    return c;
  }

  /** You threw punch `idx` at `t`, ahead of the beat: the mitts still to come move up and follow at your pace. */
  private speedUp(idx: number, t: number) {
    const c = this.cues[idx], prev = this.cues[idx - 1];
    const planned = c.at - (prev?.resolvedAt ?? c.at), took = t - (prev?.resolvedAt ?? t);
    const pace = prev?.kind === 'mitt' && !prev.skipped && planned > 0 ? Math.max(0.45, Math.min(1, took / planned)) : 1;
    let was = c.at, now = t, afterMitt = true;
    for (const o of this.cues.slice(idx + 1)) {
      const gap = o.at - was;
      was = o.at;
      now += o.kind === 'mitt' && afterMitt ? gap * pace : gap; // a punch coming at you keeps its full warning
      if (o.kind === 'attack') o.tellAt += now - o.at;
      o.at = now;
      afterMitt = o.kind === 'mitt';
    }
  }

  /** The punch as it should be counted: what landed on a mitt was the punch he asked for. */
  read(ev: PunchEvent): PunchEvent {
    const c = this.cues.find((x): x is MittCue => x.kind === 'mitt' && x.hitId !== undefined && x.hitId === ev.id);
    return c && c.grade !== 'wrong' && !(c.misread && clearlyOther(ev, c.token.base)) ? asCalled(ev, c.token.base) : ev;
  }

  /** Final punch event (after the hand came back): slow / no return downgrades the hit. */
  onFinal(ev: PunchEvent): MittCue | null {
    const c = this.cues.find((x): x is MittCue => x.kind === 'mitt' && x.hitId !== undefined && x.hitId === ev.id);
    if (!c) return null;
    // Seen whole, it was the called punch after all.
    if (c.misread && !this.done && !clearlyOther(ev, c.token.base)) { c.misread = false; c.grade = 'good'; c.reason = undefined; }
    if ((c.grade === 'perfect' || c.grade === 'good') && (ev.verdict.code === 'slowReturn' || ev.verdict.code === 'noReturn')) {
      c.grade = 'flawed';
      c.reason = ev.verdict.reason;
      if (!this.firstFlaw) this.firstFlaw = ev.verdict.reason ?? null;
      this.flaw ??= { code: ev.verdict.code, base: c.token.base, hand: ev.hand };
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
        // Punch events arrive a few frames after the impact itself; judge on the event's own time.
        if (now > c.at + this.late(i) + EVENT_GRACE_MS) {
          this.resolve(c, 'miss', now, c.wrongHandAt ? 'wrong hand' : i === 0 ? 'too slow off the call' : `late on the ${punchCall(c.token)}`);
          changed.push(c);
        }
        break; // cues resolve in order
      }
      if (now < c.at) break;
      // Attack lands (or the feint ends) now.
      const from = c.tellAt + (c.at - c.tellAt) * 0.25, to = c.at + 250;
      const evs = this.headEvents.filter((e) => e.t >= from && e.t <= to);
      // A wobble or a duck on the way into the roll comes first; what counts is that you did it in time.
      const ok = ANSWERS[c.attack], right = evs.find((e) => e.type === c.expect) ?? evs.find((e) => ok.includes(e.type));
      const moved = right?.type ?? evs[evs.length - 1]?.type ?? offLine(head);
      if (c.feint) {
        if (!moved && now < c.at + HEAD_GRACE_MS) break;
        this.resolve(c, moved ? 'bit' : 'held', now, moved ? 'that was a feint' : undefined);
      } else if (!moved) {
        if (now < c.at + HEAD_GRACE_MS) break; // a slip on the beat shows up a few frames later
        this.resolve(c, 'tagged', now, c.attack.includes('Hook') ? 'roll under the hook' : 'move your head off the line');
      } else {
        if (!ok.includes(moved) && now < c.at + HEAD_GRACE_MS) break; // still time for the right one
        if (!ok.includes(moved)) this.resolve(c, 'tagged', now, c.attack.includes('Hook') ? 'roll under the hook, don’t slip into it' : 'wrong way');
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
    const unseen = this.cues.find((c) => c.grade === 'unclear')?.reason;
    const verdict: RepVerdict = anyWrong
      ? { status: 'flawed', reason: this.firstFlaw ?? 'not quite', code: hits.includes('miss') ? 'late' : 'wrongPunch' }
      : anyFlawed ? { status: 'flawed', reason: this.firstFlaw ?? 'form', code: 'otherHandDropped' }
        : unseen ? { status: 'unclear', reason: unseen, code: 'lowConfidence' } : { status: 'clean' };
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

/** Session rhythm: steps up when you're landing clean, backs off when you're missing or tired. */
export class PadFlow {
  /** added to the combo level */
  offset = 0;
  /** beat multiplier: > 1 = slower */
  tempo = 1;
  streak = 0;
  fails = 0;
  noShows = 0;

  roundStart(round: number) {
    if (round <= 1) this.offset = -1; // warm into it
    else { this.offset *= 0.5; this.tempo = (this.tempo + 1) / 2; }
    this.streak = 0; this.fails = 0; this.noShows = 0;
  }

  /** Returns 'up' / 'down' when the pace changes. */
  record(r: 'clean' | 'flawed' | 'unclear' | 'noShow'): 'up' | 'down' | null {
    if (r === 'unclear') return null; // the camera's problem, not yours
    if (r === 'noShow') {
      this.noShows++; this.streak = 0;
      this.tempo = Math.min(1.25, this.tempo + 0.05);
      return null;
    }
    this.noShows = 0;
    if (r === 'clean') {
      this.fails = 0;
      if (++this.streak % 3) return null;
      const before = this.offset;
      this.offset = Math.min(2, this.offset + 0.7);
      this.tempo = Math.max(0.88, this.tempo - 0.04);
      return this.offset > before ? 'up' : null;
    }
    this.streak = 0;
    if (++this.fails < 2) return null;
    this.fails = 0;
    const before = this.offset;
    this.offset = Math.max(-3, this.offset - 1);
    this.tempo = Math.min(1.25, this.tempo + 0.08);
    return this.offset < before ? 'down' : null;
  }
}

/** Second redo: rehearse the combo only up to the punch that went wrong (at least two punches). */
export function breakDown(b: BotCombo): ComboToken[] {
  const bad = b.cues.findIndex((c) => c.grade === 'wrong' || c.grade === 'miss' || c.grade === 'flawed' || c.grade === 'tagged');
  if (bad < 0 || b.combo.length <= 2) return b.combo;
  return b.combo.slice(0, Math.max(2, bad + 1));
}

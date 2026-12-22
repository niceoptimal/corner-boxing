// What the coach says, and when it's worth saying. Pure (no audio, no DOM) so it can be tested.
import { handName, sided } from '../engine/punchDetector';
import type { FlawCode, HandRole, HeadMoveType, PunchBase, PunchEvent, Stance } from '../engine/types';
import type { ComboToken } from '../engine/combos';
import type { SessionMetrics } from '../engine/metrics';
import { overallCleanPct, totalPunches } from '../engine/metrics';
import type { Settings } from '../data/settings';

/** Random pick that never says the same thing twice in a row. */
const lastPick = new Map<string, string>();
export function vary(key: string, lines: readonly string[], rand: () => number = Math.random): string {
  const pool = lines.length > 1 ? lines.filter((l) => l !== lastPick.get(key)) : lines;
  const l = pool[Math.floor(rand() * pool.length)];
  lastPick.set(key, l);
  return l;
}

const SHORT: Record<PunchBase, string> = { jab: 'jab', cross: 'cross', leadHook: 'hook', rearHook: 'rear hook', leadUppercut: 'uppercut', rearUppercut: 'rear uppercut' };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A correction you can act on mid-round: which hand, which punch. */
export function flawLine(code: FlawCode, base: PunchBase, hand: HandRole, stance: Stance, rand?: () => number): string {
  const mine = handName(hand, stance), other = handName(hand === 'lead' ? 'rear' : 'lead', stance), p = sided(SHORT[base], stance);
  const L: Partial<Record<FlawCode, string[]>> = {
    otherHandDropped: [`${cap(other)} hand on your chin.`, `${cap(other)} hand’s dropping.`, `Keep that ${other} hand home.`],
    slowReturn: [`${cap(mine)} hand home faster.`, `Snap the ${p} back.`, `Quicker back to the chin.`],
    noReturn: [`Bring the ${mine} hand all the way back.`, `Finish the ${p} at your chin.`],
    noRotation: [`Turn your shoulders into the ${p}.`, `More hip in the ${p}.`],
    chinUp: ['Chin down.', 'Tuck your chin.'],
  };
  return vary(`flaw:${code}`, L[code] ?? ['Cleaner.'], rand);
}

/** Same for the screen: two or three words, readable from across the room. */
export function flawShort(code: FlawCode | undefined, hand: HandRole, stance: Stance): string | null {
  const mine = handName(hand, stance), other = handName(hand === 'lead' ? 'rear' : 'lead', stance);
  switch (code) {
    case 'otherHandDropped': return `${other} hand up`;
    case 'slowReturn': return `${mine} back faster`;
    case 'noReturn': return `${mine} to the chin`;
    case 'noRotation': return 'turn shoulders';
    case 'chinUp': return 'chin down';
    default: return null;
  }
}

const MOVE: Record<HeadMoveType, { name: string; tip: string }> = {
  slipLeft: { name: 'slip left', tip: 'Slip a bit wider. Head outside your left shoulder.' },
  slipRight: { name: 'slip right', tip: 'Slip a bit wider. Head outside your right shoulder.' },
  roll: { name: 'roll', tip: 'Go lower on the roll. Bend the knees, under it, up on the other side.' },
  duck: { name: 'duck', tip: 'Go lower on the duck. Bend the knees, back straight.' },
  pullBack: { name: 'pull back', tip: 'Lean back further. Weight on your back leg.' },
};
/** The first part of the combination that never came: what it was, and what helps if it keeps missing. */
export function missingPart(combo: ComboToken[], hits: readonly string[], stance: Stance): { at: number; name: string; tip: string } | null {
  const at = combo.findIndex((_, i) => (hits[i] ?? 'miss') === 'miss'), t = combo[at];
  if (!t) return null;
  if (t.kind === 'defense') return { at, ...MOVE[t.move] };
  const side = handName(t.base === 'jab' || t.base.startsWith('lead') ? 'lead' : 'rear', stance);
  const name = `${t.base === 'jab' || t.base === 'cross' ? t.base : `${side} ${t.base.endsWith('Hook') ? 'hook' : 'uppercut'}`}${t.target === 'body' ? ' to the body' : ''}`;
  return { at, name, tip: `Throw the ${name} all the way, and start it from your chin.` };
}

const PRAISE = ['Good.', 'Nice.', 'Sharp.', 'That’s it.', 'Clean.', 'Yes!', 'Beautiful.', 'Crisp.'];
export const praise = () => vary('praise', PRAISE);

/** The guard cue with left or right in it, like every other correction. */
export function guardText(cue: string | null | undefined, stance: Stance): string {
  const role = cue === 'Rear hand up' ? 'rear' : cue === 'Lead hand up' ? 'lead' : null;
  return role ? `${cap(handName(role, stance))} hand up` : 'Hands up!';
}

/** Decides which flaws get spoken in free rounds: only repeated ones, one at a time, with space
 * between them, and says so when it's fixed. */
export class CorrectionCoach {
  private recent: { code: FlawCode; hand: HandRole; t: number }[] = [];
  private lastAt = -Infinity;
  private lastByCode = new Map<string, number>();
  private guardAt = -Infinity;
  private watching: { code: FlawCode; hand: HandRole; clean: number } | null = null;
  constructor(private verbosity: Settings['verbosity'], private stance: Stance, private rand: () => number = Math.random) {}

  private gap() { return this.verbosity === 'chatty' ? 7000 : 11000; }

  onPunch(ev: PunchEvent, t: number): string | null {
    if (this.verbosity === 'minimal' || ev.base === 'unclear' || ev.verdict.status === 'unclear') return null;
    if (ev.verdict.status === 'clean') {
      const w = this.watching;
      if (w && w.hand === ev.hand && ++w.clean >= 4) {
        this.watching = null;
        if (t - this.lastAt < 2500) return null;
        this.lastAt = t;
        return vary('fixed', ['Better.', 'That’s fixed it.', 'There you go.', 'Much better.'], this.rand);
      }
      return null;
    }
    const code = ev.verdict.code;
    if (!code) return null;
    if (this.watching?.code === code) this.watching.clean = 0;
    this.recent = [...this.recent.filter((r) => t - r.t < 20000), { code, hand: ev.hand, t }];
    const same = this.recent.filter((r) => r.code === code && r.hand === ev.hand).length;
    if (same < 2 || t - this.lastAt < this.gap() || t - (this.lastByCode.get(code) ?? -Infinity) < this.gap() * 2) return null;
    this.lastAt = t; this.lastByCode.set(code, t); this.recent = [];
    this.watching = { code, hand: ev.hand, clean: 0 };
    return flawLine(code, ev.base, ev.hand, this.stance, this.rand);
  }

  onGuardDrop(cue: string | null | undefined, t: number): string | null {
    const gap = this.verbosity === 'minimal' ? 15000 : this.verbosity === 'chatty' ? 5000 : 8000;
    if (t - this.guardAt < gap || t - this.lastAt < 2000) return null;
    this.guardAt = t; this.lastAt = t;
    const text = guardText(cue, this.stance);
    return vary('guard', text === 'Hands up!' ? [text, 'Guard up!', 'Both hands up.'] : [`${text}.`, `${text.replace(' up', ' to your chin')}.`], this.rand);
  }
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** Spoken end-of-round report: numbers first, then one thing for the next round. */
export function roundLine(d: SessionMetrics, stance: Stance, o: { pads?: { clean: number; total: number }; last?: boolean } = {}): string {
  const out = [o.last ? 'Time. That’s the last one.' : 'Time.'];
  const n = totalPunches(d), c = overallCleanPct(d);
  if (o.pads) out.push(o.pads.total ? `${o.pads.clean} of ${o.pads.total} combos clean.` : 'Breathe.');
  else if (n === 0) out.push('I didn’t see any punches.');
  else out.push(`${n} punch${n === 1 ? '' : 'es'}${c !== null && n >= 10 ? `, ${Math.round(c * 100)} percent clean` : ''}.`);
  if (o.last || n < 8) return out.join(' ');
  const worst = Object.entries(d.flaws).sort((a, b) => b[1] - a[1])[0];
  if (d.guardDrops >= 4) out.push(`Guard dropped ${times(d.guardDrops)}. Hands up next round.`);
  else if (worst && worst[1] >= 3) {
    const [base, code] = worst[0].split(':') as [PunchBase, FlawCode];
    out.push(`Next round: ${flawLine(code, base, base === 'jab' || base.startsWith('lead') ? 'lead' : 'rear', stance).toLowerCase()}`);
  } else if (c !== null && c >= 0.8) out.push(vary('round', ['Good round.', 'Sharp round.', 'Keep that up.']));
  return out.join(' ');
}

/** Spoken at the very end of a session. */
export function finalLine(m: SessionMetrics, focusTitle: string, ended: boolean): string {
  const n = totalPunches(m), c = overallCleanPct(m);
  const head = ended ? 'Session ended.' : vary('final', ['That’s the work done.', 'Session complete.', 'That’s it. Well done.']);
  if (n < 10) return head;
  return `${head} ${n} punches${c !== null ? `, ${Math.round(c * 100)} percent clean` : ''}. Next time: ${focusTitle.toLowerCase()}.`;
}

// Virtual pad-work logic: match thrown punches / head movements against a called combo
// in order, within a timing window, with clean form.
import type { ComboToken } from './combos';
import { PUNCH_NAME } from './punchDetector';
import type { HandRole, HeadMoveEvent, PunchBase, PunchEvent, RepVerdict } from './types';

export interface ComboResult {
  combo: ComboToken[];
  hits: ('clean' | 'flawed' | 'unclear' | 'miss' | 'wrong')[];
  verdict: RepVerdict;
  reactionMs: number | null;
  durationMs: number | null;
}

export const EVENT_LATENCY = 900;

export const handOf = (b: PunchBase): HandRole => (b === 'jab' || b === 'leadHook' || b === 'leadUppercut' ? 'lead' : 'rear');
/** The camera is sure it was another punch than the one called. Short of that you get the benefit of the
 * doubt: you know what you threw, and naming a punch is the hardest thing it does. */
export const clearlyOther = (ev: PunchEvent, called: PunchBase) =>
  ev.base !== 'unclear' && ev.base !== called && (ev.probs?.[called] ?? 0) < 0.22 && ev.confidence >= 0.75;

/** The same punch under the name it was called by, so it's counted and judged as what it was. */
export function asCalled(ev: PunchEvent, called: PunchBase): PunchEvent {
  if (ev.base === 'unclear' || ev.base === called) return ev;
  // the shoulder turn was judged for the other punch: that doesn't say anything about this one
  return { ...ev, base: called, verdict: ev.verdict.code === 'noRotation' ? { status: 'clean' } : ev.verdict };
}

export interface PadMatcherOpts {
  /** ms after the call to start the combo */
  startWindowMs: number;
  /** max ms between consecutive tokens */
  gapMs: number;
  /** a drill is about form: starting late is fine */
  noRush?: boolean;
}

/** Tracks one called combo. Feed events; it reports progress and the final result. */
export class ComboMatcher {
  idx = 0;
  hits: ComboResult['hits'] = [];
  private firstT: number | null = null;
  private lastT: number;
  done = false;
  result: ComboResult | null = null;
  firstFlaw: string | null = null;
  private looked: string | null = null;

  constructor(public combo: ComboToken[], public calledAt: number, private opts: PadMatcherOpts) {
    this.lastT = calledAt;
  }

  /** The punch as it should be counted: under the called name, unless it clearly was another one. */
  read(ev: PunchEvent): PunchEvent {
    const tok = this.combo[this.idx];
    return !this.done && tok?.kind === 'punch' && ev.tPeak >= this.calledAt && ev.hand === handOf(tok.base) && !clearlyOther(ev, tok.base) ? asCalled(ev, tok.base) : ev;
  }

  /** Feed a punch or head movement. Returns true if it advanced the combo. */
  feed(ev: PunchEvent | HeadMoveEvent): boolean {
    if (this.done) return false;
    const tok = this.combo[this.idx];
    const t = ev.kind === 'punch' ? ev.tPeak : ev.t;
    if (t < this.calledAt) return false;
    // Too slow? (judged on the punch's own impact time, not when the event arrives)
    const lim = this.idx === 0 ? this.opts.startWindowMs : this.opts.gapMs;
    if (t - this.lastT > lim && !(this.opts.noRush && this.idx === 0)) {
      this.push('miss', t, this.idx === 0 ? 'too slow off the call' : 'too slow between punches');
      return true;
    }
    if (tok.kind === 'punch') {
      if (ev.kind !== 'punch') return false; // ignore stray head movement during punch tokens
      if (ev.verdict.status === 'unclear' || ev.base === 'unclear') {
        this.push('unclear', t);
        return true;
      }
      if (ev.hand !== handOf(tok.base)) {
        // The next punch of the combo instead of this one: thrown and not seen, or left out. No way to tell, so it isn't "wrong hand".
        const next = this.combo[this.idx + 1];
        if (next?.kind === 'punch' && ev.hand === handOf(next.base) && !clearlyOther(ev, next.base)) {
          this.looked ??= 'looked one punch short';
          this.push('unclear', t);
          return this.feed(ev);
        }
        this.push('wrong', t, 'wrong hand');
        return true;
      }
      const okBase = ev.base === tok.base || !clearlyOther(ev, tok.base);
      // Body/head only enforced when explicitly a body call; head calls accept head shots.
      const okTarget = tok.target !== 'body' || ev.target === 'body';
      if (!okBase || !okTarget) {
        // The right hand but another punch: could still be a misread, so it's said, not held against you.
        if (okBase) this.push('wrong', t, 'that one was upstairs — go to the body');
        else { this.looked ??= `looked like a ${PUNCH_NAME[ev.base as PunchBase]}`; this.push('unclear', t); }
        return true;
      }
      const v = asCalled(ev, tok.base).verdict;
      this.push(v.status === 'clean' ? 'clean' : 'flawed', t, v.reason);
      return true;
    }
    if (ev.kind !== 'head') return false;
    const same = ev.type === tok.move || (tok.move === 'duck' && ev.type === 'roll') || (tok.move === 'roll' && ev.type === 'duck');
    this.push(same ? 'clean' : 'wrong', t, same ? undefined : `wrong way — ${tok.move === 'slipLeft' ? 'slip left' : tok.move === 'slipRight' ? 'slip right' : tok.move}`);
    return true;
  }

  private push(h: ComboResult['hits'][number], t: number, reason?: string) {
    this.hits.push(h);
    if (this.firstT === null) this.firstT = t;
    this.lastT = t;
    if (h !== 'clean' && !this.firstFlaw && reason) this.firstFlaw = reason;
    this.idx++;
    if (this.idx >= this.combo.length) this.finish();
  }

  /** Call every frame with current time to apply timeouts. Punch events arrive after the
   * hand returns, so allow `EVENT_LATENCY` grace before declaring a miss. */
  tick(now: number) {
    if (this.done) return;
    const limit = (this.idx === 0 ? this.opts.startWindowMs : this.opts.gapMs) + EVENT_LATENCY;
    if (now - this.lastT > limit) {
      while (this.hits.length < this.combo.length) this.hits.push('miss');
      if (!this.firstFlaw) this.firstFlaw = this.idx === 0 ? 'too slow off the call' : 'finish the combo';
      this.finish();
    }
  }

  private finish() {
    this.done = true;
    const anyWrong = this.hits.some((h) => h === 'wrong' || h === 'miss');
    const anyFlawed = this.hits.includes('flawed');
    const unclearOnly = !anyWrong && !anyFlawed && this.hits.includes('unclear');
    const verdict: RepVerdict = anyWrong
      ? { status: 'flawed', reason: this.firstFlaw ?? 'wrong combo', code: this.hits.includes('miss') ? 'late' : 'wrongPunch' }
      : anyFlawed
        ? { status: 'flawed', reason: this.firstFlaw ?? 'form', code: 'otherHandDropped' }
        : unclearOnly
          ? { status: 'unclear', code: 'lowConfidence', ...(this.looked ? { reason: this.looked } : {}) }
          : { status: 'clean' };
    this.result = {
      combo: this.combo,
      hits: this.hits,
      verdict,
      reactionMs: this.firstT !== null ? this.firstT - this.calledAt : null,
      durationMs: this.firstT !== null ? this.lastT - this.firstT : null,
    };
  }
}

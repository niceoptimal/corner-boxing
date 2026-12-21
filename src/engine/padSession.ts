// Virtual pad-work logic: match thrown punches / head movements against a called combo
// in order, within a timing window, with clean form.
import type { ComboToken } from './combos';
import type { HeadMoveEvent, PunchEvent, RepVerdict } from './types';

export interface ComboResult {
  combo: ComboToken[];
  hits: ('clean' | 'flawed' | 'unclear' | 'miss' | 'wrong')[];
  verdict: RepVerdict;
  reactionMs: number | null;
  durationMs: number | null;
}

export const EVENT_LATENCY = 900;

export interface PadMatcherOpts {
  /** ms after the call to start the combo */
  startWindowMs: number;
  /** max ms between consecutive tokens */
  gapMs: number;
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

  constructor(public combo: ComboToken[], public calledAt: number, private opts: PadMatcherOpts) {
    this.lastT = calledAt;
  }

  /** Feed a punch or head movement. Returns true if it advanced the combo. */
  feed(ev: PunchEvent | HeadMoveEvent): boolean {
    if (this.done) return false;
    const tok = this.combo[this.idx];
    const t = ev.kind === 'punch' ? ev.tPeak : ev.t;
    if (t < this.calledAt) return false;
    // Too slow? (judged on the punch's own impact time, not when the event arrives)
    const lim = this.idx === 0 ? this.opts.startWindowMs : this.opts.gapMs;
    if (t - this.lastT > lim) {
      this.push('miss', t, this.idx === 0 ? 'too slow off the call' : 'too slow between punches');
      return true;
    }
    if (tok.kind === 'punch') {
      if (ev.kind !== 'punch') return false; // ignore stray head movement during punch tokens
      if (ev.verdict.status === 'unclear' || ev.base === 'unclear') {
        this.push('unclear', t);
        return true;
      }
      const okBase = ev.base === tok.base;
      // Body/head only enforced when explicitly a body call; head calls accept head shots.
      const okTarget = tok.target === 'body' ? ev.target === 'body' : ev.target === 'head';
      if (!okBase || !okTarget) {
        // A wrong punch with the right hand might be a misread; with the wrong hand it's clearly wrong.
        this.push('wrong', t, okBase ? (tok.target === 'body' ? 'that one was upstairs — go to the body' : 'keep it to the head') : tok.num > 4 ? 'that wasn’t an uppercut' : `that wasn’t a ${tok.num}`);
        return true;
      }
      this.push(ev.verdict.status === 'clean' ? 'clean' : 'flawed', t, ev.verdict.reason);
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
          ? { status: 'unclear', code: 'lowConfidence' }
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

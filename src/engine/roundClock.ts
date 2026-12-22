// Round timer state machine (pure): get-ready -> round -> rest -> ... -> done.
export interface RoundConfig { rounds: number; roundSec: number; restSec: number; warnSec: number; readySec: number }
export type ClockPhase = 'ready' | 'round' | 'rest' | 'done';
export type ClockEvent =
  | { type: 'roundStart'; round: number }
  | { type: 'half'; round: number }
  | { type: 'warning'; round: number }
  | { type: 'restWarning'; nextRound: number }
  | { type: 'roundEnd'; round: number }
  | { type: 'countdown'; n: number }
  | { type: 'done' };

export class RoundClock {
  phase: ClockPhase = 'ready';
  round = 0; // 1-based during round/rest
  remainingMs: number;
  private warned = false;
  private halved = false;
  private lastCount = 99;
  constructor(public cfg: RoundConfig) { this.remainingMs = cfg.readySec * 1000; }

  get remainingSec() { return this.remainingMs / 1000; }
  get phaseTotalSec() { return this.phase === 'round' ? this.cfg.roundSec : this.phase === 'rest' ? this.cfg.restSec : this.cfg.readySec; }

  tick(dtMs: number): ClockEvent[] {
    const ev: ClockEvent[] = [];
    if (this.phase === 'done') return ev;
    this.remainingMs -= dtMs;
    if (this.phase === 'round' && !this.halved && this.cfg.roundSec >= 60 && this.remainingMs <= this.cfg.roundSec * 500) {
      this.halved = true; ev.push({ type: 'half', round: this.round });
    }
    if (this.phase === 'round' && !this.warned && this.cfg.warnSec > 0 && this.remainingMs <= this.cfg.warnSec * 1000 && this.cfg.roundSec > this.cfg.warnSec + 5) {
      this.warned = true; ev.push({ type: 'warning', round: this.round });
    }
    if (this.phase === 'rest' && !this.warned && this.cfg.restSec >= 20 && this.remainingMs <= 10_000) {
      this.warned = true; ev.push({ type: 'restWarning', nextRound: this.round + 1 });
    }
    if (this.phase !== 'round') {
      const n = Math.ceil(this.remainingMs / 1000);
      if (n <= 3 && n >= 1 && n < this.lastCount) { this.lastCount = n; ev.push({ type: 'countdown', n }); }
    }
    while (this.remainingMs <= 0) {
      if (this.phase === 'round') {
        ev.push({ type: 'roundEnd', round: this.round });
        if (this.round >= this.cfg.rounds) { this.phase = 'done'; ev.push({ type: 'done' }); break; }
        this.phase = 'rest'; this.warned = false; this.remainingMs += this.cfg.restSec * 1000; this.lastCount = 99;
      } else {
        this.round++; this.phase = 'round'; this.warned = false; this.halved = false; this.remainingMs += this.cfg.roundSec * 1000;
        ev.push({ type: 'roundStart', round: this.round });
      }
    }
    return ev;
  }

  /** End the current round early (e.g. gassed). */
  endRoundNow(): ClockEvent[] {
    if (this.phase !== 'round') return [];
    this.remainingMs = 0;
    this.warned = true; this.halved = true;
    return this.tick(0);
  }

  /** Drop remaining rounds down to `n` total. */
  setRounds(n: number) { this.cfg = { ...this.cfg, rounds: Math.max(this.round, n) }; }
  /** Break off into a short rest without a bell (e.g. after a gassed recovery). */
  restNow(sec: number) {
    if (this.phase === 'done') return;
    this.phase = this.round > 0 ? 'rest' : 'ready';
    this.remainingMs = sec * 1000; this.lastCount = 99; this.warned = true;
  }
  /**
   * After "I'm gassed" and a breather: one round comes off the plan. With rounds to spare the next one
   * starts after a short rest; otherwise you carry on right where you stopped.
   */
  easeOff(restSec: number): 'rest' | 'resume' {
    const left = this.cfg.rounds - this.round;
    if (this.phase !== 'done' && left > 1) { this.setRounds(this.cfg.rounds - 1); this.restNow(restSec); return 'rest'; }
    if (this.phase === 'round') this.setRounds(this.round);
    return 'resume';
  }
  /** Start the get-ready countdown over (the person stepped out of the picture). */
  restartReady() { if (this.phase === 'ready') { this.remainingMs = this.cfg.readySec * 1000; this.lastCount = 99; } }
  extendRest(sec: number) { if (this.phase === 'rest') this.remainingMs += sec * 1000; }
}

/**
 * Holds a session until the person is really in place. You tap Start at the phone, then need to walk
 * back 2-3 m and get your hands up, so nothing counts until the camera has seen you, far enough
 * away, for a moment. If it can't, it asks (out loud, less and less often) instead of starting blind.
 */
export class ReadyGate {
  ok = false;
  private t0: number | null = null;
  private seenSince: number | null = null;
  private lostSince: number | null = null;
  private nextPrompt = 0;
  private prompts = 0;
  constructor(public opts: { minMs: number; holdMs: number } = { minMs: 3000, holdMs: 1000 }) {}

  restart(opts = this.opts) {
    this.opts = opts; this.ok = false; this.t0 = null; this.seenSince = null; this.lostSince = null; this.prompts = 0;
  }
  force() { this.ok = true; this.lostSince = null; }
  waitedMs(t: number) { return this.t0 === null ? 0 : t - this.t0; }

  /** `busy`: the coach is still explaining. Returns what just happened. */
  update(t: number, seen: boolean, busy = false): 'found' | 'lost' | 'prompt' | null {
    if (this.t0 === null) { this.t0 = t; this.nextPrompt = t + 6000; }
    if (this.ok) {
      if (seen) this.lostSince = null;
      else if (this.lostSince === null) this.lostSince = t;
      else if (t - this.lostSince > 1500) { this.restart(); return 'lost'; }
      return null;
    }
    if (seen) {
      this.seenSince ??= t;
      if (!busy && t - this.seenSince >= this.opts.holdMs && t - this.t0 >= this.opts.minMs) { this.ok = true; this.lostSince = null; return 'found'; }
      return null;
    }
    this.seenSince = null;
    if (!busy && t >= this.nextPrompt) { this.nextPrompt = t + 8000 + 4000 * Math.min(4, this.prompts++); return 'prompt'; }
    return null;
  }
}

// Round timer state machine (pure): get-ready -> round -> rest -> ... -> done.
export interface RoundConfig { rounds: number; roundSec: number; restSec: number; warnSec: number; readySec: number }
export type ClockPhase = 'ready' | 'round' | 'rest' | 'done';
export type ClockEvent =
  | { type: 'roundStart'; round: number }
  | { type: 'warning'; round: number }
  | { type: 'roundEnd'; round: number }
  | { type: 'countdown'; n: number }
  | { type: 'done' };

export class RoundClock {
  phase: ClockPhase = 'ready';
  round = 0; // 1-based during round/rest
  remainingMs: number;
  private warned = false;
  private lastCount = 99;
  constructor(public cfg: RoundConfig) { this.remainingMs = cfg.readySec * 1000; }

  get remainingSec() { return this.remainingMs / 1000; }
  get phaseTotalSec() { return this.phase === 'round' ? this.cfg.roundSec : this.phase === 'rest' ? this.cfg.restSec : this.cfg.readySec; }

  tick(dtMs: number): ClockEvent[] {
    const ev: ClockEvent[] = [];
    if (this.phase === 'done') return ev;
    this.remainingMs -= dtMs;
    if (this.phase === 'round' && !this.warned && this.cfg.warnSec > 0 && this.remainingMs <= this.cfg.warnSec * 1000 && this.cfg.roundSec > this.cfg.warnSec + 5) {
      this.warned = true; ev.push({ type: 'warning', round: this.round });
    }
    if (this.phase !== 'round') {
      const n = Math.ceil(this.remainingMs / 1000);
      if (n <= 3 && n >= 1 && n < this.lastCount) { this.lastCount = n; ev.push({ type: 'countdown', n }); }
    }
    while (this.remainingMs <= 0) {
      if (this.phase === 'round') {
        ev.push({ type: 'roundEnd', round: this.round });
        if (this.round >= this.cfg.rounds) { this.phase = 'done'; ev.push({ type: 'done' }); break; }
        this.phase = 'rest'; this.remainingMs += this.cfg.restSec * 1000; this.lastCount = 99;
      } else {
        this.round++; this.phase = 'round'; this.warned = false; this.remainingMs += this.cfg.roundSec * 1000;
        ev.push({ type: 'roundStart', round: this.round });
      }
    }
    return ev;
  }

  /** End the current round early (e.g. gassed). */
  endRoundNow(): ClockEvent[] {
    if (this.phase !== 'round') return [];
    this.remainingMs = 0;
    this.warned = true;
    return this.tick(0);
  }

  /** Drop remaining rounds down to `n` total. */
  setRounds(n: number) { this.cfg = { ...this.cfg, rounds: Math.max(this.round, n) }; }
  extendRest(sec: number) { if (this.phase === 'rest') this.remainingMs += sec * 1000; }
}

import { describe, expect, it } from 'vitest';
import { RoundClock, type ClockEvent } from '../src/engine/roundClock';

describe('round clock', () => {
  it('runs ready -> rounds with rest -> done, with a 10 s warning and countdown', () => {
    const c = new RoundClock({ rounds: 2, roundSec: 30, restSec: 10, warnSec: 10, readySec: 5 });
    const ev: ClockEvent[] = [];
    for (let i = 0; i < 1000 && c.phase !== 'done'; i++) ev.push(...c.tick(100));
    const types = ev.map((e) => e.type);
    expect(types.filter((t) => t === 'roundStart').length).toBe(2);
    expect(types.filter((t) => t === 'warning').length).toBe(2);
    expect(types.filter((t) => t === 'roundEnd').length).toBe(2);
    expect(types[types.length - 1]).toBe('done');
    expect(ev.filter((e) => e.type === 'countdown').map((e) => (e as { n: number }).n)).toEqual([3, 2, 1, 3, 2, 1]);
  });
  it('can end a round early and cut rounds', () => {
    const c = new RoundClock({ rounds: 3, roundSec: 60, restSec: 30, warnSec: 10, readySec: 0 });
    c.tick(1000);
    expect(c.phase).toBe('round');
    c.setRounds(1);
    const ev = c.endRoundNow();
    expect(ev.map((e) => e.type)).toEqual(['roundEnd', 'done']);
  });
});

describe('carrying on after "I\'m gassed"', () => {
  const make = (rounds: number) => new RoundClock({ rounds, roundSec: 60, restSec: 30, warnSec: 10, readySec: 5 });
  it('takes one round off and rests first when there are rounds to spare', () => {
    const c = make(4); c.tick(5000); c.tick(20_000);
    expect(c.easeOff(6)).toBe('rest');
    expect([c.phase, c.cfg.rounds, c.remainingSec]).toEqual(['rest', 3, 6]);
  });
  it('finishes the round you were in when nothing else is left, instead of ending the exercise', () => {
    for (const rounds of [1, 2]) {
      const c = make(rounds); c.tick(5000); c.tick(20_000);
      expect(c.easeOff(6)).toBe('resume');
      expect([c.phase, c.round, c.cfg.rounds, c.remainingSec]).toEqual(['round', 1, 1, 40]);
      expect(c.tick(40_000).map((e) => e.type)).toContain('done');
    }
  });
  it('keeps the last round when you stop in the rest before it', () => {
    const c = make(2); c.tick(5000); c.tick(60_000); c.tick(5000);
    expect(c.easeOff(6)).toBe('resume');
    expect([c.phase, c.cfg.rounds, c.remainingSec]).toEqual(['rest', 2, 25]);
  });
});

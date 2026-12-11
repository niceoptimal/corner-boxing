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

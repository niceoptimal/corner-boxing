import { describe, expect, it } from 'vitest';
import { generateWorkout } from '../src/engine/adaptive';
import { campDay, campWorkout, daysBetween, midnight, normalizeCamp, phaseStarts, plusDays, type Camp } from '../src/engine/fightCamp';
import { emptySkillModel } from '../src/engine/skillModel';

const start = new Date(2026, 2, 2).getTime(); // runs across the change to summer time
const camp = (days: number, o: Partial<Camp> = {}): Camp => ({ start, fight: plusDays(start, days), rounds: 3, roundSec: 180, restSec: 60, ...o });
const plan = (minutes = 35, level = 5) => generateWorkout({ minutes, level, skills: emptySkillModel(), weakPoints: [], seed: 3 });
const at = (c: Camp, daysLeft: number) => plusDays(c.fight, -daysLeft) + 20 * 3600_000;

describe('fight camp', () => {
  it('goes through every phase in order, whatever its length', () => {
    for (let days = 14; days <= 84; days++) {
      const c = camp(days), seen: string[] = [];
      for (let d = days; d >= -1; d--) { const x = campDay(c, at(c, d)); expect(x.daysLeft).toBe(d); expect(x.week).toBeLessThanOrEqual(x.weeks); if (seen.at(-1) !== x.phase) seen.push(x.phase); }
      expect(seen).toEqual(['build', 'sharpen', 'peak', 'taper', 'eve', 'night', 'over']);
      expect(phaseStarts(c).map((p) => p.from)).toEqual(phaseStarts(c).map((p) => p.from).sort((a, b) => a - b));
    }
  });
  it('counts days, not hours', () => {
    expect(daysBetween(new Date(2026, 2, 28, 23, 50).getTime(), new Date(2026, 2, 30, 0, 5).getTime())).toBe(2);
    expect(campDay(camp(42), start + 23.9 * 3600_000).daysLeft).toBe(42);
  });
  it('has you box your real rounds before the fight and on the night', () => {
    const c = camp(42), pads = (d: number) => campWorkout(plan(), c, at(c, d)).blocks.find((b) => b.kind === 'pads');
    expect(pads(10)).toMatchObject({ rounds: 3, roundSec: 180, restSec: 60 });
    expect(pads(0)).toMatchObject({ title: 'Fight night', rounds: 3, roundSec: 180, restSec: 60 });
    expect(pads(1)).toBeUndefined();
  });
  it('gets lighter before the fight, and you warm up before the bell', () => {
    const c = camp(42), min = (d: number) => campWorkout(plan(), c, at(c, d)).estMinutes;
    expect(min(4)).toBeLessThan(min(12) * 0.85);
    expect(min(1)).toBeLessThan(min(4));
    const kinds = campWorkout(plan(), c, at(c, 0)).blocks.map((b) => b.kind);
    expect(kinds).toEqual(['rope', 'shadow', 'pads', 'cooldown']);
  });
  it('keeps to the time you have, at every level and length', () => {
    for (const minutes of [15, 30, 35, 40, 45]) for (const level of [1, 5, 10]) for (const d of [40, 20, 12, 5]) {
      const c = camp(42), base = plan(minutes, level), w = campWorkout(base, c, at(c, d));
      expect(w.estMinutes).toBeLessThanOrEqual(Math.max(minutes + 5, base.estMinutes + 5));
      expect(w.blocks.every((b) => !('rounds' in b) || b.rounds >= 1)).toBe(true);
      expect(base).toEqual(plan(minutes, level)); // the plan itself isn't touched
    }
  });
  it('makes room for six long rounds instead of doubling the day', () => {
    for (const minutes of [30, 45]) {
      const c = camp(42, { rounds: 6 }), w = campWorkout(plan(minutes), c, at(c, 12));
      expect(w.blocks.find((b) => b.kind === 'pads')).toMatchObject({ rounds: 6, roundSec: 180 });
      expect(w.blocks[0].kind).toBe('rope');
      expect(w.estMinutes).toBeLessThanOrEqual(Math.max(minutes + 3, 34));
    }
  });
  it('changes nothing once it’s over, and ignores broken data', () => {
    const c = camp(20), p = plan();
    expect(campWorkout(p, c, at(c, -3))).toBe(p);
    expect(normalizeCamp(null)).toBeNull();
    expect(normalizeCamp({ ...c, fight: c.start })).toBeNull();
    expect(normalizeCamp({ ...c, rounds: 'x' })).toBeNull();
    expect(normalizeCamp({ ...c, fight: c.fight + 5000 })).toEqual({ ...c, fight: midnight(c.fight) });
  });
});

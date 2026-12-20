import { describe, expect, it } from 'vitest';
import { TRACKS } from '../src/content/lessons';
import { emptyMetrics } from '../src/engine/metrics';
import { halfOf, isUnlocked, lessonAfter, nextLesson } from '../src/screens/nextStep';
import { thin, trend, weekBars } from '../src/screens/progressStats';
import { shuffleOptions } from '../src/ui/Quiz';
import { niceTicks, smoothPath } from '../src/ui/charts';

const T = new Date(2026, 2, 4, 18).getTime();

describe('charts', () => {
  it('axis steps are round and cover the data', () => {
    const t = niceTicks(0, 174);
    expect(t[0]).toBeLessThanOrEqual(0);
    expect(t.at(-1)!).toBeGreaterThanOrEqual(174);
    expect(niceTicks(0, 100)).toContain(50);
    expect(niceTicks(5, 5)).toEqual([5]);
  });
  it('a curve never leaves the range of its points', () => {
    const d = smoothPath([[0, 10], [10, 0], [20, 10], [30, 10]]);
    const ys = [...d.matchAll(/-?[\d.]+,(-?[\d.]+)/g)].map((m) => +m[1]);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(10);
    expect(smoothPath([])).toBe('');
  });
  it('long histories are averaged, not dropped', () => {
    const p = Array.from({ length: 100 }, (_, i) => ({ x: i, date: T + i * 864e5, y: i, label: 'x' }));
    const t = thin(p);
    expect(t).toHaveLength(30);
    expect(t.reduce((a, q) => a + q.y, 0) / 30).toBeCloseTo(49.5, 0);
  });
  it('a trend needs three points', () => {
    expect(trend([{ y: 1 }, { y: 2 }])).toBeNull();
    expect(trend([{ y: 1 }, { y: 2 }, { y: 4 }])).toBe(3);
  });
  it('empty weeks stay visible', () => {
    const s = { date: T, type: 'pads' as const, title: 'x', durationSec: 60, metrics: emptyMetrics(), notes: [] };
    expect(weekBars([s], () => 7, '4w', T).map((b) => b.value)).toEqual([0, 0, 0, 7]);
  });
});

describe('what to do next', () => {
  it('starts at the first lesson and moves on', () => {
    const a = TRACKS[0].lessons[0].id, b = TRACKS[0].lessons[1].id;
    expect(nextLesson({}, null)!.lesson.id).toBe(a);
    expect(nextLesson({ [a]: { passed: true, date: 1 } } as never, null)!.lesson.id).toBe(b);
    expect(lessonAfter(a, {}, null)!.id).toBe(b);
    expect(lessonAfter('nope', {}, null)).toBeNull();
  });
  it('a locked track opens after half of the one before, or by hand', () => {
    const t = TRACKS.find((x) => x.requires)!;
    const req = TRACKS.find((x) => x.id === t.requires)!;
    expect(isUnlocked(t, {}, null)).toBe(false);
    expect(isUnlocked(t, {}, null, [t.id])).toBe(true);
    const prog = Object.fromEntries(req.lessons.slice(0, halfOf(req)).map((l) => [l.id, { passed: true, date: 1 }]));
    expect(isUnlocked(t, prog as never, null)).toBe(true);
  });
});

describe('quiz', () => {
  it('shuffling keeps the right answer right', () => {
    const q = { q: '?', options: ['a', 'b', 'c', 'd'], answer: 1, why: '' };
    for (let i = 0; i < 20; i++) {
      const [s] = shuffleOptions([q]);
      expect([...s.options].sort()).toEqual(q.options);
      expect(s.options[s.answer]).toBe('b');
    }
  });
});

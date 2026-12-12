import { describe, expect, it } from 'vitest';
import { TRACKS } from '../src/content/lessons';
import { SOURCES } from '../src/content/sources';

describe('lesson sources', () => {
  const all = TRACKS.flatMap((t) => t.lessons);
  it('every lesson cites a source, or says plainly that it is general advice', () => {
    const missing = all.filter((l) => !l.sources?.length && !/not taken from a boxing source|not a complete self-defence system/.test(l.honesty ?? ''));
    expect(missing.map((l) => l.id)).toEqual([]);
  });
  it('every source has a working-looking https link and a year', () => {
    for (const s of Object.values(SOURCES)) { expect(s.url).toMatch(/^https:\/\//); expect(s.year).toBeGreaterThan(2000); }
  });
});

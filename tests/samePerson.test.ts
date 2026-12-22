import { describe, expect, it } from 'vitest';
import { SamePerson } from '../src/engine/samePerson';
import { Tracker } from '../src/engine/tracker';
import type { PoseFrame } from '../src/engine/types';
import { ACTIVITIES } from './fightSim';
import { persona, personaIdle, PERSONAS } from './personas';

const away = (f: PoseFrame, t: number): PoseFrame => ({ ...f, t, image: f.image.map((p) => ({ ...p, x: 0.5 + (p.x - 0.5) * 0.8 + 0.22, y: 0.55 + (p.y - 0.55) * 0.8 })) });
const round = (s: number) => {
  const a = persona(PERSONAS[s % PERSONAS.length], s), b = persona(PERSONAS[(s + 3) % PERSONAS.length], s + 50);
  return { a, me: personaIdle(a, ACTIVITIES[s % ACTIVITIES.length], s, 60).frames, other: personaIdle(b, ACTIVITIES[(s * 3 + 1) % ACTIVITIES.length], s + 9, 60).frames };
};

describe('somebody walks through the picture', () => {
  it('does not turn into punches', () => {
    const count = (visitor: boolean) => {
      let n = 0;
      for (let s = 1; s <= 14; s++) {
        const { a, me, other } = round(s), tr = new Tracker({ stance: a.fighter.stance, calib: null });
        me.forEach((f, i) => {
          const o = other[i]?.frame, there = visitor && f.t % 4000 > 2000 && f.t % 4000 < 3000 && o;
          n += tr.process(there ? away(o, f.t) : f.frame, f.t).punches.length;
        });
      }
      return n;
    };
    expect(count(true)).toBeLessThanOrEqual(count(false) + 1);
  });

  it('follows the new person when they stay', () => {
    const { me, other } = round(2), w = new SamePerson(), seen: string[] = [];
    me.forEach((f, i) => { const o = other[i]?.frame; if (f.frame && o) seen.push(w.check(f.t > 3000 ? away(o, f.t) : { ...f.frame, t: f.t })); });
    expect(seen).toContain('skip');
    expect(seen.filter((x) => x === 'new')).toHaveLength(1);
    expect(seen.at(-1)).toBe('same');
  });
});

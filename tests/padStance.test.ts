// He shows a combination in YOUR stance: for a southpaw that means the right foot in front.
import { describe, expect, it } from 'vitest';
import { parseCombo } from '../src/engine/combos';
import { LM } from '../src/engine/landmarks';
import { ComboShow } from '../src/engine/padBot';
import { botFrame, type BotScene } from '../src/session/botDraw';

function run(stance: BotScene['stance']) {
  const show = new ComboShow(parseCombo('1-2'), 11_000, 600);
  const sc: BotScene = { stance, beatMs: 600, combo: null, show: null, tellAmp: 1, labelTells: false, taggedAt: -1e9, banner: null, resting: false };
  // > 0: his left foot is the one in front (toward you = -z)
  const lead: Record<string, number> = {};
  let jump = 0, last: number | null = null;
  for (let t = 10_000; t < show.end + 1500; t += 16) {
    sc.show = t >= 11_000 && t < show.end ? show : null;
    const p = botFrame(sc, t).pose, z = p[LM.rightAnkle].z - p[LM.leftAnkle].z;
    if (last !== null) jump = Math.max(jump, Math.abs(z - last));
    last = z;
    if (t <= 10_900) lead.before = z;
    if (t <= show.at[0]) lead.jab = z;
    if (t <= show.at[1]) lead.cross = z;
    lead.after = z;
  }
  return { ...lead, jump } as Record<'before' | 'jab' | 'cross' | 'after' | 'jump', number>;
}

describe('the stance he shows it in', () => {
  it('is left foot in front for orthodox, all the way through', () => {
    const f = run('orthodox');
    for (const k of ['before', 'jab', 'cross', 'after'] as const) expect(f[k]).toBeGreaterThan(0.1);
  });
  it('is right foot in front for a southpaw, and he steps back into his own after', () => {
    const f = run('southpaw');
    expect(f.jab).toBeLessThan(-0.1);
    expect(f.cross).toBeLessThan(-0.1);
    expect(f.before).toBeGreaterThan(0.1);
    expect(f.after).toBeGreaterThan(0.1);
  });
  it('changes with a hop, not a jump cut', () => expect(run('southpaw').jump).toBeLessThan(0.12));
});

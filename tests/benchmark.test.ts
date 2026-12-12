// Detection benchmark: randomised punches and combos across bodies, camera angles, speeds,
// extension, frame rates, noise, under-read depth and motion blur. Prints a report and
// enforces minimum standards.
import { describe, expect, it } from 'vitest';
import { HAND, KINDS, combo, negative, prng, randomCond, range, run, single } from './benchHelpers';
import type { PunchKind } from '../src/engine/synthPose';

describe('detection benchmark', () => {
  it('singles: counts, hands and types across random conditions', () => {
    const r = prng(2024);
    let n = 0, counted = 0, exact = 0, handOk = 0, typeOk = 0, clean = 0;
    const misses: string[] = [];
    const byKind: Record<string, { n: number; hit: number; type: number }> = {};
    for (let i = 0; i < 600; i++) {
      const k = KINDS[i % KINDS.length], c = randomCond(r);
      const ev = run(single(k, c, i + 1));
      n++;
      const b = (byKind[k] ??= { n: 0, hit: 0, type: 0 });
      b.n++;
      if (ev.length >= 1) { counted++; b.hit++; } else if (misses.length < 12) misses.push(`${k} ${JSON.stringify(c, (_k, v) => typeof v === 'number' ? +v.toFixed(2) : v)}`);
      if (ev.length === 1) exact++;
      if (ev.length === 1 && ev[0].hand === HAND[k]) handOk++;
      if (ev.length === 1 && ev[0].base === k) { typeOk++; b.type++; }
      if (ev.length === 1 && ev[0].verdict.status !== 'unclear') clean++;
    }
    const pct = (x: number) => `${((x / n) * 100).toFixed(1)}%`;
    console.info(`\nSINGLES n=${n}  counted ${pct(counted)}  exactly-once ${pct(exact)}  right hand ${pct(handOk)}  right type ${pct(typeOk)}  readable ${pct(clean)}`);
    for (const [k, b] of Object.entries(byKind)) console.info(`  ${k.padEnd(13)} counted ${((b.hit / b.n) * 100).toFixed(0)}%  type ${((b.type / b.n) * 100).toFixed(0)}%`);
    if (misses.length) console.info('  misses:\n   ' + misses.join('\n   '));
    (globalThis as { __bench?: unknown }).__bench = { counted: counted / n, exact: exact / n, hand: handOk / n, type: typeOk / n };
    // Floors at today's level (raise them as detection improves; never lower them).
    // Remaining misses: short uppercuts seen from the side with heavily under-read depth.
    expect(counted / n).toBeGreaterThanOrEqual(0.92);
    expect(exact / n).toBeGreaterThanOrEqual(0.92);
    expect(handOk / n).toBeGreaterThanOrEqual(0.92);
    expect(typeOk / n).toBeGreaterThanOrEqual(0.92);
  });

  it('combos: every punch counted, in order', () => {
    const r = prng(77);
    const COMBOS: PunchKind[][] = [['jab', 'cross'], ['jab', 'jab', 'cross'], ['jab', 'cross', 'leadHook'], ['leadHook', 'cross'], ['cross', 'leadHook', 'cross'], ['jab', 'rearUppercut', 'leadHook'], ['leadUppercut', 'cross']];
    let total = 0, got = 0, orderOk = 0, n = 0;
    for (let i = 0; i < 200; i++) {
      const ks = COMBOS[i % COMBOS.length], c = randomCond(r);
      const ev = run(combo(ks, c, i * 10 + 1, range(r, 40, 160)));
      n++; total += ks.length;
      got += Math.min(ev.length, ks.length);
      if (ev.length === ks.length && ev.every((e, j) => e.hand === HAND[ks[j]])) orderOk++;
    }
    console.info(`COMBOS n=${n}  punches counted ${((got / total) * 100).toFixed(1)}%  whole combo right ${((orderOk / n) * 100).toFixed(1)}%`);
    expect(got / total).toBeGreaterThanOrEqual(0.94);
    expect(orderOk / n).toBeGreaterThanOrEqual(0.87);
  });

  it('negatives: fidgets, face touches, guard resets and hand drops are not punches', () => {
    const r = prng(555);
    let fp = 0, n = 0;
    const names = ['fidget', 'touch face', 'hand drop', 'wipe brow', 'guard pushed out', 'guard reset'];
    const byKind: number[] = Array(6).fill(0);
    for (let i = 0; i < 600; i++) {
      const ev = run(negative(i, randomCond(r), r));
      n++;
      if (ev.length) { fp++; byKind[i % 6]++; }
    }
    console.info(`NEGATIVES n=${n}  false punches ${((fp / n) * 100).toFixed(1)}%  ${names.map((x, i) => `${x}:${byKind[i]}`).join(' ')}`);
    expect(fp / n).toBeLessThanOrEqual(0.01);
  });
});

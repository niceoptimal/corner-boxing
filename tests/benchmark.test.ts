// Detection benchmark: randomised punches and combos across bodies, camera angles, speeds,
// extension, frame rates, noise, under-read depth and motion blur. Prints a report and
// enforces minimum standards.
import { describe, expect, it } from 'vitest';
import { HAND, KINDS, combo, negative, prng, randomCond, range, run, single, occludeFarArm } from './benchHelpers';
import type { PunchKind } from '../src/engine/synthPose';
import { punchSequence } from '../src/engine/synthPose';
import { personalScale } from '../src/engine/punchDetector';
import type { CalibrationProfile } from '../src/engine/types';

describe('detection benchmark', () => {
  it('singles: counts, hands and types across random conditions', { timeout: 60000 }, () => {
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
    expect(counted / n).toBeGreaterThanOrEqual(0.97);
    expect(exact / n).toBeGreaterThanOrEqual(0.97);
    expect(handOk / n).toBeGreaterThanOrEqual(0.97);
    // 0.97 until Dec 2026: see the note in fightBenchmark.test.ts (real crosses were named hooks).
    expect(typeOk / n).toBeGreaterThanOrEqual(0.95);
    // Punches confident enough to grade (uppercuts used to land as 'unclear' and were never coached).
    expect(clean / n).toBeGreaterThanOrEqual(0.94);
  });

  it('combos: every punch counted, in order', { timeout: 60000 }, () => {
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
    expect(got / total).toBeGreaterThanOrEqual(0.98);
    expect(orderOk / n).toBeGreaterThanOrEqual(0.96);
  });

  it('negatives: fidgets, face touches, guard resets and hand drops are not punches', { timeout: 60000 }, () => {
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

  it('calibration fits detection to a short, snappy puncher', { timeout: 60000 }, () => {
    // Calibrate on this person's own short punches (as the calibration flow records them).
    const samples: Record<string, number[][]> = {};
    for (const k of KINDS) for (let s = 1; s <= 5; s++)
      for (const e of run(punchSequence(k, { seed: s, extent: 0.72 }))) (samples[k] ??= []).push(e.features);
    const calib: CalibrationProfile = {
      version: 1, createdAt: 0, stance: 'orthodox', shoulderWidth: 0.36, armLength: 0.54,
      guardDistLead: 0.45, guardDistRear: 0.45, headNeutral: { x: 0, y: -0.5, z: -0.2 }, headHipNeutral: { x: 0, y: -1.7, z: -0.2 },
      headPitch: 0, footRatio: 1.1, samples,
    };
    expect(personalScale(calib)).toBeLessThan(0.95);
    const r = prng(9);
    let without = 0, withCal = 0, n = 0;
    for (let i = 0; i < 300; i++) {
      const k = KINDS[i % 6], c = { ...randomCond(r), extent: range(r, 0.65, 0.78) };
      const frames = single(k, c, i + 1);
      n++;
      if (run(frames).length === 1) without++;
      if (run(frames, calib).length === 1) withCal++;
    }
    console.info(`SHORT PUNCHER n=${n}  counted without calibration ${((without / n) * 100).toFixed(1)}%  with ${((withCal / n) * 100).toFixed(1)}%  (scale ${personalScale(calib).toFixed(2)})`);
    // never costs more than a stray punch or two in a hundred
    expect(withCal).toBeGreaterThanOrEqual(without - 0.015 * n);
  });

  it('side-on: punching while turned 45-90° from the phone, far arm hidden', { timeout: 120000 }, () => {
    let n = 0, c = 0, t = 0, fp = 0, nn = 0;
    for (const yawAbs of [45, 70, 90]) for (const sign of [1, -1]) {
      const r = prng(yawAbs * 7 + (sign > 0 ? 1 : 2));
      for (let i = 0; i < 120; i++) {
        const k = KINDS[i % 6];
        const ev = run(occludeFarArm(single(k, { ...randomCond(r), yaw: sign * (yawAbs + range(r, -6, 6)) }, i + 1), i));
        n++;
        if (ev.length === 1 && ev[0].hand === HAND[k]) { c++; if (ev[0].base === k) t++; }
      }
      for (let i = 0; i < 60; i++) {
        fp += run(occludeFarArm(negative(i, { ...randomCond(r), yaw: sign * (yawAbs + range(r, -6, 6)) }, r), i)).length > 0 ? 1 : 0; nn++;
      }
    }
    console.info(`SIDE-ON n=${n}  counted ${((c / n) * 100).toFixed(1)}%  right type ${((t / n) * 100).toFixed(1)}%  false punches ${((fp / nn) * 100).toFixed(1)}%`);
    expect(c / n).toBeGreaterThanOrEqual(0.975);
    expect(t / n).toBeGreaterThanOrEqual(0.97);
    expect(fp / nn).toBeLessThanOrEqual(0.015);
  });
});

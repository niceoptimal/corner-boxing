import { describe, expect, it } from 'vitest';
import { bestVoice, sayable, voiceScore } from '../src/lib/speech';
import { renderSound, SOUND_IDS } from '../src/lib/sfx';
import { sided, sideName } from '../src/engine/punchDetector';
import { makeRound } from '../src/engine/testRound';
import { CorrectionCoach, flawLine, missingPart, roundLine, vary } from '../src/session/coachLines';
import { emptyMetrics, MetricsCollector, metricsDelta } from '../src/engine/metrics';
import { emptySkillModel, findWeakPoints, nextFocus } from '../src/engine/skillModel';
import { drillFor } from '../src/engine/adaptive';
import { BotCombo, botConfig, breakDown, PadFlow, type MittCue } from '../src/engine/padBot';
import { callText, comboFor, ComboPicker, parseCombo, placementCombo, rng } from '../src/engine/combos';
import { ReadyGate, RoundClock, type ClockEvent } from '../src/engine/roundClock';
import { START_LEVEL } from '../src/data/normalize';
import { scorePlacement } from '../src/engine/placement';
import type { PunchBase, PunchEvent } from '../src/engine/types';

let id = 1;
const punch = (base: PunchBase, hand: 'lead' | 'rear', tPeak: number, verdict: PunchEvent['verdict'] = { status: 'clean' }): PunchEvent => ({
  kind: 'punch', id: id++, base, target: 'head', hand, confidence: 0.9, tStart: tPeak - 150, tPeak, tEnd: tPeak + 200, guardReturnMs: 250, otherHandUp: true,
  shoulderTurnDeg: 20, hipTurnDeg: 10, features: [0, 0, 0, 0, 0, 0, 0, 0, 0], probs: { [base]: 0.9 }, verdict });
const flawed = (t: number) => punch('jab', 'lead', t, { status: 'flawed', reason: 'rear hand dropped', code: 'otherHandDropped' });

describe('voice', () => {
  it('prefers high-quality English voices and refuses other languages', () => {
    const vs = [{ name: 'Anna (Premium)', lang: 'de-DE' }, { name: 'Samantha', lang: 'en-US' }, { name: 'Ava (Premium)', lang: 'en-US' }];
    expect(bestVoice(vs)).toBe(2);
    expect(voiceScore(vs[0])).toBe(-1);
    expect(bestVoice([vs[0]])).toBe(-1);
  });
  it('spells out what a speech engine would trip over', () => {
    expect(sayable('Cool-down & stretch')).not.toContain('&');
    expect(sayable('2.5 m in front')).toContain('metres');
  });
});

describe('sounds', () => {
  it.each(SOUND_IDS)('%s is finite, audible and never clips', (s) => {
    const b = renderSound(s);
    let peak = 0;
    for (const x of b) { if (!Number.isFinite(x)) throw new Error('not finite'); peak = Math.max(peak, Math.abs(x)); }
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(1);
  });
});

describe('corrections', () => {
  it('speaks up on a repeated flaw, not the first, then leaves space, then says it is fixed', () => {
    const c = new CorrectionCoach('normal', 'orthodox', () => 0);
    expect(c.onPunch(flawed(0), 0)).toBeNull();
    expect(c.onPunch(flawed(1000), 1000)).toMatch(/right hand/i);
    for (let t = 2000; t < 9000; t += 1000) expect(c.onPunch(flawed(t), t)).toBeNull();
    const said = [0, 1, 2, 3].map((i) => c.onPunch(punch('jab', 'lead', 9500 + i * 500), 9500 + i * 500));
    expect(said.filter(Boolean).length).toBe(1);
  });
  it('names the correct hand for a southpaw', () => {
    expect(flawLine('otherHandDropped', 'jab', 'lead', 'southpaw', () => 0)).toMatch(/left hand/i);
  });
  it('never repeats itself back to back', () => {
    let last = '';
    for (let i = 0; i < 50; i++) { const l = vary('t', ['a', 'b', 'c']); expect(l).not.toBe(last); last = l; }
  });
  it('is honest about a round where nothing was seen', () => {
    expect(roundLine(emptyMetrics(), 'orthodox')).toContain('didn’t see any punches');
  });
});

describe('pads', () => {
  const cfg = botConfig(5);
  const mitts = (b: BotCombo) => b.cues.filter((c): c is MittCue => c.kind === 'mitt');
  const run = (b: BotCombo, until: number) => { for (let t = 0; t <= until; t += 33) b.tick(t, null); };
  it('a hook reported after the cross that followed it still counts', () => {
    const b = new BotCombo(parseCombo('1-3-2'), 0, cfg, rng(1));
    const [a, h, x] = mitts(b);
    b.onImpact(punch('jab', 'lead', a.at));
    const hook = h.at;
    b.onImpact(punch('cross', 'rear', x.at));
    expect(h.grade).toBe('unclear');
    b.onImpact(punch('leadHook', 'lead', hook));
    run(b, x.at + 3000);
    expect(mitts(b).map((m) => m.grade)).toEqual(['perfect', 'perfect', 'perfect']);
    expect(b.result!.verdict.status).toBe('clean');
  });
  it('waits while the call is still being spoken, up to a limit', () => {
    const b = new BotCombo(parseCombo('1-2'), 0, cfg, rng(1));
    const at = mitts(b)[0].at, gap = mitts(b)[1].at - at;
    b.delay(400); b.delay(5000);
    expect(mitts(b)[0].at).toBe(at + 1500);
    expect(mitts(b)[1].at - mitts(b)[0].at).toBe(gap);
  });
  it('nothing thrown is a no-show, and the breakdown stops at the punch that went wrong', () => {
    const b = new BotCombo(parseCombo('1-2'), 0, cfg, rng(1));
    run(b, 10000);
    expect(b.noShow).toBe(true);
    const c = new BotCombo(parseCombo('1-2-3-2'), 0, cfg, rng(1));
    mitts(c).forEach((m, i) => { m.grade = i === 2 ? 'miss' : 'perfect'; });
    expect(breakDown(c).length).toBe(3);
  });
  it('pace goes up on a streak and down after misses, within limits', () => {
    const f = new PadFlow();
    expect([f.record('clean'), f.record('clean'), f.record('clean')]).toEqual([null, null, 'up']);
    for (let i = 0; i < 60; i++) f.record('flawed');
    expect(f.offset).toBe(-3);
    expect(f.tempo).toBeLessThanOrEqual(1.25);
    const before = { ...f };
    f.record('unclear');
    expect({ ...f }).toEqual(before);
  });
  it('does not call the same combo twice in a row', () => {
    const p = new ComboPicker(rng(7), 'orthodox');
    let last = '', same = 0;
    for (let i = 0; i < 80; i++) { const c = callText(p.next(6, {}, true), 'numbers', 'orthodox'); if (c === last) same++; last = c; }
    expect(same).toBe(0);
  });
});

describe('clock and gate', () => {
  it('announces halfway and the end of a rest', () => {
    const c = new RoundClock({ rounds: 2, roundSec: 60, restSec: 30, warnSec: 10, readySec: 5 });
    const ev: ClockEvent[] = [];
    for (let i = 0; i < 3000 && c.phase !== 'done'; i++) ev.push(...c.tick(100));
    expect(ev.filter((e) => e.type === 'half').length).toBe(2);
    expect(ev.filter((e) => e.type === 'restWarning').length).toBe(1);
  });
  it('waits for the person, tolerates a blink, notices when they leave', () => {
    const g = new ReadyGate({ minMs: 3000, holdMs: 1000 });
    let found = -1;
    for (let t = 0; t < 6000 && found < 0; t += 100) if (g.update(t, t >= 500) === 'found') found = t;
    expect(found).toBe(3000);
    expect(g.update(3100, false)).toBeNull();
    expect(g.update(3600, true)).toBeNull();
    expect(g.update(3700, false)).toBeNull();
    expect(g.update(5300, false)).toBe('lost');
    expect(g.ok).toBe(false);
  });
});

describe('calls', () => {
  it('mirrors slip directions for a southpaw', () => {
    const own = (st: 'orthodox' | 'southpaw') => { const p = new ComboPicker(rng(3), st); return Array.from({ length: 400 }, () => callText(p.next(7, {}, true), 'numbers', st)); };
    const a = own('orthodox'), b = own('southpaw');
    // after the slip comes the hand it loads: slip right -> right hand (2 for orthodox, 1/3 for southpaw)
    expect(a.some((s) => s.includes('slip right, two'))).toBe(true);
    expect(a.some((s) => s.includes('slip left, two'))).toBe(false);
    expect(b.some((s) => s.includes('slip left, two'))).toBe(true);
    expect(b.some((s) => s.includes('slip right, two'))).toBe(false);
  });
  it('drill titles and goals use real plurals', () => {
    for (const base of ['jab', 'cross', 'leadHook', 'rearUppercut'] as PunchBase[])
      for (const code of ['slowReturn', 'otherHandDropped', 'noRotation'] as const) {
        const m = emptyMetrics(); m.punches[base] = { total: 20, clean: 4, flawed: 16, unclear: 0 }; m.flaws[`${base}:${code}`] = 16;
        const text = JSON.stringify(findWeakPoints([m], emptySkillModel()).map((w) => drillFor(w, 4)));
        expect(text).toContain('clean');
        expect(text).not.toMatch(/crosss/i);
      }
  });
  it('stance time does not depend on the camera rate', () => {
    const a = new MetricsCollector(), b = new MetricsCollector();
    for (let i = 0; i < 300; i++) a.addStance(i % 2 === 0, 1000 / 30);
    for (let i = 0; i < 600; i++) b.addStance(i % 4 < 2, 1000 / 60);
    expect(b.m.stanceFrames).toBeCloseTo(a.m.stanceFrames, 3);
    expect(b.m.stanceOkFrames).toBeCloseTo(a.m.stanceOkFrames, 3);
  });
});

describe('scores', () => {
  it('a delta only contains this round', () => {
    const a = emptyMetrics(); a.punches.jab.total = 5; a.guardDrops = 2; a.flaws['jab:slowReturn'] = 1;
    const b = structuredClone(a); b.punches.jab.total = 9; b.guardDrops = 3; b.flaws['jab:slowReturn'] = 4;
    const d = metricsDelta(a, b);
    expect([d.punches.jab.total, d.guardDrops, d.flaws['jab:slowReturn']]).toEqual([4, 1, 3]);
  });
  it('an empty session gets an honest focus', () => {
    expect(nextFocus(emptyMetrics()).tone).toBe('data');
  });
  it('a whole one-minute round is not called too short', () => {
    expect(nextFocus({ ...emptyMetrics(), activeMs: 58_000 }).title).toBe('Throw a few more');
    expect(nextFocus({ ...emptyMetrics(), activeMs: 20_000 }).title).toBe('Give me a full round');
  });
  it('a southpaw is asked for every dodge, and everybody gets the same placement test', () => {
    for (const st of ['orthodox', 'southpaw'] as const) {
      const p = new ComboPicker(rng(4), st);
      expect(new Set(Array.from({ length: 40 }, () => callText(p.defense(), 'names', st))).size).toBe(4);
    }
    expect(placementCombo(5, 'southpaw')).toEqual(parseCombo('1-2-slipL-2'));
    expect(placementCombo(5, 'orthodox')).toEqual(parseCombo('1-2-slipR-2'));
  });
  it('placement without data does not pretend to know', () => {
    const p = scorePlacement({ punchClean: null, comboClean: null, headSuccess: null, guardReturnMs: null });
    expect(p.level).toBe(START_LEVEL);
  });
});

describe('a drill that is not working', () => {
  it('names the part that is missing, with the hand of this stance', () => {
    const c = comboFor('slipL-slipR-roll', 'orthodox');
    expect(missingPart(c, ['clean', 'clean', 'miss'], 'orthodox')).toMatchObject({ at: 2, name: 'roll' });
    expect(missingPart(c, ['clean'], 'orthodox')).toMatchObject({ at: 1, name: 'slip right' });
    expect(missingPart(comboFor('1-2-3', 'orthodox'), ['clean', 'clean', 'miss'], 'orthodox')!.name).toBe('left hook');
    expect(missingPart(comboFor('1-2-3', 'southpaw'), ['clean', 'clean', 'miss'], 'southpaw')!.name).toBe('right hook');
    expect(missingPart(comboFor('1b-2b', 'orthodox'), ['clean', 'miss'], 'orthodox')!.name).toBe('cross to the body');
    expect(missingPart(c, ['clean', 'clean', 'clean'], 'orthodox')).toBeNull();
  });
});

describe('punches are called by the hand you throw them with', () => {
  it('left and right follow the stance, in every place that calls them', () => {
    expect([sideName('leadHook', 'orthodox'), sideName('leadHook', 'southpaw'), sideName('rearUppercut', 'orthodox'), sideName('cross', 'southpaw')]).toEqual(['left hook', 'right hook', 'right uppercut', 'cross']);
    expect(sided('looked like a rear hook', 'southpaw')).toBe('looked like a left hook');
    for (const [stance, hook] of [['orthodox', 'Left hook'], ['southpaw', 'Right hook']] as const) {
      const steps = makeRound(0, () => 0.4, stance);
      expect(steps.some((s) => /lead|rear/i.test(s.say + s.show))).toBe(false);
      for (const s of steps) if (s.punches.length === 1 && s.punches[0] === 'leadHook') expect(s.say).toBe(hook);
    }
  });
});

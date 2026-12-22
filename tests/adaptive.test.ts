import { describe, expect, it } from 'vitest';
import { adaptLevel, blockMinutes, drillFor, generateWorkout, params } from '../src/engine/adaptive';
import { MetricsCollector, emptyMetrics } from '../src/engine/metrics';
import { emptySkillModel, findWeakPoints, updateSkills } from '../src/engine/skillModel';
import { scorePlacement } from '../src/engine/placement';
import type { PunchEvent } from '../src/engine/types';

function jab(status: 'clean' | 'flawed', code?: 'otherHandDropped'): PunchEvent {
  return { kind: 'punch', base: 'jab', target: 'head', hand: 'lead', confidence: 0.9, tStart: 0, tPeak: 1, tEnd: 2, guardReturnMs: 300, otherHandUp: status === 'clean',
    shoulderTurnDeg: 10, hipTurnDeg: 5, features: [], verdict: status === 'clean' ? { status } : { status, reason: 'right hand dropped', code } };
}

describe('adaptive coaching', () => {
  it('finds "other hand drops on the jab" as a weak point with its rate', () => {
    const mc = new MetricsCollector();
    for (let i = 0; i < 62; i++) mc.addPunch(jab('clean'));
    for (let i = 0; i < 38; i++) mc.addPunch(jab('flawed', 'otherHandDropped'));
    const wp = findWeakPoints([mc.m], emptySkillModel());
    expect(wp[0].id).toBe('jab:otherHandDropped');
    expect(wp[0].label).toContain('38%');
    const d = drillFor(wp[0], 5);
    expect(d.combo.length).toBe(1);
    expect(d.criteria).toMatch(/other hand glued to the chin/);
  });

  it('skill model moves toward observed performance', () => {
    const mc = new MetricsCollector();
    for (let i = 0; i < 30; i++) mc.addPunch(jab('clean'));
    const s = updateSkills(emptySkillModel(50), mc.m);
    expect(s.jab.rating).toBeGreaterThan(60);
    expect(s.jab.history.length).toBe(1);
    expect(s.cross.rating).toBe(50);
  });

  it('raises difficulty when clean, lowers when gassed or struggling', () => {
    const good = new MetricsCollector();
    for (let i = 0; i < 40; i++) good.addPunch(jab('clean'));
    for (let i = 0; i < 10; i++) good.addCombo(true);
    expect(adaptLevel({ level: 5 }, good.m).level).toBeGreaterThan(5);
    const gassed = new MetricsCollector();
    for (let i = 0; i < 40; i++) gassed.addPunch(jab('clean'));
    gassed.addGassed('pads', '6/10');
    expect(adaptLevel({ level: 5 }, gassed.m).level).toBeLessThan(5);
    const bad = new MetricsCollector();
    for (let i = 0; i < 40; i++) bad.addPunch(jab(i % 2 ? 'clean' : 'flawed', 'otherHandDropped'));
    expect(adaptLevel({ level: 5 }, bad.m).level).toBeLessThan(5);
    expect(adaptLevel({ level: 10 }, good.m).level).toBe(10);
  });

  it('shadowboxing alone never makes you advanced, and never costs a level when it is clean', () => {
    const m = new MetricsCollector();
    for (let i = 0; i < 60; i++) m.addPunch(jab('clean'));
    let d = { level: 3 };
    for (let i = 0; i < 60; i++) d = adaptLevel(d, m.m);
    expect(d.level).toBe(5);
    expect(adaptLevel({ level: 8 }, m.m).level).toBe(8);
  });

  it('a month of workouts is not the same workout thirty times', () => {
    const titles = new Set<string>(), stretches = new Set<string>();
    for (let d = 0; d < 30; d++) for (const b of generateWorkout({ minutes: 35, level: 5, skills: emptySkillModel(), weakPoints: [], seed: d * 977 }).blocks) {
      if (b.kind === 'drill') titles.add(b.title);
      if (b.kind === 'cooldown') { b.stretches.forEach((x) => stretches.add(x.name)); expect(b.stretches[b.stretches.length - 1].name).toBe('Box breathing'); }
    }
    expect(titles.size).toBeGreaterThanOrEqual(5);
    expect(stretches.size).toBe(7);
  });

  it('harder levels mean faster calls, tighter windows, shorter rest', () => {
    const a = params(2), b = params(8);
    expect(b.callIntervalMs).toBeLessThan(a.callIntervalMs);
    expect(b.guardReturnMs).toBeLessThan(a.guardReturnMs);
    expect(b.restSec).toBeLessThan(a.restSec);
    expect(params(8, 0.8).callIntervalMs).toBeGreaterThan(b.callIntervalMs); // eased after gassed
  });

  it('generates a workout of the requested length with all sections', () => {
    for (const minutes of [30, 35, 40, 45]) {
      const plan = generateWorkout({ minutes, level: 5, skills: emptySkillModel(), weakPoints: [], seed: 1 });
      expect(Math.abs(plan.estMinutes - minutes)).toBeLessThanOrEqual(4);
      expect(plan.blocks.map((b) => b.kind)).toEqual(expect.arrayContaining(['rope', 'drill', 'pads', 'shadow', 'conditioning', 'cooldown']));
      expect(plan.blocks[0].kind).toBe('rope');
      expect(plan.blocks[plan.blocks.length - 1].kind).toBe('cooldown');
    }
  });

  it('weights weak points in the plan', () => {
    const mc = new MetricsCollector();
    for (let i = 0; i < 20; i++) mc.addPunch({ ...jab('clean'), base: 'leadHook' });
    for (let i = 0; i < 20; i++) mc.addPunch({ ...jab('flawed', 'otherHandDropped'), base: 'leadHook' });
    const wp = findWeakPoints([mc.m], emptySkillModel());
    const plan = generateWorkout({ minutes: 30, level: 5, skills: emptySkillModel(), weakPoints: wp, seed: 2 });
    const drill = plan.blocks.find((b) => b.kind === 'drill');
    expect(drill && drill.kind === 'drill' && drill.drill.weakPointId).toBe('leadHook:otherHandDropped');
    const pads = plan.blocks.find((b) => b.kind === 'pads');
    expect(pads && pads.kind === 'pads' && (pads.weights.leadHook ?? 0)).toBeGreaterThan(pads && pads.kind === 'pads' ? pads.weights.jab ?? 0 : 0);
  });

  it('placement goes by the combos you got right, and skips fundamentals when sharp', () => {
    expect(scorePlacement({ punchClean: 0.1, comboClean: 0.1, headSuccess: 0.1, guardReturnMs: 900 }).level).toBe(2);
    // clean punches, but none of the combos: not an advanced boxer
    expect(scorePlacement({ punchClean: 1, comboClean: 0, headSuccess: null, guardReturnMs: 400, combos: 12 }).level).toBeLessThanOrEqual(3);
    expect(scorePlacement({ punchClean: 0.7, comboClean: 0.55, headSuccess: 0.6, guardReturnMs: 550, combos: 12 }).level).toBeGreaterThanOrEqual(5);
    const p = scorePlacement({ punchClean: 0.85, comboClean: 0.8, headSuccess: 0.7, guardReturnMs: 400 });
    expect(p.level).toBeGreaterThanOrEqual(7);
    expect(p.skipTracks).toContain('fundamentals');
  });

  it('takes as long as you asked for, at every level', () => {
    for (const minutes of [15, 30, 35, 40, 45] as const) for (const level of [1, 3, 5, 7, 8.5, 10]) for (let seed = 1; seed < 12; seed++) {
      const { blocks } = generateWorkout({ minutes, level, skills: emptySkillModel(), weakPoints: [], seed });
      const real = blocks.reduce((a, b) => a + blockMinutes(b), 0) + (blocks.length - 1) * 0.2;
      expect(Math.abs(real - minutes), `${minutes} min at level ${level}`).toBeLessThanOrEqual(3.1);
    }
  });

  it('empty metrics are safe', () => {
    expect(findWeakPoints([emptyMetrics()], emptySkillModel())).toEqual([]);
    expect(adaptLevel({ level: 4 }, emptyMetrics()).level).toBe(4);
  });
});

describe('adaptive guard rails', () => {
  it('does not change level on a tiny sample', () => {
    const mc = new MetricsCollector();
    for (let i = 0; i < 3; i++) mc.addPunch({ kind: 'punch', base: 'jab', target: 'head', hand: 'lead', confidence: 0.9, tStart: 0, tPeak: 1, tEnd: 2, guardReturnMs: 200, otherHandUp: true, shoulderTurnDeg: 10, hipTurnDeg: 5, features: [], verdict: { status: 'clean' } });
    expect(adaptLevel({ level: 5 }, mc.m).level).toBe(5);
  });
});

import { describe, expect, it } from 'vitest';
import { computeFeatures } from '../src/engine/features';
import { HeadMovementDetector } from '../src/engine/headMovement';
import { GestureTracker } from '../src/engine/gestures';
import { checkForm } from '../src/engine/formChecks';
import { assessFrame, handsAboveHead } from '../src/engine/frameQuality';
import { CalibrationSession } from '../src/engine/calibration';
import { Tracker } from '../src/engine/tracker';
import { ComboMatcher } from '../src/engine/padSession';
import { parseCombo, callText, comboLabels, displayToken, comboToString, pickCombo, rng } from '../src/engine/combos';
import { LM } from '../src/engine/landmarks';
import type { HeadMoveEvent, PunchEvent } from '../src/engine/types';
import { guardPose, headMoveSequence, holdSequence, punchSequence, toFrame } from '../src/engine/synthPose';

describe('head movement', () => {
  const run = (o: { x: number; y: number; z: number }) => {
    const d = new HeadMovementDetector();
    const out: HeadMoveEvent[] = [];
    for (const f of headMoveSequence(o)) { const ff = computeFeatures(f, 'orthodox')!; const e = d.update(f, ff.headHip.z); if (e) out.push(e); }
    return out;
  };
  // Knees bend: the whole body drops (head AND hips). The old hip-relative detector missed this.
  it('duck with the knees (whole body drops)', () => {
    const d = new HeadMovementDetector();
    const out: HeadMoveEvent[] = [];
    const g = guardPose();
    const frames: ReturnType<typeof toFrame>[] = [];
    let t = 0;
    const down = (k: number) => { const p: typeof g = {}; for (const i of Object.keys(g)) { const q = g[+i]; p[+i] = { x: q.x, y: q.y, z: q.z }; } const off = { x: 0, y: 0.2 * k, z: 0 }; return toFrame(p, t, undefined, 0, false).image.map((v) => ({ ...v, y: v.y + off.y * 0.45 })); };
    for (let i = 0; i < 30; i++, t += 33) frames.push({ t, world: toFrame(g, t).world, image: down(0), aspect: 0.75 });
    for (let i = 1; i <= 8; i++, t += 33) frames.push({ t, world: toFrame(g, t).world, image: down(i / 8), aspect: 0.75 });
    for (let i = 0; i < 6; i++, t += 33) frames.push({ t, world: toFrame(g, t).world, image: down(1), aspect: 0.75 });
    for (let i = 7; i >= 0; i--, t += 33) frames.push({ t, world: toFrame(g, t).world, image: down(i / 8), aspect: 0.75 });
    for (const f of frames) { const e = d.update(f, 0); if (e) out.push(e); }
    expect(out.map((e) => e.type)).toEqual(['duck']);
  });
  it('slow drift is not a head movement', () => {
    const d = new HeadMovementDetector();
    const out: HeadMoveEvent[] = [];
    const g = guardPose();
    for (let t = 0; t < 6000; t += 33) {
      const f = toFrame(g, t);
      const shift = (t / 6000) * 0.15; // drifts 15 % of the frame over 6 s
      const e = d.update({ ...f, image: f.image.map((v) => ({ ...v, x: v.x + shift })) }, 0);
      if (e) out.push(e);
    }
    expect(out).toEqual([]);
  });
  it('slip to the left (person’s left = +x)', () => expect(run({ x: 0.16, y: 0.03, z: 0 }).map((e) => e.type)).toEqual(['slipLeft']));
  it('slip to the right', () => expect(run({ x: -0.16, y: 0.03, z: 0 }).map((e) => e.type)).toEqual(['slipRight']));
  it('duck', () => expect(run({ x: 0, y: 0.18, z: 0 }).map((e) => e.type)).toEqual(['duck']));
  it('small sway is not a slip', () => expect(run({ x: 0.04, y: 0, z: 0 })).toEqual([]));
});

describe('gestures', () => {
  it('fires gassed after ~2 s of hands above head and shows progress', () => {
    const g = new GestureTracker();
    let fired = -1, mid = 0;
    for (let t = 0; t <= 2500; t += 33) {
      const r = g.update({ t, present: true, handsUp: true, guardUp: false });
      if (t > 900 && t < 1100) mid = r.state.gassedProgress;
      if (r.events.includes('gassed') && fired < 0) fired = t;
    }
    expect(fired).toBeGreaterThanOrEqual(1950);
    expect(fired).toBeLessThan(2100);
    expect(mid).toBeGreaterThan(0.4);
  });
  it('pauses after 3 s away and resumes after 2 s of guard', () => {
    const g = new GestureTracker();
    const ev: string[] = [];
    let t = 0;
    for (; t < 3500; t += 33) ev.push(...g.update({ t, present: false, handsUp: false, guardUp: false }).events);
    expect(ev).toEqual(['pause']);
    for (; t < 4500; t += 33) ev.push(...g.update({ t, present: true, handsUp: false, guardUp: false }).events);
    expect(g.paused).toBe(true);
    for (; t < 7000; t += 33) ev.push(...g.update({ t, present: true, handsUp: false, guardUp: true }).events);
    expect(ev).toEqual(['pause', 'resume']);
  });
  it('detects both hands above head from image landmarks', () => {
    const p = guardPose();
    p[LM.leftWrist] = { x: 0.15, y: -0.95, z: 0 }; p[LM.rightWrist] = { x: -0.15, y: -0.95, z: 0 };
    p[LM.leftElbow] = { x: 0.25, y: -0.7, z: 0 }; p[LM.rightElbow] = { x: -0.25, y: -0.7, z: 0 };
    expect(handsAboveHead(toFrame(p, 0).image)).toBe(true);
    expect(handsAboveHead(toFrame(guardPose(), 0).image)).toBe(false);
  });
});

describe('form checks + framing', () => {
  it('guard up in the neutral pose', () => {
    const ff = computeFeatures(toFrame(guardPose(), 0), 'orthodox')!;
    const f = checkForm(ff, null);
    expect(f.guardUp).toBe(true);
    expect(f.stanceWidth).toBe('ok');
    expect(f.leadFootForward).toBe(true);
  });
  it('flags a dropped rear hand', () => {
    const p = guardPose();
    p[LM.rightWrist] = { x: -0.15, y: -0.15, z: -0.1 };
    const f = checkForm(computeFeatures(toFrame(p, 0), 'orthodox')!, null);
    expect(f.rearUp).toBe(false);
    expect(f.cue).toBe('Rear hand up');
    expect(f.bad).toContain('rearArm');
  });
  it('flags a narrow stance', () => {
    const p = guardPose();
    p[LM.leftAnkle] = { x: 0.03, y: 0.85, z: -0.1 }; p[LM.rightAnkle] = { x: -0.03, y: 0.85, z: 0.1 };
    expect(checkForm(computeFeatures(toFrame(p, 0), 'orthodox')!, null).stanceWidth).toBe('narrow');
  });
  it('southpaw: lead foot is the right foot', () => {
    const ff = computeFeatures(toFrame(guardPose(), 0, undefined, 0, true), 'southpaw')!;
    expect(checkForm(ff, null).leadFootForward).toBe(true);
  });
  it('framing messages', () => {
    expect(assessFrame(null, true).issue).toBe('noPerson');
    expect(assessFrame(toFrame(guardPose(), 0).image, true).issue).toBe('ok');
    const lowVis = toFrame(guardPose(), 0, undefined, 0, false, 0.3).image;
    expect(assessFrame(lowVis, false).issue).toBe('lowLight');
    expect(assessFrame(toFrame(guardPose(), 0).image, false, 20).issue).toBe('lowLight');
    const cut = toFrame(guardPose(), 0).image.map((l, i) => (i === LM.leftAnkle || i === LM.rightAnkle ? { ...l, y: 1.1 } : l));
    expect(assessFrame(cut, true).issue).toBe('moveBack');
    expect(assessFrame(cut, false).issue).toBe('ok');
  });
});

describe('calibration', () => {
  it('records guard and punch samples into a profile', () => {
    const cal = new CalibrationSession('orthodox');
    const tr = new Tracker({ stance: 'orthodox', calib: null, needFullBody: true });
    let t = 0;
    const feed = (frames: ReturnType<typeof holdSequence>) => {
      for (const f of frames) {
        const fr = { ...f, t };
        const out = tr.process(fr, t);
        cal.update(t, fr, out.ff, out.quality);
        for (const p of out.punches) cal.addPunch(p);
        t += 33;
      }
    };
    feed(holdSequence(guardPose(), 5500));
    expect(cal.step).toBe('punches');
    const prof = cal.result()!;
    expect(prof.shoulderWidth).toBeGreaterThan(0.3);
    expect(prof.armLength).toBeGreaterThan(0.45);
    tr.setCalibration(prof);
    for (let i = 0; i < 5; i++) feed(punchSequence('jab', { seed: i + 1 }));
    expect(cal.samples.jab?.length).toBe(5);
    feed(punchSequence('leadHook', { seed: 9 }));
    expect(cal.samples.leadHook).toBeUndefined();
    const r = cal.update(t, null, null, assessFrame(null, true));
    expect(r.punch).toBe('cross');
  });
});

describe('combos + pad matcher', () => {
  it('parses, prints and speaks combos', () => {
    const c = parseCombo('1-2-3b-slipL');
    expect(comboToString(c)).toBe('1-2-3b-slipL');
    expect(callText(c, 'numbers')).toBe('one, two, three body, slip left!');
    expect(callText(parseCombo('1-2-3'), 'names')).toBe('jab, right hand, hook!');
    expect(callText(parseCombo('2'), 'names', 'southpaw')).toBe('left hand!');
    // 1 jab, 2 cross, 3 hook, 4 uppercut; the hand is only named when the combo doesn't give it away
    expect(callText(parseCombo('1-2-5-2'), 'numbers')).toBe('one, two, four, two!');
    expect(callText(parseCombo('1-6-3'), 'numbers')).toBe('one, four, three!');
    expect(callText(parseCombo('5-6-3'), 'numbers')).toBe('left uppercut, right uppercut, three!');
    expect(callText(parseCombo('1-2-3-4'), 'numbers')).toBe('one, two, three, right hook!');
    expect(callText(parseCombo('3b-3-2'), 'numbers')).toBe('left hook body, left hook, two!');
    expect(callText(parseCombo('1-2-slipL-3'), 'numbers', 'southpaw')).toBe('one, two, slip left, right hook!');
    expect(parseCombo('1-6-3b').map(displayToken)).toEqual(['1', '4', '3B']);
    expect(comboLabels(parseCombo('3-2-3-4'), 'orthodox')).toEqual(['L3', '2', '3', 'R3']);
    expect(comboLabels(parseCombo('3-2'), 'southpaw')).toEqual(['R3', '2']);
  });
  it('picks harder combos at higher levels', () => {
    const r = rng(42);
    const avg = (lvl: number) => { let n = 0; for (let i = 0; i < 50; i++) n += pickCombo(lvl, r).length; return n / 50; };
    expect(avg(9)).toBeGreaterThan(avg(2) + 1.5);
  });
  const punch = (base: PunchEvent['base'], t: number, status: 'clean' | 'flawed' = 'clean', target: 'head' | 'body' = 'head'): PunchEvent => ({
    kind: 'punch', base, target, hand: base === 'cross' ? 'rear' : 'lead', confidence: 0.9, tStart: t - 100, tPeak: t, tEnd: t + 150, guardReturnMs: 200,
    otherHandUp: true, shoulderTurnDeg: 20, hipTurnDeg: 10, features: [], verdict: status === 'clean' ? { status } : { status, reason: 'right hand dropped', code: 'otherHandDropped' },
  });
  const opts = { startWindowMs: 1500, gapMs: 800 };
  it('clean when punches match in order and on time', () => {
    const m = new ComboMatcher(parseCombo('1-2-slipL'), 0, opts);
    m.feed(punch('jab', 400)); m.feed(punch('cross', 700));
    m.feed({ kind: 'head', type: 'slipLeft', t: 1100, magnitude: 0.4 });
    expect(m.done).toBe(true);
    expect(m.result!.verdict.status).toBe('clean');
    expect(m.result!.reactionMs).toBe(400);
  });
  it('flawed on wrong punch, flawed form, or timeout', () => {
    const a = new ComboMatcher(parseCombo('1-2'), 0, opts);
    a.feed(punch('jab', 300)); a.feed(punch('leadHook', 600));
    expect(a.result!.verdict.status).toBe('flawed');
    const b = new ComboMatcher(parseCombo('1-2'), 0, opts);
    b.feed(punch('jab', 300, 'flawed')); b.feed(punch('cross', 600));
    expect(b.result!.verdict.reason).toBe('right hand dropped');
    const c = new ComboMatcher(parseCombo('1-2'), 0, opts);
    c.feed(punch('jab', 300)); c.tick(3000);
    expect(c.result!.hits).toEqual(['clean', 'miss']);
    const d = new ComboMatcher(parseCombo('2b'), 0, opts);
    d.feed(punch('cross', 300, 'clean', 'head'));
    expect(d.result!.verdict.status).toBe('flawed');
  });
});

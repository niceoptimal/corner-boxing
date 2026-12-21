import { describe, expect, it } from 'vitest';
import { computeFeatures } from '../src/engine/features';
import { PunchDetector } from '../src/engine/punchDetector';
import type { PunchEvent, Stance } from '../src/engine/types';
import { blend, guardPose, holdSequence, punchSequence, punchTarget, toFrame, type PunchKind } from '../src/engine/synthPose';
import { Tracker } from '../src/engine/tracker';

function run(kind: PunchKind, opts: Parameters<typeof punchSequence>[1] = {}, stance: Stance = 'orthodox') {
  const det = new PunchDetector(null, undefined, stance);
  const out: PunchEvent[] = [];
  for (const f of punchSequence(kind, { ...opts, southpaw: stance === 'southpaw' })) {
    const ff = computeFeatures(f, stance, null);
    if (ff) out.push(...det.update(ff));
  }
  return out;
}

const KINDS: PunchKind[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
const HAND: Record<PunchKind, 'lead' | 'rear'> = { jab: 'lead', cross: 'rear', leadHook: 'lead', rearHook: 'rear', leadUppercut: 'lead', rearUppercut: 'rear' };

describe('punch detection + classification', () => {
  for (const stance of ['orthodox', 'southpaw'] as Stance[]) {
    for (const k of KINDS) {
      it(`${stance}: detects a ${k}`, () => {
        const ev = run(k, {}, stance);
        expect(ev.length).toBe(1);
        expect(ev[0].hand).toBe(HAND[k]);
        expect(ev[0].base).toBe(k);
        expect(ev[0].confidence).toBeGreaterThan(0.55);
      });
    }
  }

  it('is robust to sensor noise across seeds', () => {
    let correct = 0, total = 0;
    for (const k of KINDS) for (let seed = 1; seed <= 5; seed++) {
      const ev = run(k, { seed, noise: 0.012 });
      total++;
      if (ev.length === 1 && ev[0].base === k) correct++;
    }
    expect(correct / total).toBeGreaterThanOrEqual(0.85);
  });

  it('tags body shots by wrist height at extension', () => {
    expect(run('jab', { body: true })[0].target).toBe('body');
    expect(run('jab')[0].target).toBe('head');
  });

  it('measures guard return and passes a clean jab', () => {
    const [ev] = run('jab', { backMs: 200 });
    expect(ev.guardReturnMs).not.toBeNull();
    expect(ev.guardReturnMs!).toBeLessThan(400);
    expect(ev.verdict.status).toBe('clean');
  });

  it('flags the other hand dropping', () => {
    const [ev] = run('jab', { dropOtherHand: true });
    expect(ev.verdict.status).toBe('flawed');
    expect(ev.verdict.code).toBe('otherHandDropped');
    expect(ev.verdict.reason).toContain('right hand');
  });

  it('a hand that drops and comes back up is not an extra uppercut', () => {
    const out: string[] = [];
    for (const kind of ['cross', 'leadHook', 'rearHook', 'rearUppercut'] as const) for (const backMs of [150, 200, 300]) for (let seed = 1; seed <= 4; seed++) {
      const got = run(kind, { dropOtherHand: true, backMs, seed }).map((e) => e.base).join(' ');
      if (got !== kind) out.push(`${kind} ${backMs} ms: ${got}`);
    }
    expect(out).toEqual([]);
  });

  it('flags a slow return', () => {
    const [ev] = run('jab', { backMs: 1500 });
    expect(ev.verdict.status).toBe('flawed');
    expect(ev.verdict.code).toBe('slowReturn');
  });

  it('flags a hand that never comes back', () => {
    const ev = run('cross', { noReturn: true });
    expect(ev.length).toBe(1);
    expect(ev[0].verdict.code).toBe('noReturn');
  });

  it('ignores a guard hold (no false punches)', () => {
    const det = new PunchDetector(null);
    let n = 0;
    for (const f of punchSequence('jab').slice(0, 15)) { const ff = computeFeatures(f, 'orthodox'); if (ff) n += det.update(ff).length; }
    expect(n).toBe(0);
  });

  it('detects a 1-2 combo in order', () => {
    const a = punchSequence('jab', { t0: 0 });
    const b = punchSequence('cross', { t0: a[a.length - 1].t + 33 });
    const det = new PunchDetector(null);
    const out: PunchEvent[] = [];
    for (const f of [...a, ...b]) { const ff = computeFeatures(f, 'orthodox'); if (ff) out.push(...det.update(ff)); }
    expect(out.map((e) => e.base)).toEqual(['jab', 'cross']);
  });
});

describe('no false punches', () => {
  const runTracker = (frames: ReturnType<typeof holdSequence>) => {
    const tr = new Tracker({ stance: 'orthodox', calib: null });
    const out: PunchEvent[] = [];
    for (const f of frames) out.push(...tr.process(f, f.t).punches);
    return out;
  };
  const noisyHold = (p: ReturnType<typeof guardPose>, ms: number, noise: number, seed = 9) => {
    let s = seed;
    const rand = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
    const out = [];
    for (let t = 0; t < ms; t += 33) out.push(toFrame(p, t, rand, noise));
    return out;
  };
  it('arm held out in the jab position with tracking jitter is not a punch', () => {
    expect(runTracker(noisyHold(punchTarget('jab'), 4000, 0.015))).toEqual([]);
  });
  it('arm already up in the uppercut position is not an uppercut', () => {
    expect(runTracker(noisyHold(punchTarget('leadUppercut'), 4000, 0.015))).toEqual([]);
  });
  it('slowly raising the arm is not a punch', () => {
    const g = guardPose(), up = punchTarget('leadUppercut');
    const frames = [];
    for (let t = 0; t < 1500; t += 33) frames.push(toFrame(blend(g, up, t / 1500), t));
    expect(runTracker(frames)).toEqual([]);
  });
  it('still detects real punches through the smoother', () => {
    const ev = runTracker(punchSequence('leadUppercut', { seed: 2, noise: 0.006 }));
    expect(ev.map((e) => e.base)).toEqual(['leadUppercut']);
  });
  it('emits a provisional impact before the final event, with the same id', () => {
    const tr = new Tracker({ stance: 'orthodox', calib: null });
    let impactT = -1, finalT = -1, impactId = -1, finalId = -2;
    for (const f of punchSequence('jab', { seed: 1 })) {
      const o = tr.process(f, f.t);
      if (o.impacts.length && impactT < 0) { impactT = f.t; impactId = o.impacts[0].id!; }
      if (o.punches.length && finalT < 0) { finalT = f.t; finalId = o.punches[0].id!; }
    }
    expect(impactT).toBeGreaterThan(0);
    expect(impactT).toBeLessThan(finalT);
    expect(impactId).toBe(finalId);
  });
});

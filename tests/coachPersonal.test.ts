// The self-learning model during a session: told the right things, kept by one owner, always saved.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportAll, parseBackup, resetAll, restoreBackup } from '../src/data/backup';
import { db, getKV } from '../src/data/db';
import { parseCombo, rng } from '../src/engine/combos';
import { BotCombo, botConfig } from '../src/engine/padBot';
import { PersonalModel } from '../src/engine/personalModel';
import { guardPose, holdSequence, punchSequence } from '../src/engine/synthPose';
import { Tracker } from '../src/engine/tracker';
import type { PoseFrame, PunchBase } from '../src/engine/types';
import { fixFor, otherPunches } from '../src/session/review/wrongCall';
import { makeMoment } from './reviewHelpers';

const doc = Object.assign(new EventTarget(), { hidden: false });
vi.stubGlobal('document', doc);
vi.stubGlobal('addEventListener', () => {});
const P = await import('../src/session/personal');

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const saved = () => getKV<import('../src/session/personal').PersonalRecord | null>('personal:orthodox', null);
beforeEach(async () => { await db.kv.clear(); });

/** Combos on the mitts, thrown as called, through the real tracker. Returns every cue that was used. */
function pads(pm: PersonalModel, combos: string[], t0 = 10_000) {
  const tr = new Tracker({ stance: 'orthodox', calib: null });
  tr.setPersonal(pm);
  const cfg = botConfig(3, 1, 'orthodox'), said = vi.spyOn(pm, 'called'), due: [PunchBase, number][] = [], moved: number[] = [];
  let t = t0;
  const feed = (f: PoseFrame, b?: BotCombo) => {
    t += 1000 / 30;
    const out = tr.process({ ...f, t }, t, 120);
    for (const e of out.impacts) b?.onImpact(e);
    for (const e of out.punches) b?.onFinal(e);
    if (out.head) b?.onHead(out.head);
    b?.tick(t, tr.head.offset());
  };
  for (const f of holdSequence(guardPose(), 1500)) feed(f);
  combos.forEach((c, n) => {
    const b = new BotCombo(parseCombo(c), t, cfg, rng(n + 1), { firstAtMs: 900 });
    const before = b.cues[0].at;
    b.delay(120); // the call took longer to say
    moved.push(b.cues[0].at - before);
    let i = 0;
    const started = new Set<unknown>();
    for (let guard = 0; !b.done && guard < 400; guard++) {
      const cue = b.current();
      if (cue?.kind === 'mitt' && !started.has(cue) && t >= cue.at - 200) {
        started.add(cue);
        for (const f of punchSequence(cue.token.base, { pre: 0, post: 1, outMs: 165, backMs: 190, seed: n * 10 + i++ })) feed(f, b);
      } else feed(holdSequence(guardPose(), 40)[0], b);
    }
    expect(b.done).toBe(true);
    for (const x of b.cues) if (x.kind === 'mitt') due.push([x.token.base, x.at]);
    P.teachCombo(pm, b);
    for (const f of holdSequence(guardPose(), 900)) feed(f);
  });
  for (const f of holdSequence(guardPose(), 2200)) feed(f);
  return { said: said.mock.calls.map((c) => [...c]), due, moved };
}

describe('a session on the pads', () => {
  it('tells it every mitt with its final time, no dodges, and saves at the end', async () => {
    const h = P.holdPersonal('orthodox', true), pm = (await h.ready)!;
    const r = pads(pm, ['1-2', '1-1-2', '1-2-3', '1-slipL-2', '1-2', '1-1-2']);
    expect(r.moved.every((d) => Math.abs(d - 120) < 1)).toBe(true);
    expect(r.said).toEqual(r.due);
    expect(r.due).toHaveLength(2 + 3 + 3 + 2 + 2 + 3);
    expect(pm.status.examples).toBeGreaterThan(5);
    pm.endRound(); // the break
    h.release();
    await wait(1400);
    const s = (await saved())!;
    expect(s.state!.sessions).toBe(1);
    expect(s.state!.ex.length).toBeGreaterThan(5);
    expect(JSON.stringify(s).length).toBeLessThan(40_000);
    const next = P.holdPersonal('orthodox', true);
    expect((await next.ready)!.status).toMatchObject({ sessions: 1, active: true });
    next.release(); await wait(1400);
  });

  it('quitting in the middle of a round still saves, and so does the app going away', async () => {
    const h = P.holdPersonal('orthodox', true);
    pads((await h.ready)!, ['1-2', '1-1-2', '1-2', '1-2']);
    h.release(); // the camera screen is gone, nobody called endRound
    await vi.waitFor(async () => expect((await saved())?.state?.sessions).toBe(1), { timeout: 4000, interval: 50 });

    const g = P.holdPersonal('orthodox', true);
    pads((await g.ready)!, ['1-2', '1-1-2', '1-2', '1-2'], 90_000);
    doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); doc.hidden = false;
    await wait(150);
    expect((await saved())!.state!.sessions).toBe(2); // without release()
    g.release(); await wait(1400);
    expect((await saved())!.state!.sessions).toBe(2); // and not counted twice
  });

  it('is one session for all parts of a workout', async () => {
    const workout = P.holdPersonal('orthodox', true), a = P.holdPersonal('orthodox', true), pm = await a.ready;
    pads(pm!, ['1-2', '1-2', '1-2']);
    a.release();
    await wait(1400);
    expect(await saved()).toBeNull();
    const b = P.holdPersonal('orthodox', true);
    expect(await b.ready).toBe(pm);
    b.release(); workout.release(); workout.release();
    await wait(1400);
    expect((await saved())!.state!.sessions).toBe(1);
  });

  it('switched off: nothing is read, learned or saved', async () => {
    const h = P.holdPersonal('orthodox', false);
    expect(await h.ready).toBeNull();
    h.release(); await wait(600);
    expect(await saved()).toBeNull();
  });

  it('each stance has its own', async () => {
    const h = P.holdPersonal('southpaw', true);
    expect((await h.ready)!.stance).toBe('southpaw');
    h.release();
    await vi.waitFor(async () => expect(await getKV('personal:southpaw', null)).not.toBeNull(), { timeout: 4000, interval: 50 });
    expect(await saved()).toBeNull();
  });
});

describe('"This wasn’t a mistake"', () => {
  const m = (o: object) => makeMoment('wrongPunch', { base: 'jab', hand: 'lead', dismissed: 1, features: Array(11).fill(0.5), model: [0.1, 0.6, 0.2, 0.1], ...o });
  it('only a complaint about which punch it was becomes a label', () => {
    expect(fixFor(m({ why: 'otherPunch', really: 'leadHook' }))).toMatchObject({ hand: 'lead', base: 'leadHook' });
    expect(fixFor(m({ why: 'fine' }))).toBeNull();
    expect(fixFor(m({ why: 'noPunch' }))).toBeNull();
    expect(fixFor(m({ why: 'otherPunch', really: 'cross' }))).toBeNull(); // the hand is never in doubt
    expect(fixFor(m({ why: 'otherPunch', really: 'leadHook', model: undefined }))).toBeNull(); // older moments
    expect(fixFor(m({ why: 'otherPunch', really: 'leadHook', dismissed: undefined }))).toBeNull();
    expect(otherPunches({ base: 'cross' })).toEqual(['rearHook', 'rearUppercut']);
  });

  it('waits until a session really takes it in, and can be taken back before that', async () => {
    const fix = (at: number) => fixFor(m({ at, why: 'otherPunch', really: 'leadHook' }))!;
    await P.addFix('orthodox', fix(1)); await P.addFix('orthodox', fix(2)); await P.addFix('orthodox', fix(2)); await P.dropFix('orthodox', 1);
    expect((await P.loadPersonal('orthodox')).waiting).toBe(1);
    const h = P.holdPersonal('orthodox', true), pm = (await h.ready)!, label = vi.spyOn(pm, 'label');
    h.release(); await wait(1400);
    expect(label).toHaveBeenCalledTimes(1);
    expect(label.mock.calls[0].slice(1)).toEqual(['leadHook', 'correction']);
    expect((await saved())!.fixes).toHaveLength(0);
    expect((await saved())!.state!.ex).toHaveLength(1);
    // Now it isn't the first session, and one label alone isn't taken in: it has to keep waiting.
    await P.addFix('orthodox', fix(3));
    const g = P.holdPersonal('orthodox', true); await g.ready; g.release(); await wait(1400);
    expect((await saved())!.fixes).toHaveLength(1);
  });
});

describe('what is stored', () => {
  it('is in the backup, and goes with "Forget my style" and "Delete everything"', async () => {
    const h = P.holdPersonal('orthodox', true);
    pads((await h.ready)!, ['1-2', '1-1-2', '1-2']);
    h.release(); await wait(1400);
    const b = parseBackup(await (await exportAll(false)).text());
    await resetAll();
    expect((await P.loadPersonal('orthodox')).status.examples).toBe(0);
    await restoreBackup(b, 'replace');
    expect((await P.loadPersonal('orthodox')).status.examples).toBeGreaterThan(4);
    await P.resetPersonal();
    expect((await P.loadPersonal('orthodox')).status).toMatchObject({ examples: 0, sessions: 0 });
  });
  it('a damaged record starts empty', async () => {
    await db.kv.put({ key: 'personal:orthodox', value: { state: { v: 1, ex: 'x' }, fixes: [{}, null, 3] } });
    expect(await P.loadPersonal('orthodox')).toMatchObject({ status: { examples: 0 }, waiting: 0 });
  });
  it('says plainly where it stands', () => {
    const s = (o: object, off: 'body' | null = null) => P.styleLine(true, 'orthodox', { status: { active: true, reason: 'ok', examples: 0, sessions: 0, learned: [], ...o }, off, waiting: 0 });
    expect(P.styleLine(false, 'orthodox', null)).toMatch(/^Off/);
    expect(s({})).toMatch(/Nothing learned yet/);
    expect(s({ examples: 30, sessions: 1 })).toMatch(/30 known punches from 1 session\. No change so far/);
    expect(s({ examples: 30, sessions: 2, learned: ['rear'] })).toMatch(/your right hand/);
    expect(s({ examples: 30, sessions: 2 }, 'body')).toMatch(/general recognition was used/);
  });
});

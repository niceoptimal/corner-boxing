// Replays real landmark recordings from the phone. Two kinds:
//  - Tracking check exports (Settings → Tracking check → Send recording): the called punches
//    are the ground truth, so the replay prints a score and fails if detection regresses
//    below the score stored in "minScore" (add that field once you've reviewed a file).
//  - Test round exports (Settings → Test round → Send the file): same idea, with combinations,
//    bouncing and rolling. "minFound"/"minNamed" (0..1) and "maxFalse" (per minute) are the bars.
//  - Debug "Save 10 s fixture" files, optionally with "expect": { "punches": [...] }.
// Drop the JSON files into tests/fixtures/.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { unpackPoses, type PackedPoses } from '../src/engine/poseFile';
import { scoreRound, type Step } from '../src/engine/testRound';
import { Tracker } from '../src/engine/tracker';
import { scoreCheck, type Call } from '../src/engine/trackCheck';
import type { CalibrationProfile, PoseFrame, PunchEvent, Stance } from '../src/engine/types';

const dir = join(__dirname, 'fixtures');
const files = (() => { try { return readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; } })();

interface Fixture { steps?: Step[]; poses?: PackedPoses; minFound?: number; minNamed?: number; maxFalse?: number; stance: Stance; calib: CalibrationProfile | null; frames: PoseFrame[]; calls?: Call[]; minScore?: number; meta?: { score?: number; fps?: number }; expect?: { punches?: string[] } }

describe('recorded fixtures', () => {
  it.skipIf(files.length > 0)('no recorded fixtures yet (add JSON files to tests/fixtures)', () => {});
  for (const f of files) {
    it(`replays ${f}`, () => {
      const data = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture;
      const tr = new Tracker({ stance: data.stance ?? 'orthodox', calib: data.calib ?? null });
      const ev: PunchEvent[] = [];
      for (const fr of data.poses ? unpackPoses(data.poses) : data.frames) ev.push(...tr.process(fr, fr.t).punches);
      if (data.steps?.length) {
        const s = scoreRound(data.steps, ev), line = (n: string, t: typeof s.total) => `  ${n.padEnd(14)} seen ${t.found}/${t.called}  named ${t.named}  extra ${t.extra}`;
        console.info([`${f} (${data.meta?.fps ?? '?'} fps), false per minute ${s.falsePerMin.toFixed(1)}`, line('all', s.total), ...Object.entries({ ...s.bySection, ...s.byPunch }).map(([k, t]) => line(k, t)), `  mixed up ${JSON.stringify(s.mixups)}`].join('\n'));
        if (data.minFound !== undefined) expect(s.total.found / s.total.called).toBeGreaterThanOrEqual(data.minFound);
        if (data.minNamed !== undefined) expect(s.total.named / s.total.called).toBeGreaterThanOrEqual(data.minNamed);
        if (data.maxFalse !== undefined) expect(s.falsePerMin).toBeLessThanOrEqual(data.maxFalse);
      }
      if (data.calls?.length) {
        const s = scoreCheck(data.calls, ev);
        const miss = s.calls.filter((c) => c.result !== 'hit').map((c) => `${c.call.base}→${c.result}${c.got ? `(${c.got})` : ''}`);
        console.info(`${f}: score ${s.score} (on phone ${data.meta?.score ?? '?'}, ${data.meta?.fps ?? '?'} fps)  counted ${s.counted}/${s.calls.length}  right type ${s.hits}  false ${s.falsePunches}${miss.length ? `\n  ${miss.join('  ')}` : ''}`);
        if (data.minScore !== undefined) expect(s.score).toBeGreaterThanOrEqual(data.minScore);
      }
      if (data.expect?.punches) expect(ev.map((p) => p.base)).toEqual(data.expect.punches);
    });
  }
});

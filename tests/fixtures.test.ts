// Replays real landmark recordings saved from the phone (debug mode → "Save 10 s fixture").
// Drop the downloaded JSON into tests/fixtures/. Optionally add an "expect" field, e.g.
//   "expect": { "punches": ["jab", "jab", "cross"] }
// to assert the classifier output (in order) once thresholds are tuned.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Tracker } from '../src/engine/tracker';
import type { CalibrationProfile, PoseFrame, Stance } from '../src/engine/types';

const dir = join(__dirname, 'fixtures');
const files = (() => { try { return readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; } })();

describe('recorded fixtures', () => {
  it.skipIf(files.length > 0)('no recorded fixtures yet (add JSON files to tests/fixtures)', () => {});
  for (const f of files) {
    it(`replays ${f} without errors`, () => {
      const data = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { stance: Stance; calib: CalibrationProfile | null; frames: PoseFrame[]; expect?: { punches?: string[] } };
      const tr = new Tracker({ stance: data.stance ?? 'orthodox', calib: data.calib ?? null });
      const punches: string[] = [];
      for (const fr of data.frames) for (const p of tr.process(fr, fr.t).punches) punches.push(p.base);
      if (data.expect?.punches) expect(punches).toEqual(data.expect.punches);
    });
  }
});

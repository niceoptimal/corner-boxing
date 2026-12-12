// Replays real landmark recordings from the phone. Two kinds:
//  - Tracking check exports (Settings → Tracking check → Send recording): the called punches
//    are the ground truth, so the replay prints a score and fails if detection regresses
//    below the score stored in "minScore" (add that field once you've reviewed a file).
//  - Debug "Save 10 s fixture" files, optionally with "expect": { "punches": [...] }.
// Drop the JSON files into tests/fixtures/.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Tracker } from '../src/engine/tracker';
import { scoreCheck, type Call } from '../src/engine/trackCheck';
import type { CalibrationProfile, PoseFrame, PunchEvent, Stance } from '../src/engine/types';

const dir = join(__dirname, 'fixtures');
const files = (() => { try { return readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; } })();

interface Fixture { stance: Stance; calib: CalibrationProfile | null; frames: PoseFrame[]; calls?: Call[]; minScore?: number; meta?: { score?: number; fps?: number }; expect?: { punches?: string[] } }

describe('recorded fixtures', () => {
  it.skipIf(files.length > 0)('no recorded fixtures yet (add JSON files to tests/fixtures)', () => {});
  for (const f of files) {
    it(`replays ${f}`, () => {
      const data = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture;
      const tr = new Tracker({ stance: data.stance ?? 'orthodox', calib: data.calib ?? null });
      const ev: PunchEvent[] = [];
      for (const fr of data.frames) ev.push(...tr.process(fr, fr.t).punches);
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

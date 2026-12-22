// What the tracking gets right and wrong, person by person. Not a test:
//   npx rolldown tests/tools/report.ts --file <tmp>/report.mjs --platform node && node <tmp>/report.mjs [folder]
// Reads every test round in tests/fixtures (or the folder named), changes nothing.
import { readdirSync, readFileSync } from 'node:fs';
import { unpackPoses } from '../../src/engine/poseFile';
import { PUNCH_LABELS } from '../../src/engine/punchDetector';
import type { Tally } from '../../src/engine/testRound';
import { label, play, type Round } from './teachLib';

const dir = process.argv[2] ?? 'tests/fixtures';
const people = readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  if (!d.steps?.length || !d.poses) return [];
  const frames = unpackPoses(d.poses), secs = (frames.at(-1)!.t - frames[0].t) / 1000;
  const r: Round = { name: f.replace('.json', ''), stance: d.stance ?? 'orthodox', calib: d.calib ?? null, steps: d.steps, frames: frames.map((frame) => ({ t: frame.t, frame })) };
  const seen = play(r, null), l = label(r), plain = r.calib ? play({ ...r, calib: null }, null) : null;
  return [{ r, seen, l, plain, fps: frames.length / secs }];
});
if (!people.length) { console.log(`No test rounds in ${dir}`); process.exit(0); }

const pc = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '-');
const rows: string[][] = [['', ...people.map((p) => p.r.name)]];
const row = (n: string, f: (p: (typeof people)[number]) => string) => rows.push([n, ...people.map(f)]);
const part = (t: Tally) => `${t.found}/${t.called} (${pc(t.named, t.found)})`;
row('stance', (p) => p.r.stance);
row('calibrated', (p) => (p.r.calib ? 'yes' : 'NO'));
row('pictures per second', (p) => p.fps.toFixed(0));
row('FOUND', (p) => `${p.seen.total.found}/${p.seen.total.called} = ${pc(p.seen.total.found, p.seen.total.called)}`);
row('right name, of those', (p) => pc(p.seen.total.named, p.seen.total.found));
row('counted too many', (p) => String(p.seen.total.extra));
row('  while not punching, per min', (p) => p.seen.falsePerMin.toFixed(1));
row('missed: seen, but not believed', (p) => String(Math.max(0, p.l.located - p.seen.total.found)));
row('missed: no movement seen', (p) => String(Math.min(p.l.notMoved, p.seen.total.called - p.seen.total.found)));
row('found without calibration', (p) => (p.plain ? `${p.plain.total.found} (${pc(p.plain.total.named, p.plain.total.found)})` : '-'));
rows.push(['found (right name):', ...people.map(() => '')]);
for (const b of PUNCH_LABELS) row(`  ${b}`, (p) => part(p.seen.byPunch[b]));
for (const s of ['singles', 'combos', 'side'] as const) row(`  in ${s}`, (p) => part(p.seen.bySection[s]));
row('most mixed up', (p) => Object.entries(p.seen.mixups).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => `${k} ${n}x`).join(', ') || '-');
const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
for (const r of rows) console.log(r.map((c, i) => c.padEnd(w[i])).join('  '));

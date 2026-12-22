// Teaches the punch decision from test rounds in tests/fixtures. Not a test:
//   npx rolldown tests/tools/teach.ts --file <tmp>/teach.mjs --platform node && node <tmp>/teach.mjs me.json me2.json
// Only the files NAMED here are learned from: each of those people has to have agreed to it. Every
// other test round in the folder is only used to check. Add "write" to save src/engine/punchLesson.ts;
// that is refused unless it finds more punches without counting more false ones, on rounds it hasn't
// learned from, and leaves the simulated fighters as they were. The rounds themselves never leave this PC.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { unpackPoses } from '../../src/engine/poseFile';
import type { Lesson } from '../../src/engine/punchLesson';
import { CURRENT, scoreBoxing, scoreIdle } from '../fightScore';
import { SIM } from '../fightSim';
import { label, play, simExamples, teach, withLesson, type Example, type Round } from './teachLib';

const DIR = 'tests/fixtures', args = process.argv.slice(2), write = args.includes('write'), names = args.filter((a) => a.endsWith('.json'));
const rounds = new Map<string, Round>();
for (const name of readdirSync(DIR).filter((f) => f.endsWith('.json'))) {
  const d = JSON.parse(readFileSync(`${DIR}/${name}`, 'utf8'));
  if (d.steps?.length && d.poses) rounds.set(name, { name, stance: d.stance ?? 'orthodox', calib: d.calib ?? null, steps: d.steps, frames: unpackPoses(d.poses).map((frame) => ({ t: frame.t, frame })) });
}
const own = names.map((n) => { const r = rounds.get(n); if (!r) throw new Error(`${n} isn't a test round in ${DIR}`); return r; });
if (!own.length) { console.log(`Name the rounds to learn from. There: ${[...rounds.keys()].join(', ') || 'none'}`); process.exit(1); }
const others = [...rounds.values()].filter((r) => !own.includes(r));

const labelled = own.map((r) => { const l = label(r); if (isMainThread) console.log(`${r.name}: ${l.located} of ${l.called} called punches located, ${l.examples.length} examples`); return l; });
const sim = simExamples(120);

type T = { called: number; found: number; named: number; extra: number };
const none = (): T => ({ called: 0, found: 0, named: 0, extra: 0 });
const add = (a: T, b: T) => { a.called += b.called; a.found += b.found; a.named += b.named; a.extra += b.extra; };
/** With one round: teach on four fifths of the calls, look at the last fifth. With more: leave one round out. */
function unseen(o: Opt | null): T {
  const out = none();
  if (own.length > 1) { own.forEach((r, i) => add(out, play(r, o && teach(labelled.flatMap((l, j) => (j === i ? [] : l.examples)), sim, o)).total)); return out; }
  const FOLDS = 5, r = own[0];
  for (let k = 0; k < FOLDS; k++) {
    const mine = (i: number) => i % FOLDS === k, l = o && teach(labelled[0].examples.filter((e: Example) => !mine(e.step)), sim, o);
    add(out, play({ ...r, steps: r.steps.filter((_, i) => mine(i)) }, l).total);
  }
  return out;
}
function everyone(l: Lesson | null) {
  return withLesson(l, () => {
    let found = 0, truth = 0, wrong = 0, min = 0;
    for (const human of [false, true]) {
      SIM.human = human;
      const b = scoreBoxing(CURRENT, 420_000, 30, false), i = scoreIdle(CURRENT, 420_000, 1, false);
      found += b.counted; truth += b.truth; wrong += b.falsePunches + i.falsePunches; min += b.minutes + i.minutes;
    }
    return { found: found / truth, wrong: wrong / min };
  });
}
interface Opt { real: number; careful: number; l2: number }
const show = (t: T) => `found ${t.found}/${t.called}, named ${t.named}, extra ${t.extra}`;
// The settings are tried side by side, two to a helper: each helper is this same file.
if (!isMainThread) { parentPort!.postMessage((workerData as Opt[]).map((o) => ({ o, t: unseen(o) }))); await new Promise((r) => setTimeout(r, 600_000)); }
const OPTS: Opt[] = [0.3, 0.5].flatMap((real) => [1, 1.3, 1.7, 2.2].map((careful) => ({ real, careful, l2: 0.01 })));
const trying = Promise.all([0, 1, 2, 3].map((i) => new Promise<{ o: Opt; t: T }[]>((ok, no) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: OPTS.filter((_, k) => k % 4 === i), argv: args });
  w.on('message', (r) => { ok(r); void w.terminate(); }).on('error', no);
})));
const before = unseen(null), all0 = everyone(null);
console.log(`now, on what it hasn't seen: ${show(before)} | simulated ${(100 * all0.found).toFixed(1)}%, ${all0.wrong.toFixed(2)} false/min`);
let best: { o: Opt; t: T } | null = null;
for (const { o, t } of (await trying).flat().sort((a, b) => a.o.real - b.o.real || a.o.careful - b.o.careful)) {
  console.log(`  real ${o.real} careful ${o.careful}: ${show(t)}`);
  if (t.extra <= before.extra && t.found > before.found && (!best || t.found - 2 * t.extra > best.t.found - 2 * best.t.extra)) best = { o, t };
}
if (!best) { console.log('Nothing here is better without more false punches. The app stays as it is.'); process.exit(0); }
const lesson = teach(labelled.flatMap((l) => l.examples), sim, best.o), all1 = everyone(lesson);
console.log(`best: ${JSON.stringify(best.o)} ${show(best.t)} | simulated ${(100 * all1.found).toFixed(1)}%, ${all1.wrong.toFixed(2)} false/min`);
let ok = all1.found >= all0.found - 0.01 && all1.wrong <= all0.wrong * 1.1 + 0.05;
for (const r of others) {
  const a = play(r, null).total, b = play(r, lesson).total;
  console.log(`check ${r.name}: ${show(a)} -> ${show(b)}`);
  if (b.found < a.found - 1 || b.extra > a.extra + 1) ok = false;
}
if (!ok) console.log('It helps the people it learned from but costs others. Not saved.');
else if (!write) console.log('Good. Add "write" to save it.');
else {
  const row = (a: number[]) => { const out: string[] = []; for (let i = 0; i < a.length; i += 12) out.push('    ' + a.slice(i, i + 12).join(', ') + ','); return `[\n${out.join('\n')}\n  ]`; };
  const f = 'src/engine/punchLesson.ts', s = readFileSync(f, 'utf8');
  writeFileSync(f, s.replace(/export const LESSON[\s\S]*?;\n\n/, () => `export const LESSON: { now: Lesson | null } = { now: {\n  mean: ${row(lesson.mean)},\n  std: ${row(lesson.std)},\n  w: ${row(lesson.w)},\n  bias: ${lesson.bias},\n} };\n\n`));
  console.log('Saved to src/engine/punchLesson.ts. Now run all the tests.');
}

// Cuts punches and quiet stretches out of CMU boxing takes and writes them as small body-parameter
// curves (differences from our stance) to src/three/mocapTakes.ts.
//   node scripts/mocap/build_takes.mjs <folder with 13.asf, 13_17.amc, ...>
// Source: Carnegie Mellon University Motion Capture Database, mocap.cs.cmu.edu. Its FAQ says the data
// may be copied, modified or redistributed without permission; it may not be resold as data.
import fs from 'node:fs';
import { join } from 'node:path';
import { readAmc, readAsf, solve } from './cmu.mjs';

const dir = process.argv[2];
// [capture, hand, frame (120 Hz) at which the arm is longest]
const PUNCHES = [
  ['jab', '14_03', 2846], ['jab', '14_03', 5026], ['jab', '14_03', 5394], ['jab', '14_02', 2791],
  ['cross', '14_03', 1761], ['cross', '14_03', 2064], ['cross', '14_03', 4994], ['cross', '14_02', 2820], ['cross', '13_17', 3367],
];
const PRE = 56, POST = 72, STEP = 2; // 120 -> 60 Hz
const CH = ['hips', 'chest', 'drop', 'leanX', 'leanY', 'leanZ', 'tilt', 'headX', 'headY', 'headZ', 'headYaw', 'headPitch', 'rootX', 'rootZ', 'leadPivot', 'rearPivot', 'leadHeel', 'rearHeel', 'lX', 'lY', 'lZ', 'rX', 'rY', 'rZ', 'lbX', 'lbY', 'lbZ', 'rbX', 'rbY', 'rbZ'];
// our stance (technique.ts) in the same terms
const ARM = 0.54, TORSO = 0.45, DEG = 180 / Math.PI;
const caps = {};
const cap = (t) => caps[t] ??= (() => { const A = readAsf(join(dir, t.slice(0, 2) + '.asf')); return readAmc(join(dir, t + '.amc')).filter((f) => f.head && f.ltoes).map((f) => solve(A, f)); })();
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mid = (a, b) => a.map((x, i) => (x + b[i]) / 2), len = (a) => Math.hypot(...a);

/** body parameters of one frame; q = unit direction towards the opponent on the floor */
function params(f, q, floor, legLen) {
  const R = (d) => [-d[0] * q[1] + d[2] * q[0], d[1], -(d[0] * q[0] + d[2] * q[1])]; // opponent at -z, his left = +x
  const yawOf = (l, r) => { const d = R(sub(l, r)); return Math.atan2(d[2], d[0]) * DEG; }; // negative = left side forward
  const hip = mid(f[23], f[24]), sh = mid(f[11], f[12]), feet = mid(f[27], f[28]), ear = mid(f[7], f[8]);
  const kT = TORSO / 0.46, up = R(sub(sh, hip)), kL = 0.88 / legLen, root = R(sub(hip, feet));
  const head = R(sub(ear, sh)), nose = R(sub(f[0], ear));
  const chest = yawOf(f[11], f[12]);
  const foot = (heel, toe, ank) => { const d = R(sub(f[toe], f[heel])); return [Math.atan2(d[0], -d[2]) * DEG, Math.max(0, floor - f[ank][1] - 0.06)]; };
  const L = foot(29, 31, 27), Rr = foot(30, 32, 28);
  const arm = (s, e, w) => { const k = ARM / (len(sub(f[e], f[s])) + len(sub(f[w], f[e]))), d = R(sub(f[w], f[s])), n = R(sub(f[e], mid(f[s], f[w]))), l = len(n) || 1; return [d.map((x) => x * k), n.map((x) => x / l)]; };
  const la = arm(11, 13, 15), ra = arm(12, 14, 16);
  return [yawOf(f[23], f[24]), chest, (legLen - (floor - hip[1])) * kL, up[0] * kT, up[1] * kT + TORSO, up[2] * kT, (R(sub(f[11], f[12]))[1] / 2),
    head[0] * 0.9, head[1] * 0.9 + 0.165, head[2] * 0.9 + 0.02, Math.atan2(nose[0], -nose[2]) * DEG - chest * 0.25, Math.asin(Math.max(-1, Math.min(1, -(nose[1] - 0.02) / 0.09))) * DEG,
    root[0] * 0.75, root[2] * 0.75, L[0], Rr[0], L[1], Rr[1], ...la[0], ...ra[0], ...la[1], ...ra[1]];
}
const blur = (rows, s) => { // zero-phase gaussian, sigma in samples
  const r = Math.ceil(s * 3), w = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s)));
  return rows.map((_, i) => rows[0].map((__, c) => { let a = 0, b = 0; for (let k = -r; k <= r; k++) { const j = Math.max(0, Math.min(rows.length - 1, i + k)); a += rows[j][c] * w[k + r]; b += w[k + r]; } return a / b; }));
};
const unwrap = (rows) => { for (const c of [0, 1, 10, 14, 15]) for (let i = 0; i < rows.length; i++) { let x = rows[i][c], p = i ? rows[i - 1][c] : 0; while (x - p > 180) x -= 360; while (x - p < -180) x += 360; rows[i][c] = x; } return rows; };
const floorOf = (F, a, b) => { let m = -9; for (let i = a; i < b; i++) m = Math.max(m, F[i][31][1], F[i][32][1]); return m; };
const legOf = (F) => { const h = F.map((f, i) => Math.max(f[27][1], f[28][1]) - (f[23][1] + f[24][1]) / 2).sort((a, b) => a - b); return h[Math.floor(h.length * 0.97)] + 0.07; };

const out = [];
for (const [kind, t, peak] of PUNCHES) {
  const F = cap(t), k = kind === 'jab' ? 0 : 1, P = F[peak], a = peak - PRE, b = peak + POST;
  const c = mid(P[11], P[12]), d = sub(P[15 + k], c), l = Math.hypot(d[0], d[2]), q = [d[0] / l, d[2] / l], fl = floorOf(F, a, b), leg = legOf(F);
  const rows = []; for (let i = a; i <= b; i++) rows.push(params(F[i], q, fl, leg));
  out.push({ kind, src: `${t}@${peak}`, hz: 120 / STEP, land: (PRE - 2) / 120, rows: blur(unwrap(rows), 1.4).filter((_, i) => i % STEP === 0) });
}
// quiet stretches: both hands slow and the left foot ahead; kept as movement around their own mean
for (const t of ['14_02', '14_03', '13_17', '17_10']) {
  const F = cap(t), N = 300, sp = F.map((f, i) => i < 2 || i >= F.length - 2 ? 9 : Math.max(...[15, 16].map((w) => len(sub(sub(F[i + 2][w], mid(F[i + 2][11], F[i + 2][12])), sub(F[i - 2][w], mid(F[i - 2][11], F[i - 2][12])))) * 30)));
  let best = null;
  for (let s = 10; s + N < F.length - 10; s += 10) {
    let x = 0, y = 0; for (let i = s; i < s + N; i += 4) { x += F[i][0][0] - (F[i][7][0] + F[i][8][0]) / 2; y += F[i][0][2] - (F[i][7][2] + F[i][8][2]) / 2; }
    const l = Math.hypot(x, y), q = [x / l, y / l]; let lead = 0, v = 0;
    for (let i = s; i < s + N; i++) { lead += (F[i][27][0] - F[i][28][0]) * q[0] + (F[i][27][2] - F[i][28][2]) * q[1]; v = Math.max(v, sp[i]); }
    if (lead / N > 0.1 && (!best || v < best.v)) best = { v, s, q };
  }
  if (!best) continue;
  const fl = floorOf(F, best.s, best.s + N), leg = legOf(F), rows = [];
  for (let i = best.s; i < best.s + N; i++) rows.push(params(F[i], best.q, fl, leg));
  const sm = blur(unwrap(rows), 5).filter((_, i) => i % 6 === 0), m = CH.map((_, c) => sm.reduce((a, r) => a + r[c], 0) / sm.length);
  console.log('idle', t, best.s, 'max hand speed', best.v.toFixed(1));
  out.push({ kind: 'idle', src: `${t}@${best.s}`, hz: 20, land: 0, rows: sm.map((r) => r.map((x, c) => x - m[c])) });
}
const ANG = new Set([0, 1, 10, 11, 14, 15]);
const enc = (rows) => { const a = new Int16Array(rows.length * CH.length); rows.forEach((r, i) => r.forEach((x, c) => { a[i * CH.length + c] = Math.round(x * (ANG.has(c) ? 50 : 4000)); })); return Buffer.from(a.buffer).toString('base64'); };
fs.writeFileSync('src/three/mocapTakes.ts', `// Generated by scripts/mocap/build_takes.mjs. Do not edit.
// Adapted from the Carnegie Mellon University Motion Capture Database (mocap.cs.cmu.edu), which allows
// its data to be copied, modified and redistributed.
export const TAKE_CHANNELS = ${CH.length};
/** int16 little endian, base64; angles in 1/50 degree, lengths in 1/4000 m. \`land\`: seconds to contact. */
export const TAKES: { kind: 'jab' | 'cross' | 'idle'; src: string; hz: number; land: number; data: string }[] = [
${out.map((o) => `  { kind: '${o.kind}', src: '${o.src}', hz: ${o.hz}, land: ${o.land.toFixed(4)}, data: '${enc(o.rows)}' },`).join('\n')}
];
`);
for (const o of out) { const i = Math.round(o.land * o.hz); console.log(o.kind, o.src, o.rows.length, [0, Math.floor(i * 0.6), i, o.rows.length - 1].map((j) => o.rows[j].map((x, c) => ANG.has(c) ? x.toFixed(0) : x.toFixed(2)).slice(0, 24).join(' ')).join('\n      ')); }

// Reads CMU motion capture (ASF skeleton + AMC motion) and turns every frame into the app's 33-point
// pose: metres, y down, person's left = +x, facing -z. Source: mocap.cs.cmu.edu.
import fs from 'node:fs';

const D = Math.PI / 180, SCALE = (1 / 0.45) * 0.0254;
const mm = (a, b) => { const r = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; return r; };
const tr = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
const mv = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
/** XYZ order: x first, then y, then z */
const euler = (x, y, z) => {
  const cx = Math.cos(x * D), sx = Math.sin(x * D), cy = Math.cos(y * D), sy = Math.sin(y * D), cz = Math.cos(z * D), sz = Math.sin(z * D);
  return mm([cz, -sz, 0, sz, cz, 0, 0, 0, 1], mm([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cx, -sx, 0, sx, cx]));
};
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

export function readAsf(file) {
  const s = fs.readFileSync(file, 'utf8'), bones = {};
  for (const b of s.split(':hierarchy')[0].split(/\bbegin\b/).slice(1)) {
    const g = (k) => b.match(new RegExp(`\\b${k}\\s+([^\\n]+)`))?.[1].trim().split(/\s+/);
    const dir = g('direction').map(Number), ax = g('axis').map(Number), C = euler(ax[0], ax[1], ax[2]);
    bones[g('name')[0]] = { dir, len: +g('length')[0] * SCALE, C, Ci: tr(C), dof: (g('dof') ?? []).filter((x) => /^r[xyz]$/.test(x)), kids: [] };
  }
  bones.root = { kids: [] };
  for (const l of s.split(':hierarchy')[1].split('\n')) {
    const [p, ...k] = l.trim().split(/\s+/);
    if (bones[p] && k.length) bones[p].kids.push(...k);
  }
  return bones;
}

export function readAmc(file) {
  const out = []; let f = null;
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    const t = l.trim();
    if (!t || t[0] === '#' || t[0] === ':') continue;
    if (/^\d+$/.test(t)) { f = {}; out.push(f); continue; }
    const [n, ...v] = t.split(/\s+/); f[n] = v.map(Number);
  }
  return out;
}

const FACE = { 0: [0, 0.02, -0.09], 1: [0.015, -0.015, -0.085], 2: [0.032, -0.02, -0.08], 3: [0.047, -0.02, -0.07], 4: [-0.015, -0.015, -0.085], 5: [-0.032, -0.02, -0.08], 6: [-0.047, -0.02, -0.07], 7: [0.075, 0, 0], 8: [-0.075, 0, 0], 9: [0.025, 0.06, -0.08], 10: [-0.025, 0.06, -0.08] };

/** One frame -> 33 points [x,y,z] in metres, floor near y = 0 (y down). */
export function solve(bones, f) {
  const at = {}, rot = {};
  const r = f.root, R = euler(r[3], r[4], r[5]), P = [r[0] * SCALE, r[1] * SCALE, r[2] * SCALE];
  const walk = (n, p, G) => {
    const b = bones[n];
    const a = { rx: 0, ry: 0, rz: 0 }; b.dof.forEach((d, i) => { a[d] = f[n]?.[i] ?? 0; });
    const g = mm(G, mm(b.C, mm(euler(a.rx, a.ry, a.rz), b.Ci))), e = add(p, mv(g, b.dir), b.len);
    at[n] = [p, e]; rot[n] = g;
    for (const k of b.kids) walk(k, e, g);
  };
  for (const k of bones.root.kids) walk(k, P, R);
  const m = (p) => [p[0], -p[1], -p[2]], o = [];
  for (const [i, n] of [[11, 'lhumerus'], [12, 'rhumerus'], [13, 'lradius'], [14, 'rradius'], [23, 'lfemur'], [24, 'rfemur'], [25, 'ltibia'], [26, 'rtibia'], [27, 'lfoot'], [28, 'rfoot']]) o[i] = m(at[n][0]);
  o[15] = m(at.lradius[1]); o[16] = m(at.rradius[1]);
  for (const [n, ids] of [['lhand', [17, 19, 21]], ['rhand', [18, 20, 22]]]) for (const i of ids) o[i] = m(at[n][1]);
  for (const [n, heel, toe] of [['lfoot', 29, 31], ['rfoot', 30, 32]]) {
    const [a, b] = at[n], d = [b[0] - a[0], 0, b[2] - a[2]], l = Math.hypot(d[0], d[2]) || 1, pitch = (a[1] - b[1]);
    o[toe] = m([b[0], b[1], b[2]]);
    o[heel] = m([a[0] - (d[0] / l) * 0.06, a[1] - 0.04 + Math.min(0, (pitch - 0.07) * 0.2), a[2] - (d[2] / l) * 0.06]);
  }
  // face on the head bone, which faces +z in the capture
  const c = add(at.head[0], [at.head[1][0] - at.head[0][0], at.head[1][1] - at.head[0][1], at.head[1][2] - at.head[0][2]], 0.35);
  for (const k in FACE) { const q = FACE[k]; o[k] = m(add(c, mv(rot.head, [q[0], -q[1], -q[2]]))); }
  return o;
}

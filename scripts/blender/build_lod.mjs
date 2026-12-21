// Lighter versions of the fighter for scenes with two of them: other index lists over the SAME vertices,
// so skin, morphs and textures stay as they are. Run after build.mjs:
//   node scripts/blender/build_lod.mjs   ->  public/models/boxer_lod.bin
// File: uint32 length of a JSON header, the header, then meshopt-encoded index lists. The header names
// the vertex count each list was made for; the app ignores lists that don't fit the model.
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

const root = new URL('../../public/models/', import.meta.url);
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const b = readFileSync(new URL('boxer.glb', root)), n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)), bin = b.subarray(28 + n);

const TYPE = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }, SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const views = new Map();
function view(i) {
  if (views.has(i)) return views.get(i);
  const v = j.bufferViews[i], e = v.extensions?.EXT_meshopt_compression; let d;
  if (e) { d = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(d, e.count, e.byteStride, new Uint8Array(bin.subarray(e.byteOffset ?? 0, (e.byteOffset ?? 0) + e.byteLength)), e.mode, e.filter); }
  else d = new Uint8Array(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
  const r = { d, stride: e?.byteStride ?? v.byteStride }; views.set(i, r); return r;
}
function read(i) {
  const a = j.accessors[i], T = TYPE[a.componentType], k = SIZE[a.type], v = view(a.bufferView), st = v.stride && a.type !== 'SCALAR' ? v.stride : k * T.BYTES_PER_ELEMENT, out = new Float64Array(a.count * k), dv = new DataView(v.d.buffer, v.d.byteOffset);
  const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType], top = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 1;
  for (let x = 0; x < a.count; x++) for (let c = 0; c < k; c++) out[x * k + c] = dv[get]((a.byteOffset ?? 0) + x * st + c * T.BYTES_PER_ELEMENT, true) / top;
  return { k, count: a.count, d: out };
}

// share of triangles kept: [seen, shadow only]
const KEEP = { body: [0.4, 0.18], kit: [0.36, 0.14], glove: [0.42, 0.12] }, FACE = 0.32;
const heads = [], parts = [];
let at = 0;
for (const m of j.meshes) {
  const kind = /muscle/.test(m.name) ? 'body' : /^kit/.test(m.name) ? 'kit' : /^glove/.test(m.name) ? 'glove' : null; if (!kind) continue;
  const p = m.primitives[0], pos = read(p.attributes.POSITION), nor = read(p.attributes.NORMAL), uv = read(p.attributes.TEXCOORD_0), idx = Uint32Array.from(read(p.indices).d), V = pos.count;
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < V; i++) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], pos.d[i * 3 + c]); hi[c] = Math.max(hi[c], pos.d[i * 3 + c]); }
  const big = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), P = Float32Array.from(pos.d, (x, i) => (x - lo[i % 3]) / big), A = new Float32Array(V * 5);
  for (let i = 0; i < V; i++) { A.set([nor.d[i * 3], nor.d[i * 3 + 1], nor.d[i * 3 + 2], uv.d[i * 2], uv.d[i * 2 + 1]], i * 5); }
  const up = [0, 1, 2].reduce((a, c) => (hi[c] - lo[c] > hi[a] - lo[a] ? c : a), 0);
  const cut = (list, keep, err, flags) => MeshoptSimplifier.simplifyWithAttributes(list, P, 3, A, 5, [0.6, 0.6, 0.6, 0.2, 0.2], null, Math.floor(list.length * keep / 3) * 3, err, flags)[0];
  let seen;
  if (kind === 'body') { // the face keeps more
    const limit = hi[up] - (hi[up] - lo[up]) * 0.155, a = [], c = []; // top of the head down to the throat; arms hang or point sideways below that
    for (let i = 0; i < idx.length; i += 3) (Math.min(pos.d[idx[i] * 3 + up], pos.d[idx[i + 1] * 3 + up], pos.d[idx[i + 2] * 3 + up]) > limit ? a : c).push(idx[i], idx[i + 1], idx[i + 2]);
    const f = cut(Uint32Array.from(a), FACE, 0.01, ['LockBorder']), r = cut(Uint32Array.from(c), KEEP.body[0], 0.02, ['LockBorder']);
    console.log('  face', a.length / 3, '->', f.length / 3, 'rest', c.length / 3, '->', r.length / 3); seen = new Uint32Array(f.length + r.length); seen.set(f); seen.set(r, f.length);
  } else seen = cut(idx, KEEP[kind][0], 0.02, []);
  const shadow = MeshoptSimplifier.simplify(idx, P, 3, Math.floor(idx.length * KEEP[kind][1] / 3) * 3, 0.05, ['Permissive'])[0];
  const lists = [seen, shadow].map((l) => { const s = new Uint32Array(l); const [remap] = MeshoptEncoder.reorderMesh(s, true, false), was = new Uint32Array(V); remap.forEach((to, from) => { if (to < V) was[to] = from; }); for (let i = 0; i < s.length; i++) s[i] = was[s[i]]; // better triangle order, but the app's vertices stay where they are
    const e = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(s.buffer), s.length, 4); parts.push(e); const r = { count: s.length, at, bytes: e.length }; at += e.length; return r; });
  heads.push({ mesh: kind === 'body' ? 'body' : kind === 'kit' ? 'kit' : m.name, verts: V, full: idx.length, lists });
  console.log(m.name, V, idx.length / 3, '->', lists.map((l) => l.count / 3).join(', '));
}
let head = Buffer.from(JSON.stringify(heads)); head = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, 32)]);
const size = Buffer.alloc(4); size.writeUInt32LE(head.length);
const all = Buffer.concat([size, head, ...parts]); writeFileSync(new URL('boxer_lod.bin', root), all); console.log('boxer_lod.bin', all.length);

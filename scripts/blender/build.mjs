// Builds public/models/boxer.glb from scratch, reproducibly:
//   1. Blender runs build_boxer.py (model, cloth simulation, sculpted relief, texture bakes)
//   2. glTF-Transform compresses it: colour textures -> WebP, geometry -> meshopt.
// The normal map stays a 4:4:4 JPEG at full size on purpose: WebP always halves colour
// resolution (4:2:0), which smears the red/green directions and flattens the muscles.
//
//   node scripts/blender/build.mjs                 full build
//   node scripts/blender/build.mjs --compress-only re-run step 2 on the last raw export
//
// Needs Blender 5.x + MPFB + the CC0 MakeHuman system assets. Set BLENDER to its path if it is
// not in the default place.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, copyFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const raw = process.env.BOXER_RAW ?? join(tmpdir(), 'corner-boxer-raw.glb');
const out = join(root, 'public/models/boxer.glb');
const GLTF = '@gltf-transform/cli@4';

function findBlender() {
  if (process.env.BLENDER) return process.env.BLENDER;
  const base = 'C:/Program Files/Blender Foundation';
  if (existsSync(base)) {
    const v = readdirSync(base).filter((d) => d.startsWith('Blender')).sort().pop();
    if (v) return join(base, v, 'blender.exe');
  }
  return 'blender';
}
function run(cmd, args, shell = false) {
  const r = spawnSync(shell ? [cmd, ...args].map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ') : cmd, shell ? [] : args, { stdio: 'inherit', shell });
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status})`);
}

if (!process.argv.includes('--compress-only')) {
  run(findBlender(), ['--background', '--python-exit-code', '1', '--python', join(here, 'build_boxer.py'), '--', raw]);
}
const tmp = mkdtempSync(join(tmpdir(), 'corner-glb-'));
try {
  const a = join(tmp, 'a.glb'), b = join(tmp, 'b.glb');
  run('npx', ['-y', GLTF, 'webp', raw, a, '--slots', '{baseColorTexture,metallicRoughnessTexture}', '--quality', '88'], true);
  run('npx', ['-y', GLTF, 'meshopt', a, b, '--level', 'medium'], true);
  copyFileSync(b, out);
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(`boxer.glb: ${(statSync(out).size / 1e6).toFixed(2)} MB`);

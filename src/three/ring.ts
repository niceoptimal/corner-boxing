// The boxing ring and the arena behind it. Everything solid is merged into one vertex-coloured mesh,
// the arena is one painted quad and the light pool is painted into the canvas: three draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { arenaTexture, ringCanvasTextures } from './textures';

const X = 2.5, ZB = -1.9, ZF = 3.4, HEIGHTS = [0.42, 0.74, 1.06, 1.38];
const ROPES = [0xe9e4d8, 0xffd400, 0xe9e4d8, 0x2a2a31];

function tinted(g: THREE.BufferGeometry, hex: number, shade?: (x: number, y: number, z: number) => number): THREE.BufferGeometry {
  const c = new THREE.Color(hex), p = g.attributes.position, a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = shade ? shade(p.getX(i), p.getY(i), p.getZ(i)) : 1;
    a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, r = 0.035) {
  // a box with rounded vertical edges
  const s = new THREE.Shape(), a = w / 2 - r, b = d / 2 - r;
  s.absarc(a, b, r, 0, Math.PI / 2, false); s.absarc(-a, b, r, Math.PI / 2, Math.PI, false);
  s.absarc(-a, -b, r, Math.PI, Math.PI * 1.5, false); s.absarc(a, -b, r, Math.PI * 1.5, Math.PI * 2, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(-Math.PI / 2); g.translate(x, y - h / 2, z);
  return tinted(g, hex, (_x, yy) => 0.55 + 0.45 * Math.min(1, Math.max(0, yy / 0.5)));
}

export class Ring {
  group = new THREE.Group();
  private disposables: { dispose(): void }[] = [];

  constructor() {
    const own = <T extends { dispose(): void }>(o: T) => { this.disposables.push(o); return o; };
    const parts: THREE.BufferGeometry[] = [];
    const rope = (a: THREE.Vector3, b: THREE.Vector3, hex: number, sag: number) => {
      const mid = a.clone().add(b).multiplyScalar(0.5); mid.y -= sag;
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      parts.push(tinted(new THREE.TubeGeometry(curve, 22, 0.021, 9), hex));
    };
    HEIGHTS.forEach((y, i) => {
      const a = new THREE.Vector3(-X + 0.16, y, ZB + 0.02), b = new THREE.Vector3(X - 0.16, y, ZB + 0.02);
      rope(a, b, ROPES[i], 0.05);
      for (const s of [-1, 1]) rope(new THREE.Vector3(s * X, y, ZB + 0.16), new THREE.Vector3(s * X, y, ZF), ROPES[i], 0.05);
      for (const s of [-1, 1]) { // turnbuckles
        const g = new THREE.CylinderGeometry(0.014, 0.014, 0.2, 8); g.rotateZ(Math.PI / 2); g.translate(s * (X - 0.1), y, ZB + 0.02); parts.push(tinted(g, 0x9a9aa2));
        const g2 = new THREE.CylinderGeometry(0.014, 0.014, 0.2, 8); g2.rotateX(Math.PI / 2); g2.translate(s * X, y, ZB + 0.1); parts.push(tinted(g2, 0x9a9aa2));
      }
    });
    for (const x of [-X * 0.36, X * 0.36]) { // spacers tying the ropes together
      const g = new THREE.BoxGeometry(0.022, 0.97, 0.012); g.translate(x, 0.87, ZB + 0.043); parts.push(tinted(g, 0x1b1b20));
    }
    for (const s of [-1, 1]) {
      const post = new THREE.CylinderGeometry(0.055, 0.055, 1.72, 14); post.translate(s * X, 0.78, ZB); parts.push(tinted(post, 0x3a3a42));
      const cap = new THREE.SphereGeometry(0.062, 12, 8); cap.translate(s * X, 1.65, ZB); parts.push(tinted(cap, 0xffd400));
      parts.push(box(0.2, 1.1, 0.2, s * (X - 0.1), 0.95, ZB + 0.1, s < 0 ? 0x9c1020 : 0x16336f));
    }
    // apron edge under the ropes
    const apron = new THREE.BoxGeometry(X * 2 + 0.9, 0.09, 0.1); apron.translate(0, -0.03, ZB - 0.42); parts.push(tinted(apron, 0x17171b));
    const line = new THREE.BoxGeometry(X * 2 + 0.9, 0.02, 0.102); line.translate(0, 0.012, ZB - 0.42); parts.push(tinted(line, 0xffd400));
    const merged = own(mergeGeometries(parts.map((g) => { const n = g.index ? g.toNonIndexed() : g; if (n !== g) g.dispose(); return n; }))!);
    const mat = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42 }));
    const solid = new THREE.Mesh(merged, mat);
    this.group.add(solid);

    const { map, bump } = ringCanvasTextures();
    own(map); own(bump);
    const fg = own(new THREE.PlaneGeometry(6, 6, 24, 24));
    fg.rotateX(-Math.PI / 2);
    // the overhead light pool: bright under the fighters, falling off towards the ropes
    const p = fg.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const d = Math.hypot(p.getX(i), p.getZ(i) * 0.9), k = 0.16 + 0.84 * Math.exp(-((d / 1.75) ** 2));
      col[i * 3] = k; col[i * 3 + 1] = k * (0.985 - 0.02 * d); col[i * 3 + 2] = k * (0.96 - 0.02 * d);
    }
    fg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const floor = new THREE.Mesh(fg, own(new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 0.7, roughness: 0.92, vertexColors: true, envMapIntensity: 0.4 })));
    floor.position.z = 0.35; floor.receiveShadow = true;
    this.group.add(floor);

    const arena = own(arenaTexture());
    arena.wrapS = THREE.MirroredRepeatWrapping; arena.repeat.set(2, 1); arena.offset.set(0.5, 0);
    const bg = new THREE.Mesh(own(new THREE.PlaneGeometry(17, 8.5)), own(new THREE.MeshBasicMaterial({ map: arena, fog: false, toneMapped: false, depthWrite: false })));
    bg.position.set(0, 2.2, -6.5); bg.renderOrder = -10;
    this.group.add(bg);
    this.group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  }
  dispose() { for (const d of this.disposables) d.dispose(); }
}

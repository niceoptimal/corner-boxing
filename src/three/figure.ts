// A fighter on screen: renderer, lights, floor or ring, and the rigged human (humanRig.ts) driven by
// a landmark pose (the same 33-point MediaPipe-style skeleton the engine and the pose library use).
// MediaPipe world coords: metres, hips at origin, y down, smaller z = closer to the camera,
// person's left = +x. three.js: y up, +z toward the viewer. So three = (x, -y + 0.92, -z).
//
// Lighting is built for form: one strong key high and to the side that casts shadows, a weak cool
// fill, two rims from behind and a tiny studio environment for reflections. No light sits at the
// camera, because that is what makes a body look flat.
import * as THREE from 'three';
import { LM } from '../engine/landmarks';
import type { Vec3 } from '../engine/types';
import type { Pose } from '../engine/synthPose';
import { HumanRig, type HandPose, type Kit } from './humanRig';
import { Ring } from './ring';
import { softDisc } from './textures';
import { mirrorIdx } from '../content/demoNotes';

// three's filtered shadows rotate their samples per pixel, which shows up as a checker pattern on
// smooth skin. A fixed grid of hardware-filtered taps is just as soft and perfectly clean.
{
  const a = 'float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;', c = THREE.ShaderChunk.shadowmap_pars_fragment;
  const i = c.indexOf(a), j = c.indexOf('* 0.2;', i);
  if (i > 0 && j > 0) {
    const row = (y: number) => [-1.5, -0.5, 0.5, 1.5].map((x) => `texture( shadowMap, vec3( shadowCoord.xy + vec2( ${x.toFixed(1)}, ${y.toFixed(1)} ) * radius, shadowCoord.z ) )`).join(' + ');
    THREE.ShaderChunk.shadowmap_pars_fragment = c.slice(0, i) + `shadow = ( ${[-1.5, -0.5, 0.5, 1.5].map(row).join(' + ')} ) * 0.0625;` + c.slice(j + 6);
  }
}

export type HandKind = 'glove' | 'mitt';
export interface HandStyle {
  kind: HandKind;
  /** mitt facing direction in MediaPipe coords (default: toward the camera) */
  normal?: Vec3;
  /** gloves: where the palm points, in MediaPipe coords (default: natural for the arm's position) */
  palm?: Vec3;
  color?: number;
  /** 0..1 glow (mitt to hit now) */
  glow?: number;
}

export interface FigureOpts {
  mirror?: boolean;
  /** use the rigged human model (default true); falls back to a simple figure if it can't load */
  human?: boolean;
  kit?: Kit;
  /** stand the figure in a boxing ring (ropes, posts, canvas) instead of on a plain disc */
  ring?: boolean;
  /** shares the GPU with live pose tracking: smaller shadow map */
  lowPower?: boolean;
  /** only the stage: no fighter is loaded, the caller adds its own */
  empty?: boolean;
  onReady?: () => void;
  bodyColor?: number;
  accent?: number;
  visorColor?: number;
}

const GLOVES: { left: HandStyle; right: HandStyle } = { left: { kind: 'glove' }, right: { kind: 'glove' } };
const NONE: Set<number> = new Set();
const a3 = new THREE.Vector3(), b3 = new THREE.Vector3(), c3 = new THREE.Vector3();
const MARKERS = 8;

/** A few soft boxes in a dark room, for reflections on sweat, leather and eyes. */
function studioEnvironment(r: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const s = new THREE.Scene(), g = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.Material[] = [];
  const panel = (x: number, y: number, z: number, w: number, h: number, col: number, power: number) => {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(power), side: THREE.DoubleSide }); mats.push(m);
    const p = new THREE.Mesh(g, m); p.position.set(x, y, z); p.scale.set(w, h, 1); p.lookAt(0, 0, 0); s.add(p);
  };
  s.background = new THREE.Color(0x0b0b0f);
  panel(-4, 5, 3, 3, 3, 0xfff0da, 14);
  panel(5, 2, 2, 1.2, 4, 0xbcd2ff, 3);
  panel(-5, 2, -4, 1.5, 4, 0xffcf80, 9); panel(5, 3, -4, 1.5, 4, 0x9fc0ff, 8);
  panel(0, -4, 0, 8, 8, 0x6a5a44, 0.55);
  const gen = new THREE.PMREMGenerator(r), t = gen.fromScene(s, 0.03);
  gen.dispose(); g.dispose(); mats.forEach((m) => m.dispose());
  return t;
}

export class Figure3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);
  root = new THREE.Group();
  /** last pose, in three coords (for projection) */
  points: THREE.Vector3[] = Array.from({ length: 33 }, () => new THREE.Vector3());
  rig: HumanRig | null = null;
  private mirror: boolean;
  lights = new THREE.Group();
  private env: THREE.WebGLRenderTarget;
  ring: Ring | null = null;
  private owned: { dispose(): void }[] = [];
  key: THREE.DirectionalLight;
  private feet: THREE.Mesh[] = [];
  private markers: THREE.Sprite[] = [];
  private markerMat: THREE.SpriteMaterial;
  private handPose: [HandPose, HandPose] = [{ mitt: false, palm: new THREE.Vector3() }, { mitt: false, palm: new THREE.Vector3() }];
  private fallback: { mesh: THREE.InstancedMesh; spheres: THREE.InstancedMesh } | null = null;
  private lastPose = 0;
  private disposed = false;

  constructor(public canvas: HTMLCanvasElement, opts: FigureOpts = {}) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: !opts.ring || !!opts.empty, powerPreference: 'default' });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.2;
    this.mirror = !!opts.mirror;
    this.setView(0, 3.3, 1.3, 0.95); // he looks at the camera, so it needs a place before the first pose
    this.env = studioEnvironment(r);
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = 0.42;

    const own = <T extends { dispose(): void }>(o: T) => { this.owned.push(o); return o; };
    const dir = (c: number, i: number, x: number, y: number, z: number) => {
      const l = new THREE.DirectionalLight(c, i); l.position.set(x, y, z); l.target.position.set(0, 1, 0); this.lights.add(l, l.target); return l;
    };
    const key = this.key = dir(0xffeeda, 5.0, -2.7, 4.7, 2.5); // ~47° to the side, ~52° up
    key.castShadow = true;
    const S = 512; // coarse on purpose: the soft filter spans a few texels, and it is cheap
    key.shadow.mapSize.set(S, S);
    Object.assign(key.shadow.camera, { left: -1.15, right: 1.15, top: 1.25, bottom: -1.25, near: 2, far: 8.5 });
    key.shadow.bias = -0.002; key.shadow.normalBias = 0.02; key.shadow.radius = 1.7; key.shadow.intensity = 0.72;
    dir(0xc6d4f2, 0.95, 3.2, 1.3, 2.8);          // weak cool fill (about 5:1), low enough to open up the neck
    dir(0xffc878, 4.2, 2.6, 2.5, -2.8);          // warm rim
    dir(0x8fb4ff, 3.4, -2.7, 2.1, -2.8);         // cool rim
    this.scene.add(this.lights);

    if (opts.ring) {
      this.scene.background = new THREE.Color(0x08080b);
      this.ring = new Ring();
      this.scene.add(this.ring.group);
    } else {
      const disc = own(softDisc([[0, 'rgba(58,56,62,1)'], [0.6, 'rgba(40,39,45,.9)'], [0.86, 'rgba(26,26,30,.55)'], [1, 'rgba(20,20,24,0)']], 256));
      const floor = new THREE.Mesh(own(new THREE.PlaneGeometry(2.9, 2.9)), own(new THREE.MeshStandardMaterial({ map: disc, transparent: true, roughness: 0.75, depthWrite: false })));
      floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.renderOrder = -2;
      const line = new THREE.Mesh(own(new THREE.RingGeometry(1.06, 1.085, 72)), own(new THREE.MeshBasicMaterial({ color: opts.accent ?? 0xffd400, transparent: true, opacity: 0.4, depthWrite: false })));
      line.rotation.x = -Math.PI / 2; line.position.y = 0.002; line.renderOrder = -1;
      this.scene.add(floor, line);
    }
    // contact shadows: a soft dark patch under each foot, so he never floats
    const blob = own(softDisc([[0, 'rgba(0,0,0,.85)'], [0.45, 'rgba(0,0,0,.5)'], [1, 'rgba(0,0,0,0)']], 64));
    const bg = own(new THREE.PlaneGeometry(1, 1)); bg.rotateX(-Math.PI / 2);
    const bm = own(new THREE.MeshBasicMaterial({ map: blob, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }));
    for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(bg, bm); m.renderOrder = 1; m.visible = false; this.feet.push(m); this.scene.add(m); }
    // highlights on the joints that matter: a glow with a crisp ring
    const mk = own(softDisc([[0, 'rgba(255,212,0,.95)'], [0.16, 'rgba(255,212,0,.65)'], [0.42, 'rgba(255,212,0,.14)'], [0.56, 'rgba(255,212,0,.10)'], [0.60, 'rgba(255,226,90,1)'], [0.68, 'rgba(255,226,90,1)'], [0.73, 'rgba(255,212,0,.12)'], [1, 'rgba(255,212,0,0)']], 128));
    this.markerMat = own(new THREE.SpriteMaterial({ map: mk, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
    for (let i = 0; i < MARKERS; i++) { const s = new THREE.Sprite(this.markerMat); s.visible = false; s.renderOrder = 10; this.markers.push(s); this.scene.add(s); }
    this.scene.add(this.root);

    if (opts.empty) { this.feet.forEach((m) => m.removeFromParent()); }
    else if (opts.human === false) this.buildFallback(opts.bodyColor);
    else {
      HumanRig.create(`${import.meta.env.BASE_URL}models/boxer.glb`, opts.kit).then((rig) => {
        if (this.disposed) { rig.dispose(); return; }
        this.rig = rig;
        this.root.add(rig.object);
        void this.warmUp().then(() => { if (!this.disposed) opts.onReady?.(); });
      }).catch((e) => { console.warn('fighter model failed, using the simple figure', e); if (!this.disposed) this.buildFallback(opts.bodyColor); });
    }
  }

  /** Builds the shaders in the background before the first picture. Without this, the whole app stands
   * still for a moment each time he appears. Waits 3 s at most for the shaders. */
  async warmUp() {
    try {
      await Promise.race([this.renderer.compileAsync(this.scene, this.camera), new Promise((r) => setTimeout(r, 3000))]);
      // his skin and kit go to the graphics chip one picture at a time, with room to breathe in between
      const maps = new Set<THREE.Texture>();
      this.scene.traverse((o) => { for (const m of [(o as THREE.Mesh).material ?? []].flat()) for (const v of Object.values(m)) if ((v as THREE.Texture)?.isTexture) maps.add(v as THREE.Texture); });
      for (const t of maps) { if (this.disposed) return; this.renderer.initTexture(t); await new Promise((r) => setTimeout(r, 0)); }
    } catch (e) { console.warn('could not prepare the fighter in advance', e); }
    this.warm = true;
  }
  private warm = false;

  /** Only if the model can't load: capsules and balls, still readable as a boxer. */
  private buildFallback(color = 0x9aa3b2) {
    const g = new THREE.CylinderGeometry(1, 1, 1, 12), s = new THREE.SphereGeometry(1, 16, 12);
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.5 }), h = new THREE.MeshStandardMaterial({ color: 0xb5121f, roughness: 0.4 });
    this.owned.push(g, s, m, h);
    const mesh = new THREE.InstancedMesh(g, m, LIMBS.length), spheres = new THREE.InstancedMesh(s, h, 3);
    mesh.frustumCulled = spheres.frustumCulled = false; mesh.castShadow = spheres.castShadow = true;
    this.owned.push(mesh, spheres);
    this.root.add(mesh, spheres);
    this.fallback = { mesh, spheres };
    this.warm = true;
  }

  /** Screen position and radius (CSS px) of a hand's mitt (0 = figure's left hand). */
  handScreen(i: number, w: number, h: number): { x: number; y: number; r: number } {
    const p = this.rig ? a3.copy(this.rig.fists[i]) : a3.copy(this.points[i ? LM.rightWrist : LM.leftWrist]);
    b3.setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(0.105).add(p).project(this.camera);
    p.project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, r: Math.abs((b3.x - p.x) * 0.5 * w) };
  }

  /** Render resolution multiplier (capped at the screen's). */
  setDetail(pixelRatio: number) {
    const pr = Math.min(pixelRatio, window.devicePixelRatio || 1);
    if (Math.abs(this.renderer.getPixelRatio() - pr) < 0.01) return;
    this.renderer.setPixelRatio(pr); // also resizes the drawing buffer
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** Orbit camera: azimuth in degrees (0 = straight in front), distance, look-at height. */
  setView(azDeg: number, dist = 3.2, height = 1.05, lookY = 0.95) {
    const a = (azDeg * Math.PI) / 180;
    this.camera.position.set(Math.sin(a) * dist, height, Math.cos(a) * dist);
    this.camera.lookAt(0, lookY, 0);
    this.camera.updateMatrixWorld();
    this.lights.rotation.y = a; // the key stays to the viewer's left, so every angle is lit for form
  }

  /** Extra life the pose can't carry: 0..1 effort on the face, 0..1 how hard he breathes, and how far
   * the head follows the viewer. */
  setMood(m: { effort?: number; exertion?: number; watchViewer?: number }) {
    if (!this.rig) return;
    if (m.effort !== undefined) this.rig.effort = m.effort;
    if (m.exertion !== undefined) this.rig.exertion = m.exertion;
    if (m.watchViewer !== undefined) this.rig.gazeHead = m.watchViewer;
  }

  setPose(p0: Pose, hands: { left: HandStyle; right: HandStyle; mood?: { effort?: number; exertion?: number; watchViewer?: number } } = GLOVES, highlight: Set<number> = NONE, _visorColor?: number, _chestGlow?: number) {
    const now = performance.now(), dt = Math.min(0.1, Math.max(0.001, (now - this.lastPose) / 1000)) || 0.016;
    this.lastPose = now;
    const P = this.points, mir = this.mirror;
    // Mirror view: swap sides and flip x (a true mirror image, like your own front camera).
    for (let i = 0; i < 33; i++) {
      const q = p0[mir ? mirrorIdx(i) : i] ?? p0[LM.nose];
      P[i].set(mir ? -q.x : q.x, -q.y + 0.92, -q.z);
    }
    for (let i = 0; i < 2; i++) {
      const left = i === 0, st = left !== mir ? hands.left : hands.right, hp = this.handPose[i];
      hp.mitt = st.kind === 'mitt';
      const dir = hp.mitt ? st.normal : st.palm;
      if (dir) hp.palm.set(mir ? -dir.x : dir.x, -dir.y, -dir.z);
      else if (hp.mitt) hp.palm.set(0, 0, 1);
      else this.naturalPalm(hp.palm, i);
      this.rig?.setHand(left ? 'L' : 'R', hp.mitt, st.color, Math.max(st.glow ?? 0, highlight.has(left !== mir ? LM.leftWrist : LM.rightWrist) ? 0.8 : 0));
    }
    if (this.rig) {
      if (hands.mood) this.setMood(hands.mood);
      if (this.mirror) this.rig.gaze.set(0, 1.5, 6); else this.rig.gaze.copy(this.camera.position);
      this.rig.apply(P, this.handPose, dt);
      for (let i = 0; i < 2; i++) {
        const f = this.rig.feet[i], m = this.feet[i], k = 1 + f.y * 4;
        m.visible = true;
        m.position.set(f.x, 0.004 + i * 0.0005, f.z - 0.03); m.scale.set(0.27 * k, 1, 0.36 * k);
      }
    } else if (this.fallback) this.poseFallback();
    // highlight markers
    let k = 0;
    for (const j0 of highlight) {
      if (k >= MARKERS) break;
      const j = mir ? mirrorIdx(j0) : j0, m = this.markers[k++];
      m.visible = true;
      m.position.copy(this.jointPos(j));
      m.scale.setScalar(j === LM.nose ? 0.36 : 0.25);
    }
    for (; k < MARKERS; k++) this.markers[k].visible = false;
    this.markerMat.opacity = 0.72 + 0.28 * Math.sin(now / 170);
  }

  private naturalPalm(out: THREE.Vector3, i: number) { naturalPalm(this.points, out, i); }

  /** Real joint position of the model (not the pose's), so highlights sit on his body. */
  private jointPos(j: number): THREE.Vector3 {
    const r = this.rig;
    if (r) {
      const n = JOINT_BONE[j];
      if (n === 'Nose') return c3.copy(r.pos('LeftEye')).add(r.pos('RightEye')).multiplyScalar(0.5);
      if (n === 'LeftFist') return r.fists[0];
      if (n === 'RightFist') return r.fists[1];
      if (n) return r.pos(n);
    }
    return this.points[j];
  }

  private poseFallback() {
    const f = this.fallback!, P = this.points, q = new THREE.Quaternion(), m = new THREE.Matrix4(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    LIMBS.forEach(([a, b, r], i) => {
      a3.copy(P[b]).sub(P[a]); const l = a3.length(); q.setFromUnitVectors(up, a3.normalize());
      f.mesh.setMatrixAt(i, m.compose(b3.copy(P[a]).add(P[b]).multiplyScalar(0.5), q, s.set(r, l, r)));
    });
    q.identity();
    [LM.nose, LM.leftWrist, LM.rightWrist].forEach((j, i) => f.spheres.setMatrixAt(i, m.compose(P[j], q, s.setScalar(i ? 0.08 : 0.11))));
    f.mesh.instanceMatrix.needsUpdate = f.spheres.instanceMatrix.needsUpdate = true;
  }

  /** Screen position (CSS px) of a landmark of the last pose. */
  project(i: number, w: number, h: number, offset?: Vec3): { x: number; y: number } {
    const v = a3.copy(this.points[i]);
    if (offset) { v.x += offset.x; v.y -= offset.y; v.z -= offset.z; }
    v.project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
  }

  render() { if (this.warm && !this.disposed) this.renderer.render(this.scene, this.camera); }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.rig?.dispose();
    this.ring?.dispose();
    for (const o of this.owned) o.dispose();
    this.key.shadow.map?.dispose();
    this.env.dispose();
    this.renderer.dispose();
    // Browsers only allow a handful of live WebGL contexts. Give this one back as soon as the canvas
    // has left the page (if it is still there, a new Figure3D may be about to reuse it).
    const { renderer, canvas } = this;
    setTimeout(() => { if (!canvas.isConnected) renderer.forceContextLoss(); }, 0);
  }
}

/** Palm direction that suits the arm: facing in on guard, turning down as a straight extends. */
export function naturalPalm(P: readonly THREE.Vector3[], out: THREE.Vector3, i: number) {
  const s = i ? -1 : 1;
  const S = P[i ? LM.rightShoulder : LM.leftShoulder], E = P[i ? LM.rightElbow : LM.leftElbow], W = P[i ? LM.rightWrist : LM.leftWrist];
  const ext = S.distanceTo(W) / Math.max(1e-3, S.distanceTo(E) + E.distanceTo(W));
  const t = Math.min(1, Math.max(0, (ext - 0.62) / 0.3)), e = t * t * (3 - 2 * t);
  out.set(-s * 0.85 * (1 - e), -e, -0.55 * (1 - e));
}

const LIMBS: [number, number, number][] = [
  [LM.leftShoulder, LM.leftElbow, 0.05], [LM.leftElbow, LM.leftWrist, 0.045], [LM.rightShoulder, LM.rightElbow, 0.05], [LM.rightElbow, LM.rightWrist, 0.045],
  [LM.leftHip, LM.leftKnee, 0.07], [LM.leftKnee, LM.leftAnkle, 0.055], [LM.rightHip, LM.rightKnee, 0.07], [LM.rightKnee, LM.rightAnkle, 0.055],
  [LM.leftHeel, LM.leftFoot, 0.04], [LM.rightHeel, LM.rightFoot, 0.04], [LM.leftShoulder, LM.rightHip, 0.1], [LM.rightShoulder, LM.leftHip, 0.1],
  [LM.leftShoulder, LM.rightShoulder, 0.07], [LM.leftHip, LM.rightHip, 0.09],
];
const JOINT_BONE: Record<number, string> = {
  [LM.nose]: 'Nose', [LM.leftShoulder]: 'LeftArm', [LM.rightShoulder]: 'RightArm', [LM.leftElbow]: 'LeftForeArm', [LM.rightElbow]: 'RightForeArm',
  [LM.leftWrist]: 'LeftFist', [LM.rightWrist]: 'RightFist', [LM.leftHip]: 'LeftUpLeg', [LM.rightHip]: 'RightUpLeg',
  [LM.leftKnee]: 'LeftLeg', [LM.rightKnee]: 'RightLeg', [LM.leftAnkle]: 'LeftFoot', [LM.rightAnkle]: 'RightFoot',
};

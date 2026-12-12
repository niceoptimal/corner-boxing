// Low-poly 3D fighter rendered with three.js, driven by a landmark pose (the same 33-point
// MediaPipe-style skeleton the engine and the synthetic pose library use).
// MediaPipe world coords: metres, hips at origin, y down, smaller z = closer to the camera,
// person's left = +x. three.js: y up, +z toward the viewer. So three = (x, -y + 0.92, -z).
import * as THREE from 'three';
import { LM } from '../engine/landmarks';
import type { Vec3 } from '../engine/types';
import type { Pose } from '../engine/synthPose';
import { HumanRig, type Kit } from './humanRig';
import { mirrorIdx } from '../content/demoNotes';

export type HandKind = 'glove' | 'mitt';
export interface HandStyle {
  kind: HandKind;
  /** mitt facing direction in MediaPipe coords (default: toward the camera) */
  normal?: Vec3;
  color?: number;
  /** 0..1 glow (mitt to hit now) */
  glow?: number;
}

export interface FigureOpts {
  mirror?: boolean;
  /** use the rigged human model (default true); falls back to the low-poly figure until loaded */
  human?: boolean;
  kit?: Kit;
  /** stand the figure in a boxing ring (ropes, posts, canvas) instead of on a plain disc */
  ring?: boolean;
  /** shares the GPU with live pose tracking: render at lower resolution with cheaper shadows */
  lowPower?: boolean;
  onReady?: () => void;
  bodyColor?: number;
  accent?: number;
  visorColor?: number;
}

const Y_UP = new THREE.Vector3(0, 1, 0);
const toV = (p: Vec3) => new THREE.Vector3(p.x, -p.y + 0.92, -p.z);

const SEGMENTS: [number, number, number][] = [
  // a, b, radius
  [LM.leftShoulder, LM.leftElbow, 0.05], [LM.leftElbow, LM.leftWrist, 0.045],
  [LM.rightShoulder, LM.rightElbow, 0.05], [LM.rightElbow, LM.rightWrist, 0.045],
  [LM.leftHip, LM.leftKnee, 0.07], [LM.leftKnee, LM.leftAnkle, 0.055],
  [LM.rightHip, LM.rightKnee, 0.07], [LM.rightKnee, LM.rightAnkle, 0.055],
  [LM.leftHeel, LM.leftFoot, 0.04], [LM.rightHeel, LM.rightFoot, 0.04],
];
const JOINTS = [LM.leftShoulder, LM.rightShoulder, LM.leftElbow, LM.rightElbow, LM.leftHip, LM.rightHip, LM.leftKnee, LM.rightKnee, LM.leftAnkle, LM.rightAnkle, LM.leftWrist, LM.rightWrist];

/** Radial gradient texture (or a vertical fade for light shafts). */
function radialTexture(stops: [number, string][], vertical = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = vertical ? g.createLinearGradient(0, 0, 0, 128) : g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function mulberry(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Figure3D {
  private loading = false;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
  root = new THREE.Group();
  private segs: { mesh: THREE.Mesh; a: number; b: number; mat: THREE.MeshStandardMaterial }[] = [];
  private joints = new Map<number, { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }>();
  private torso: THREE.Mesh;
  private pelvis: THREE.Mesh;
  private neck: THREE.Mesh;
  private head: THREE.Group;
  private visorMat: THREE.MeshStandardMaterial;
  private hands: { glove: THREE.Mesh; mitt: THREE.Group; mittFace: THREE.MeshStandardMaterial; gloveMat: THREE.MeshStandardMaterial }[] = [];
  private bodyMat: THREE.MeshStandardMaterial;
  private hiMat: THREE.MeshStandardMaterial;
  private torsoMat: THREE.MeshStandardMaterial;
  private chestCore: THREE.Mesh;
  private chestMat: THREE.MeshStandardMaterial;
  /** last pose, in three coords (for projection) */
  points: THREE.Vector3[] = [];
  rig: HumanRig | null = null;
  private mirror: boolean;
  private markers: THREE.Mesh[] = [];
  private markerMat = new THREE.MeshBasicMaterial({ color: 0xffd400, transparent: true, opacity: 0.55, depthTest: false, blending: THREE.AdditiveBlending });
  private procedural: THREE.Object3D[] = [];

  constructor(public canvas: HTMLCanvasElement, opts: FigureOpts = {}) {
    // Always smoothed edges and a sharp (2x) image; the pad screen steps down via setDetail() only
    // if the phone can't keep up while tracking.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: opts.lowPower ? 'default' : 'low-power' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = opts.lowPower ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.mirror = !!opts.mirror;
    const side = THREE.FrontSide;
    this.bodyMat = new THREE.MeshStandardMaterial({ color: opts.bodyColor ?? 0x9aa3b2, roughness: 0.45, metalness: 0.55, side });
    this.torsoMat = new THREE.MeshStandardMaterial({ color: 0x4a5161, roughness: 0.4, metalness: 0.6, side });
    this.hiMat = new THREE.MeshStandardMaterial({ color: 0xffd400, emissive: 0xffb000, emissiveIntensity: 0.8, roughness: 0.4, side });
    this.visorMat = new THREE.MeshStandardMaterial({ color: opts.visorColor ?? 0xffd400, emissive: opts.visorColor ?? 0xffd400, emissiveIntensity: 0.9, side });
    this.chestMat = new THREE.MeshStandardMaterial({ color: 0xffd400, emissive: 0xffd400, emissiveIntensity: 0.6, side });

    // lights
    // Studio-style lighting: warm key from front-right, cool fill, a gold rim from behind.
    this.renderer.toneMappingExposure = 1.2;
    const hemi = new THREE.HemisphereLight(0xfff4e0, 0x2a2a33, opts.ring ? 0.85 : 1.5);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff1e0, 2.8); key.position.set(1.2, 2.8, 3.2);
    key.castShadow = true; key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 2.2, bottom: -0.2, near: 0.5, far: 8 });
    key.shadow.bias = -0.0005;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 1.1); fill.position.set(-2.2, 1.6, 2.4); this.scene.add(fill);
    const face = new THREE.PointLight(0xfff0e0, 1.2, 4, 2); face.position.set(0, 1.75, 1.4); this.scene.add(face);
    const rim = new THREE.DirectionalLight(0xffd88a, 2.0); rim.position.set(-1.5, 2.2, -2.5); this.scene.add(rim);
    const rim2 = new THREE.DirectionalLight(0x9fc4ff, 1.2); rim2.position.set(2, 1.8, -2.5); this.scene.add(rim2);
    // floor
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.1, 48), new THREE.MeshStandardMaterial({ color: 0x1b1b20, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = 0.0;
    floor.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.08, 1.12, 64), new THREE.MeshBasicMaterial({ color: 0xffd400, transparent: true, opacity: 0.35 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002;
    if (opts.ring) this.buildRing(); else this.scene.add(floor, ring);

    this.scene.add(this.root);

    const cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
    for (const [a, b, r] of SEGMENTS) {
      const mat = this.bodyMat;
      const mesh = new THREE.Mesh(cyl, mat);
      mesh.userData.r = r;
      this.root.add(mesh);
      this.segs.push({ mesh, a, b, mat });
    }
    const sph = new THREE.SphereGeometry(1, 18, 14);
    for (const j of JOINTS) {
      const mesh = new THREE.Mesh(sph, this.torsoMat);
      this.root.add(mesh);
      this.joints.set(j, { mesh, mat: this.torsoMat });
    }
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.torsoMat); this.root.add(this.torso);
    this.chestCore = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), this.chestMat); this.root.add(this.chestCore);
    this.pelvis = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.torsoMat); this.root.add(this.pelvis);
    this.neck = new THREE.Mesh(cyl, this.bodyMat); this.root.add(this.neck);
    this.head = new THREE.Group();
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 16), this.torsoMat);
    skull.scale.set(1, 1.15, 1.05);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.035, 0.04), this.visorMat);
    visor.position.set(0, 0.01, 0.095);
    this.head.add(skull, visor);
    this.root.add(this.head);

    for (let i = 0; i < 2; i++) {
      const gloveMat = new THREE.MeshStandardMaterial({ color: 0xe02424, roughness: 0.35, metalness: 0.1, side });
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 18), gloveMat);
      glove.scale.set(1.05, 0.95, 1.3);
      const mitt = new THREE.Group();
      const back = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.05, 28), new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.6, side }));
      const faceMat = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.5, emissive: 0x000000, side });
      const face = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.012, 28), faceMat);
      face.position.y = 0.03;
      const target = new THREE.Mesh(new THREE.RingGeometry(0.035, 0.055, 24), new THREE.MeshBasicMaterial({ color: 0x111111, side: THREE.DoubleSide }));
      target.rotation.x = -Math.PI / 2; target.position.y = 0.037;
      mitt.add(back, face, target);
      glove.castShadow = true; mitt.traverse((o) => { o.castShadow = true; });
      this.root.add(glove, mitt);
      this.hands.push({ glove, mitt, mittFace: faceMat, gloveMat });
    }
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), this.markerMat);
      m.renderOrder = 10; m.visible = false;
      this.scene.add(m); this.markers.push(m);
    }
    this.root.children.forEach((o) => { if (!this.hands.some((h) => h.glove === o || h.mitt === o)) this.procedural.push(o); });
    if (opts.human !== false) {
      // Don't flash the simple stand-in while the real fighter loads; it only appears if loading fails.
      this.loading = true;
      for (const o of this.procedural) o.visible = false;
      for (const h of this.hands) { h.glove.visible = false; h.mitt.visible = false; }
      HumanRig.create(`${import.meta.env.BASE_URL}models/boxer.glb`, opts.kit).then((rig) => {
        this.rig = rig;
        this.loading = false;
        this.root.add(rig.object);
        for (const o of this.procedural) o.visible = false;
        opts.onReady?.();
      }).catch((e) => { console.warn('fighter model failed, using the simple figure', e); this.loading = false; for (const o of this.procedural) o.visible = true; for (const h of this.hands) { h.glove.visible = true; h.mitt.visible = true; } });
    }
  }

  /** A boxing ring around the figure: canvas, ropes behind and to the sides, corner posts. */
  private buildRing() {
    const bg = new THREE.Color(0x0a0a0c);
    this.scene.background = bg;
    this.scene.fog = new THREE.Fog(bg, 4.5, 11);
    const canvasMat = new THREE.MeshStandardMaterial({ color: 0xcfc8b8, roughness: 0.95 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 8), canvasMat);
    floor.rotation.x = -Math.PI / 2; floor.position.z = 1; floor.receiveShadow = true;
    this.scene.add(floor);
    // centre logo ring
    const logo = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 64), new THREE.MeshStandardMaterial({ color: 0xffd400, roughness: 0.9 }));
    logo.rotation.x = -Math.PI / 2; logo.position.y = 0.002; logo.receiveShadow = true;
    this.scene.add(logo);
    const X = 2.6, ZB = -2.0, ZF = 4;
    const postMat = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.5, metalness: 0.4 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.6 });
    for (const x of [-X, X]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 16), postMat);
      post.position.set(x, 0.8, ZB); post.castShadow = true; this.scene.add(post);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.2, 0.22), padMat);
      pad.position.set(x, 0.85, ZB); this.scene.add(pad);
    }
    const ropeCols = [0xf2f2f2, 0xc8102e, 0xf2f2f2, 0x1d4ed8];
    const rope = (a: THREE.Vector3, b: THREE.Vector3, col: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 10), new THREE.MeshStandardMaterial({ color: col, roughness: 0.4 }));
      placeCylinder(m, a, b, 1);
      m.scale.set(1, a.distanceTo(b), 1);
      m.castShadow = true;
      this.scene.add(m);
    };
    [0.45, 0.8, 1.15, 1.5].forEach((y, i) => {
      rope(new THREE.Vector3(-X, y, ZB), new THREE.Vector3(X, y, ZB), ropeCols[i]);
      rope(new THREE.Vector3(-X, y, ZB), new THREE.Vector3(-X, y, ZF), ropeCols[i]);
      rope(new THREE.Vector3(X, y, ZB), new THREE.Vector3(X, y, ZF), ropeCols[i]);
    });
    // Overhead ring light: a hard spot from above that carves out the muscle, a pool of light
    // on the canvas and a faint shaft through the haze.
    const spot = new THREE.SpotLight(0xfff1dc, 38, 9, 0.5, 0.55, 1.6);
    spot.position.set(0.25, 5.2, 0.9); spot.target.position.set(0, 0.9, 0);
    // (no shadow map of its own: the key light already casts one, and the GPU is shared with tracking)
    this.scene.add(spot, spot.target);
    const glowTex = radialTexture([[0, 'rgba(255,240,210,1)'], [0.35, 'rgba(255,225,170,.35)'], [1, 'rgba(255,220,160,0)']]);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(0, 0.004, 0.2);
    this.scene.add(pool);
    const shaftTex = radialTexture([[0, 'rgba(255,240,215,.55)'], [1, 'rgba(255,240,215,0)']], true);
    const shaft = new THREE.Mesh(new THREE.ConeGeometry(1.7, 5.2, 40, 1, true), new THREE.MeshBasicMaterial({ map: shaftTex, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    shaft.position.set(0, 2.6, 0.1);
    this.scene.add(shaft);
    // The arena beyond the ropes: out-of-focus crowd and arena lights (soft bokeh discs at depth).
    const bokeh = radialTexture([[0, 'rgba(255,255,255,1)'], [0.55, 'rgba(255,255,255,.55)'], [1, 'rgba(255,255,255,0)']]);
    const rnd = mulberry(7);
    const cols = [0xffe2a8, 0xffd400, 0xfff4e0, 0x9fc4ff, 0xff7a59];
    for (let i = 0; i < 70; i++) {
      const m = new THREE.SpriteMaterial({ map: bokeh, color: cols[Math.floor(rnd() * cols.length)], transparent: true, opacity: 0.1 + rnd() * 0.35, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      const b = new THREE.Sprite(m);
      const z = -5 - rnd() * 6, x = (rnd() - 0.5) * 16, y = 0.6 + rnd() * 4.2;
      b.position.set(x, y, z);
      b.scale.setScalar(0.25 + rnd() * 0.7);
      this.scene.add(b);
    }
    // a big soft glow high up behind him (the arena's lighting rig)
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffc46b, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    halo.position.set(0, 3.4, -7); halo.scale.set(12, 6, 1);
    this.scene.add(halo);
  }

  /** Screen position and radius (CSS px) of a hand's mitt (0 = figure's left hand). */
  handScreen(i: number, w: number, h: number): { x: number; y: number; r: number } {
    const m = this.hands[i].mitt;
    const p = m.getWorldPosition(new THREE.Vector3());
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(0.12);
    const a = p.clone().project(this.camera), b = p.clone().add(right).project(this.camera);
    const x = (a.x * 0.5 + 0.5) * w, y = (-a.y * 0.5 + 0.5) * h;
    return { x, y, r: Math.abs((b.x - a.x) * 0.5 * w) };
  }

  /** Render resolution multiplier (capped at the screen's). */
  setDetail(pixelRatio: number) {
    const pr = Math.min(pixelRatio, window.devicePixelRatio || 1);
    if (Math.abs(this.renderer.getPixelRatio() - pr) < 0.01) return;
    this.renderer.setPixelRatio(pr);
    const s = this.renderer.getSize(new THREE.Vector2());
    this.renderer.setSize(s.x, s.y, false);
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
  }

  setPose(p0: Pose, hands0: { left: HandStyle; right: HandStyle } = { left: { kind: 'glove' }, right: { kind: 'glove' } }, highlight0: Set<number> = new Set(), visorColor?: number, chestGlow = 0.5) {
    // Mirror view: swap sides and flip x (a true mirror image, like your own front camera).
    let p = p0, hands = hands0, highlight = highlight0;
    if (this.mirror) {
      p = {};
      for (const [k, q] of Object.entries(p0)) p[mirrorIdx(+k)] = { x: -q.x, y: q.y, z: q.z };
      hands = { left: hands0.right, right: hands0.left };
      highlight = new Set([...highlight0].map(mirrorIdx));
    }
    const P = (i: number) => toV(p[i] ?? p[LM.nose]);
    this.points = [];
    for (let i = 0; i < 33; i++) this.points.push(P(i));
    const hi = (i: number) => highlight.has(i);

    for (const s of this.segs) {
      const A = P(s.a), B = P(s.b);
      placeCylinder(s.mesh, A, B, s.mesh.userData.r);
      s.mesh.material = hi(s.a) && hi(s.b) ? this.hiMat : this.bodyMat;
    }
    for (const [j, o] of this.joints) {
      const q = P(j);
      o.mesh.position.copy(q);
      const r = j === LM.leftShoulder || j === LM.rightShoulder ? 0.075 : j === LM.leftHip || j === LM.rightHip ? 0.08 : 0.055;
      o.mesh.scale.setScalar(hi(j) ? r * 1.5 : r);
      o.mesh.material = hi(j) ? this.hiMat : this.torsoMat;
      o.mesh.visible = !this.rig && !this.loading && !(j === LM.leftWrist || j === LM.rightWrist);
    }
    // torso: box spanning shoulders → hips
    const ls = P(LM.leftShoulder), rs = P(LM.rightShoulder), lh = P(LM.leftHip), rh = P(LM.rightHip);
    const sm = ls.clone().add(rs).multiplyScalar(0.5), hm = lh.clone().add(rh).multiplyScalar(0.5);
    const xAxis = ls.clone().sub(rs);
    const sw = xAxis.length();
    xAxis.normalize();
    const yAxis = sm.clone().sub(hm);
    const tl = yAxis.length();
    yAxis.normalize();
    const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
    const yFix = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
    const basis = new THREE.Matrix4().makeBasis(xAxis, yFix, zAxis);
    const torsoMid = sm.clone().lerp(hm, 0.42);
    this.torso.position.copy(torsoMid);
    this.torso.quaternion.setFromRotationMatrix(basis);
    this.torso.scale.set(sw * 1.05, tl * 0.88, 0.2);
    this.torso.material = hi(LM.leftShoulder) && hi(LM.rightShoulder) ? this.hiMat : this.torsoMat;
    this.chestCore.position.copy(sm.clone().lerp(hm, 0.3).add(zAxis.clone().multiplyScalar(0.1)));
    this.chestCore.scale.setScalar(0.035 + 0.015 * chestGlow);
    this.chestMat.emissiveIntensity = 0.3 + chestGlow;
    this.pelvis.position.copy(hm);
    this.pelvis.quaternion.setFromRotationMatrix(basis);
    this.pelvis.scale.set(lh.distanceTo(rh) + 0.12, 0.14, 0.18);
    this.pelvis.material = hi(LM.leftHip) && hi(LM.rightHip) ? this.hiMat : this.torsoMat;
    // head
    const earMid = P(LM.leftEar).add(P(LM.rightEar)).multiplyScalar(0.5);
    const nose = P(LM.nose);
    const headC = earMid.clone().lerp(nose, 0.25).add(new THREE.Vector3(0, 0.02, 0));
    placeCylinder(this.neck, sm.clone().add(new THREE.Vector3(0, 0.02, 0)), headC, 0.045);
    this.head.position.copy(headC);
    const fwd = nose.clone().sub(earMid); fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1); fwd.normalize();
    this.head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), fwd);
    (this.head.children[0] as THREE.Mesh).material = hi(LM.nose) ? this.hiMat : this.torsoMat;
    if (visorColor !== undefined) { this.visorMat.color.setHex(visorColor); this.visorMat.emissive.setHex(visorColor); }

    if (this.rig) this.rig.apply(this.points);
    // highlight markers (glowing spheres on the joints that matter)
    const hl = [...highlight].slice(0, this.markers.length);
    this.markers.forEach((m, k) => {
      const j = hl[k];
      m.visible = j !== undefined;
      if (j === undefined) return;
      m.position.copy(this.points[j]);
      m.scale.setScalar(j === LM.nose ? 0.15 : 0.085);
    });
    this.markerMat.opacity = 0.35 + 0.25 * Math.sin(performance.now() / 160);

    // hands
    const sides: ['left' | 'right', number, number][] = [['left', LM.leftWrist, LM.leftElbow], ['right', LM.rightWrist, LM.rightElbow]];
    sides.forEach(([name, w, e], i) => {
      const st = hands[name];
      const h = this.hands[i];
      let W = P(w), E = P(e);
      if (this.rig) { const s = name === 'left' ? 'Left' : 'Right'; W = this.rig.pos(`${s}Hand`); E = this.rig.pos(`${s}ForeArm`); }
      const dir = W.clone().sub(E).normalize();
      const at = W.clone().add(dir.clone().multiplyScalar(this.rig ? 0.075 : 0.05));
      const rigGloves = !!this.rig?.hasGloves;
      this.rig?.setGlove(name === 'left' ? 'L' : 'R', st.kind === 'glove', st.color ?? 0xc8102e, hi(w) ? 1 : 0);
      h.glove.visible = !this.loading && st.kind === 'glove' && !rigGloves;
      h.mitt.visible = !this.loading && st.kind === 'mitt';
      if (st.kind === 'glove') {
        h.glove.position.copy(at);
        h.glove.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
        h.gloveMat.color.setHex(st.color ?? 0xe02424);
        h.gloveMat.emissive.setHex(hi(w) ? 0x664400 : 0x000000);
      } else {
        const n = st.normal ? new THREE.Vector3(st.normal.x, -st.normal.y, -st.normal.z).normalize() : new THREE.Vector3(0, 0, 1);
        // the hand sits inside the mitt, behind its face
        h.mitt.position.copy(this.rig ? W.clone().add(dir.clone().multiplyScalar(0.04)).add(n.clone().multiplyScalar(0.03)) : at);
        h.mitt.scale.setScalar(this.rig ? 0.88 : 1);
        h.mitt.quaternion.setFromUnitVectors(Y_UP, n);
        h.mittFace.color.setHex(st.color ?? 0xdedede);
        h.mittFace.emissive.setHex(st.color ?? 0xffd400);
        h.mittFace.emissiveIntensity = st.glow ?? 0;
      }
    });
  }

  /** Screen position (CSS px) of a landmark of the last pose. */
  project(i: number, w: number, h: number, offset?: Vec3): { x: number; y: number } {
    const v = this.points[i].clone();
    if (offset) v.add(new THREE.Vector3(offset.x, -offset.y, -offset.z));
    v.applyMatrix4(this.root.matrixWorld);
    v.project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
  }

  render() { this.renderer.render(this.scene, this.camera); }

  dispose() {
    this.renderer.dispose();
    this.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
  }
}

function placeCylinder(mesh: THREE.Mesh, A: THREE.Vector3, B: THREE.Vector3, r: number) {
  const d = B.clone().sub(A);
  const len = d.length();
  mesh.position.copy(A).add(B).multiplyScalar(0.5);
  if (len > 1e-6) mesh.quaternion.setFromUnitVectors(Y_UP, d.normalize());
  mesh.scale.set(r, Math.max(0.001, len), r);
}

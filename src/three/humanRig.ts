// Drives the rigged fighter (public/models/boxer.glb, built by scripts/blender/build_boxer.py)
// from a 33-point landmark pose. No animation clips: the same poses that test the engine move him.
//
// The solver works in "deltas": the world rotation that takes each bone from its rest pose to where
// it should be. Hips, spine and head come from body frames; arms and legs are two-bone IK with the
// model's own limb lengths, so hands land where the pose says and feet stay planted. The elbow and
// knee hinge always lies in the real bend plane, and arm twist is spread over helper bones the way
// the radius turns over the ulna. Nothing here allocates per frame.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LM } from '../engine/landmarks';
import { kitRoughness, kitTexture, mittFaceTextures, type KitColors } from './textures';

type V = THREE.Vector3;
type Q = THREE.Quaternion;

export interface Kit {
  skin: number; shorts: number; trim: number; boots: number; headgear: number | null;
  /** which of the two men this is: face, hair, beard and skin texture */
  look?: 'boxer' | 'partner' | 'rival';
  glove?: number;
}
export const KITS: Record<'boxer' | 'partner', Kit> = {
  boxer: { skin: 0xffffff, shorts: 0xa30f22, trim: 0xf0ede6, boots: 0x1a1a1f, headgear: null, look: 'boxer', glove: 0xb5121f },
  partner: { skin: 0xffffff, shorts: 0x15151a, trim: 0xffd400, boots: 0x1a1a1f, headgear: null, look: 'partner', glove: 0x1a1a1f },
};

const cache = new Map<string, Promise<THREE.Group>>();
function loadModel(url: string) {
  if (!cache.has(url)) {
    const p = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url).then((g) => g.scene as THREE.Group);
    p.catch(() => cache.delete(url)); // let a later screen try again
    cache.set(url, p);
  }
  return cache.get(url)!;
}

/** A lighter triangle list over the same vertices, and an even lighter one for the shadow. Scenes with two men use it. */
interface Lite { geometry: THREE.BufferGeometry; seen: number; shadow: number }
const lites = new Map<string, Promise<Map<string, Lite>>>();
function loadLite(url: string) {
  if (!lites.has(url)) lites.set(url, (async () => {
    const out = new Map<string, Lite>();
    try {
      const [model, r] = await Promise.all([loadModel(url), fetch(url.replace(/\.glb$/, '_lod.bin'))]);
      if (!r.ok) throw new Error(String(r.status));
      await MeshoptDecoder.ready;
      const b = await r.arrayBuffer(), n = new DataView(b).getUint32(0, true);
      const heads: { mesh: string; verts: number; full: number; lists: { count: number; at: number; bytes: number }[] }[] = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
      model.traverse((o) => {
        const m = o as THREE.SkinnedMesh, h = heads.find((x) => m.isMesh && (m.name === x.mesh || m.parent?.name === x.mesh)), g = m.geometry;
        if (!h || g.attributes.position.count !== h.verts || g.index?.count !== h.full) return; // made for another model: keep the full one
        const idx = new Uint16Array(h.lists[0].count + h.lists[1].count);
        h.lists.forEach((l, i) => { const t = new Uint8Array(l.count * 2); (MeshoptDecoder as unknown as { decodeIndexBuffer(t: Uint8Array, n: number, size: number, s: Uint8Array): void }).decodeIndexBuffer(t, l.count, 2, new Uint8Array(b, 4 + n + l.at, l.bytes)); idx.set(new Uint16Array(t.buffer), i ? h.lists[0].count : 0); });
        out.set(h.mesh, { geometry: share(g, idx), seen: h.lists[0].count, shadow: h.lists[1].count });
      });
    } catch (e) { console.warn('light model not available, using the full one', e); lites.delete(url); }
    return out;
  })());
  return lites.get(url)!;
}
/** Another geometry on the same vertex buffers. */
function share(g: THREE.BufferGeometry, index?: Uint16Array): THREE.BufferGeometry {
  const s = new THREE.BufferGeometry();
  for (const k in g.attributes) s.setAttribute(k, g.attributes[k]);
  Object.assign(s.morphAttributes, g.morphAttributes); s.morphTargetsRelative = g.morphTargetsRelative;
  s.setIndex(index ? new THREE.BufferAttribute(index, 1) : g.index); s.boundingBox = g.boundingBox; s.boundingSphere = g.boundingSphere;
  return s;
}

/** How a hand is held. Directions in three coordinates. */
export interface HandPose {
  mitt: boolean;
  /** palm direction (gloves), or the way the mitt faces */
  palm: V;
  /** gloves: pull the middle of the glove towards this point (rig space) by weight 0..1 */
  reach?: V; pull?: number;
  /** gloves: offset added to where the pose puts the hand (rig space) */
  shift?: V;
}

interface Joint { name: string; bone: THREE.Object3D; parent: Joint | null; restP: V; restQ: Q; parentRestInv: Q; d: Q; p: V }

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// scratch
const m4 = new THREE.Matrix4();
const t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), t3 = new THREE.Vector3(), t4 = new THREE.Vector3(), t5 = new THREE.Vector3(), t6 = new THREE.Vector3();
const fa = new THREE.Vector3(), fb = new THREE.Vector3(), fc = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), q4 = new THREE.Quaternion();

/** Orientation whose y axis is `main` and whose x axis is as close as possible to `side`. */
function frameQ(out: Q, main: V, side: V): Q {
  fb.copy(main).normalize();
  fa.copy(side).addScaledVector(fb, -side.dot(fb));
  if (fa.lengthSq() < 1e-8) { fa.copy(Math.abs(fb.x) < 0.9 ? X : Z); fa.addScaledVector(fb, -fa.dot(fb)); }
  fa.normalize();
  fc.crossVectors(fa, fb);
  return out.setFromRotationMatrix(m4.makeBasis(fa, fb, fc));
}
/** Orientation whose x axis is `main` and whose y axis is as close as possible to `up`. */
function frameX(out: Q, main: V, up: V): Q {
  fa.copy(main).normalize();
  fb.copy(up).addScaledVector(fa, -up.dot(fa));
  if (fb.lengthSq() < 1e-8) fb.copy(Y);
  fb.normalize();
  fc.crossVectors(fa, fb);
  return out.setFromRotationMatrix(m4.makeBasis(fa, fb, fc));
}

interface Arm {
  side: 1 | -1; clav: Joint; up: Joint; up1: Joint; up2: Joint; fore: Joint; fore1: Joint; fore2: Joint; hand: Joint;
  l1: number; l2: number; u0: V; f0: V; palm0: V; upRestInv: Q; foreRestInv: Q; handRestInv: Q; lm: [number, number, number];
  clavDir: V; pole: V; lastFore: V;
}
interface Leg {
  side: 1 | -1; up: Joint; low: Joint; foot: Joint; toe: Joint; l1: number; l2: number; upRestInv: Q; lowRestInv: Q; restYaw: number;
  ballToAnkle: V; ballH: number; lm: [number, number, number, number, number]; ankle: V; yaw: Q; pitch: Q; lift: number;
}

export class HumanRig {
  object = new THREE.Group();
  private joints: Joint[] = [];
  private by = new Map<string, Joint>();
  private hipsParentInv = new THREE.Matrix4();
  private hipsParentQInv = new THREE.Quaternion();
  private arms: Arm[] = []; private legs: Leg[] = [];
  private hipMid0 = new THREE.Vector3(); private shMid0 = new THREE.Vector3(); private earMid0 = new THREE.Vector3(); private shHalf = 0.2;
  private eyeMid0 = new THREE.Vector3();
  private meshes: Record<string, THREE.SkinnedMesh> = {};
  private mats: THREE.Material[] = []; private texs: THREE.Texture[] = [];
  private faceMat: Record<'L' | 'R', THREE.MeshStandardMaterial>;
  private gloveMat: Record<'L' | 'R', THREE.MeshStandardMaterial>;
  private morphs: { mesh: THREE.SkinnedMesh; blink: number; effort: number }[] = [];
  /** seconds; drives breathing, blinking and small eye movements */
  private life = { t: 0, blinkAt: 1.4, blink: 0, saccadeAt: 0, sx: 0, sy: 0 };
  /** 0..1: brows down, jaw set (while swinging or taking a hit) */
  effort = 0;
  /** how much of it shows at rest: the pad holder looks at you with intent */
  private calm = 0.02;
  /** how far the upper lids rest over the eyes */
  lid = 0.11;
  /** 0..1 how hard he is breathing */
  exertion = 0.35;
  /** point he looks at (three coordinates), and how much the head follows it */
  gaze = new THREE.Vector3(0, 1.55, 4); gazeHead = 0;
  /** where each foot stands (ball of the foot), for contact shadows */
  feet: [V, V] = [new THREE.Vector3(), new THREE.Vector3()];
  /** centre of each mitt face / knuckles of each glove [left, right] */
  fists: [V, V] = [new THREE.Vector3(), new THREE.Vector3()];
  readonly hasGloves = true;
  private gloveFade = { value: 0 };
  private hot = { hotA: { value: new THREE.Vector3() }, hotB: { value: new THREE.Vector3() }, hotC: { value: new THREE.Vector3() }, hotR: { value: 0.1 }, hotCol: { value: new THREE.Color(0) }, nearFade: { value: 0 }, foreArm: { value: new THREE.Vector2(0.4, 0.6) } };

  /** lite: about a third of the triangles, for scenes with more than one man */
  static async create(url: string, kit: Kit = KITS.boxer, lite = false): Promise<HumanRig> {
    const [model, light] = await Promise.all([loadModel(url), lite ? loadLite(url) : null]);
    return new HumanRig(cloneSkinned(model) as THREE.Group, kit, light);
  }

  private constructor(model: THREE.Group, kit: Kit, light: Map<string, Lite> | null) {
    const root = this.object;
    root.add(model);
    root.updateMatrixWorld(true);
    const bones = new Map<string, THREE.Object3D>();
    model.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(o.name.replace(/^mixamorig[:_]?/, ''), o); });
    // 1.78 m tall, standing on the floor
    const top = new THREE.Vector3();
    const wp = (n: string) => bones.get(n)!.getWorldPosition(new THREE.Vector3());
    const soles = wp('LeftToeBase').y;
    top.copy(wp('Head'));
    const k = 1.78 / ((top.y - soles) / 0.893);
    model.scale.multiplyScalar(k);
    root.updateMatrixWorld(true);
    model.position.y -= wp('LeftToeBase').y - 0.034 * k;
    root.updateMatrixWorld(true);

    const chain: [string, string | null][] = [['Hips', null], ['Spine', 'Hips'], ['Spine1', 'Spine'], ['Spine2', 'Spine1'], ['Neck', 'Spine2'], ['Head', 'Neck'], ['LeftEye', 'Head'], ['RightEye', 'Head']];
    for (const s of ['Left', 'Right']) {
      chain.push([`${s}Shoulder`, 'Spine2'], [`${s}Arm`, `${s}Shoulder`], [`${s}ArmTwist1`, `${s}Arm`], [`${s}ArmTwist2`, `${s}Arm`],
        [`${s}ForeArm`, `${s}Arm`], [`${s}ForeArmTwist1`, `${s}ForeArm`], [`${s}ForeArmTwist2`, `${s}ForeArm`], [`${s}Hand`, `${s}ForeArm`],
        [`${s}UpLeg`, 'Hips'], [`${s}Leg`, `${s}UpLeg`], [`${s}Foot`, `${s}Leg`], [`${s}ToeBase`, `${s}Foot`]);
    }
    for (const [n, p] of chain) {
      const bone = bones.get(n);
      if (!bone) throw new Error(`bone ${n} missing`);
      const parent = p ? this.by.get(p)! : null;
      const j: Joint = { name: n, bone, parent, restP: wp(n), restQ: bone.getWorldQuaternion(new THREE.Quaternion()), parentRestInv: new THREE.Quaternion(), d: new THREE.Quaternion(), p: wp(n) };
      bone.parent!.getWorldQuaternion(j.parentRestInv).invert();
      this.joints.push(j); this.by.set(n, j);
    }
    const J = (n: string) => this.by.get(n)!;
    const hp = J('Hips').bone.parent!;
    this.hipsParentInv.copy(hp.matrixWorld).invert();
    hp.getWorldQuaternion(this.hipsParentQInv).invert();
    this.hipMid0.copy(J('LeftUpLeg').restP).add(J('RightUpLeg').restP).multiplyScalar(0.5);
    this.shMid0.copy(J('LeftArm').restP).add(J('RightArm').restP).multiplyScalar(0.5);
    this.shHalf = J('LeftArm').restP.distanceTo(J('RightArm').restP) / 2;
    this.eyeMid0.copy(J('LeftEye').restP).add(J('RightEye').restP).multiplyScalar(0.5);
    this.earMid0.set(0, this.eyeMid0.y - 0.012, J('Head').restP.z + 0.012);

    for (const side of [1, -1] as const) {
      const s = side > 0 ? 'Left' : 'Right';
      const up = J(`${s}Arm`), fore = J(`${s}ForeArm`), hand = J(`${s}Hand`);
      const u0 = fore.restP.clone().sub(up.restP), f0 = hand.restP.clone().sub(fore.restP);
      const l1 = u0.length(), l2 = f0.length();
      u0.normalize(); f0.normalize();
      const n0 = new THREE.Vector3().crossVectors(u0, f0).normalize();
      const palm0 = wp(`${s}Palm`).sub(hand.restP).normalize();
      palm0.addScaledVector(f0, -palm0.dot(f0)).normalize();
      const inv = (a: V, b: V) => frameQ(new THREE.Quaternion(), a, b).invert();
      const L = side > 0;
      this.arms.push({
        side, clav: J(`${s}Shoulder`), up, up1: J(`${s}ArmTwist1`), up2: J(`${s}ArmTwist2`), fore, fore1: J(`${s}ForeArmTwist1`), fore2: J(`${s}ForeArmTwist2`), hand,
        l1, l2, u0, f0, palm0, upRestInv: inv(u0, n0), foreRestInv: inv(f0, n0), handRestInv: inv(f0, palm0),
        lm: L ? [LM.leftShoulder, LM.leftElbow, LM.leftWrist] : [LM.rightShoulder, LM.rightElbow, LM.rightWrist],
        clavDir: up.restP.clone().sub(J(`${s}Shoulder`).restP).normalize(), pole: new THREE.Vector3(), lastFore: f0.clone(),
      });
      const ul = J(`${s}UpLeg`), ll = J(`${s}Leg`), ft = J(`${s}Foot`), toe = J(`${s}ToeBase`);
      const th = ll.restP.clone().sub(ul.restP), sh = ft.restP.clone().sub(ll.restP), ftd = toe.restP.clone().sub(ft.restP);
      this.legs.push({
        side, up: ul, low: ll, foot: ft, toe, l1: th.length(), l2: sh.length(), upRestInv: inv(th.normalize(), X), lowRestInv: inv(sh.normalize(), X),
        restYaw: Math.atan2(ftd.x, ftd.z), ballToAnkle: ft.restP.clone().sub(toe.restP), ballH: toe.restP.y,
        lm: L ? [LM.leftHip, LM.leftKnee, LM.leftAnkle, LM.leftHeel, LM.leftFoot] : [LM.rightHip, LM.rightKnee, LM.rightAnkle, LM.rightHeel, LM.rightFoot],
        ankle: new THREE.Vector3(), yaw: new THREE.Quaternion(), pitch: new THREE.Quaternion(), lift: 0,
      });
    }

    // --- materials ---
    const rival = kit.look === 'rival', partner = kit.look === 'partner' || rival;
    const keep = <T extends THREE.Material>(m: T) => { this.mats.push(m); return m; };
    const tex = <T extends THREE.Texture>(t: T) => { this.texs.push(t); return t; };
    const all: THREE.Mesh[] = [];
    model.traverse((o) => { if ((o as THREE.Mesh).isMesh) all.push(o as THREE.Mesh); });
    const named = (n: string) => all.find((m) => m.name === n || m.parent?.name === n) as THREE.SkinnedMesh | undefined;
    for (const n of ['body', 'eyes', 'brows', 'lashes', 'kit', 'glove_L', 'glove_R', 'mitt_L', 'mitt_R', 'mittface_L', 'mittface_R']) {
      const m = named(n);
      if (!m) throw new Error(`mesh ${n} missing`);
      m.frustumCulled = false;
      this.meshes[n] = m;
      const l = light?.get(n); if (!l) continue;
      m.geometry = l.geometry;
      m.onBeforeRender = () => l.geometry.setDrawRange(0, l.seen);
      m.onBeforeShadow = () => l.geometry.setDrawRange(l.seen, l.shadow);
    }
    const ref = named('skin_partner');
    const partnerMap = (ref?.material as THREE.MeshStandardMaterial | undefined)?.map ?? null;
    ref?.removeFromParent();
    const src = (n: string) => this.meshes[n].material as THREE.MeshStandardMaterial;

    const bodySrc = src('body');
    const skin = keep(new THREE.MeshStandardMaterial({
      map: partner && partnerMap ? partnerMap : bodySrc.map, color: kit.skin, normalMap: bodySrc.normalMap, normalScale: new THREE.Vector2(1, 1),
      roughnessMap: bodySrc.roughnessMap, aoMap: bodySrc.roughnessMap, roughness: 1, metalness: 0, envMapIntensity: 0.9,
    }));
    // The model ships its own tangents, so the green channel is used as baked. Without them three derives
    // tangents in a flipped v, and normalScale.y would have to be negative.
    if (skin.map) skin.map.anisotropy = 4;
    softSkin(skin, this.hot);
    if (partner) this.calm = 0.2;
    if (rival) { this.lid = 0.26; skin.defines = { ...skin.defines, RIVAL: '' }; }
    this.restAttribute(this.meshes.body);
    { const e = this.by.get('LeftForeArm')?.restP, h = this.by.get('LeftHand')?.restP; if (e && h) this.hot.foreArm.value.set(Math.abs(e.x), Math.abs(h.x)); }
    this.by.get('Head')!.bone.scale.set(rival ? 1.01 : 1.05, rival ? 0.975 : 0.955, 1.02); // the scan's head is long and narrow from the front
    this.meshes.body.material = skin;
    const colors: KitColors = {
      shorts: kit.shorts, trim: kit.trim, boots: kit.boots, bootTrim: kit.trim, sole: 0xd8d2c4, lace: 0xe9e5da, glove: kit.glove ?? 0xb5121f, gloveTrim: 0xeeeae0,
      mittBack: 0x1b1b1f, mittTrim: 0xe8b800, strap: 0x2b2b31, text: partner ? 0x15151a : 0xa30f22, band: kit.trim,
    };
    const atlas = tex(kitTexture(colors)), rough = tex(kitRoughness());
    const kitMat = keep(new THREE.MeshStandardMaterial({ map: atlas, roughnessMap: rough, roughness: 1, vertexColors: true, side: THREE.DoubleSide }));
    this.meshes.kit.material = kitMat;
    const hard = keep(new THREE.MeshStandardMaterial({ map: atlas, roughnessMap: rough, roughness: 1, vertexColors: true }));
    this.meshes.mitt_L.material = this.meshes.mitt_R.material = hard;
    this.gloveMat = { L: keep(hard.clone()), R: keep(hard.clone()) };
    for (const g of [this.gloveMat.L, this.gloveMat.R]) g.onBeforeCompile = (sh) => { sh.uniforms.nearFade = this.gloveFade; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float nearFade;').replace('#include <map_fragment>', `${NEAR}\n#include <map_fragment>`); };
    this.meshes.glove_L.material = this.gloveMat.L; this.meshes.glove_R.material = this.gloveMat.R;
    const mf = mittFaceTextures();
    tex(mf.map); tex(mf.bump); tex(mf.glow);
    const face = new THREE.MeshStandardMaterial({ map: mf.map, bumpMap: mf.bump, bumpScale: 1.4, roughness: 0.5, emissive: 0x000000, emissiveMap: mf.glow });
    this.faceMat = { L: keep(face), R: keep(face.clone()) };
    this.meshes.mittface_L.material = this.faceMat.L; this.meshes.mittface_R.material = this.faceMat.R;
    const eye = keep(new THREE.MeshStandardMaterial({ map: src('eyes').map, roughness: 0.06, metalness: 0, color: 0xc9c4bf, envMapIntensity: 1.6 }));
    this.meshes.eyes.material = eye;
    for (const n of ['brows', 'lashes']) {
      this.meshes[n].material = keep(new THREE.MeshStandardMaterial({ map: src(n).map, color: rival ? 0x2c211a : 0x1a1512, roughness: 0.9, alphaTest: n === 'brows' ? 0.35 : 0.4, side: THREE.DoubleSide, alphaToCoverage: true }));
    }
    for (const [n, m] of Object.entries(this.meshes)) { m.castShadow = !/eyes|brows|lashes|mitt/.test(n); m.receiveShadow = !/brows|lashes|mitt/.test(n); } // the pads stay clean, and cast no blobs over the muscles
    // face morphs: the pad holder's different features are folded in once; blink and effort stay live
    for (const n of ['body', 'brows', 'lashes', 'eyes']) {
      const m = this.meshes[n], dict = m.morphTargetDictionary;
      if (!dict || !m.morphTargetInfluences) continue;
      if (dict.partner !== undefined) m.morphTargetInfluences[dict.partner] = rival ? 1.12 : partner ? 1 : 0;
      this.morphs.push({ mesh: m, blink: dict.blink ?? -1, effort: dict.effort ?? -1 });
    }
  }

  /** Show a glove or a mitt on a hand, tinted (mitt face) and glowing. */
  setHand(side: 'L' | 'R', mitt: boolean, color: number | undefined, glow: number) {
    this.meshes[`glove_${side}`].visible = !mitt;
    this.meshes[`mitt_${side}`].visible = this.meshes[`mittface_${side}`].visible = mitt;
    if (mitt) {
      const f = this.faceMat[side], c = color ?? 0xdedede;
      f.color.setHex(c);
      f.emissive.setHex(c);
      f.emissiveIntensity = glow;
    } else {
      const g = this.gloveMat[side];
      g.emissive.setHex(0xffb400);
      g.emissiveIntensity = glow * 0.35;
    }
  }

  /** Arms and gloves dissolve when they hang closer to the camera than this (m); 0 = never. */
  fadeNear(skin: number, glove: number) { this.hot.nearFade.value = skin; this.gloveFade.value = glove; }

  /** Every vertex' place at rest, measured from between the eyes: stubble, pores, hair and beard are drawn from it. Worked out once per model. */
  private restAttribute(m: THREE.SkinnedMesh) {
    if (m.geometry.attributes.atRest) return;
    const g = m.geometry, n = g.attributes.position.count, out = new Float32Array(n * 3), p = new THREE.Vector3();
    m.updateMatrixWorld(true); m.skeleton.update();
    for (let i = 0; i < n; i++) { p.fromBufferAttribute(m.geometry.attributes.position as THREE.BufferAttribute, i); m.applyBoneTransform(i, p); p.applyMatrix4(m.matrixWorld).sub(this.eyeMid0); out.set([p.x, p.y, p.z], i * 3); }
    g.setAttribute('atRest', new THREE.BufferAttribute(out, 3));
  }

  /** Light up the skin along a-b-c (rig space), e.g. the arm that made a mistake. */
  setHot(a: V, b: V, c: V, world: THREE.Matrix4, radius: number, amount: number, color: THREE.Color) {
    const h = this.hot; h.hotA.value.copy(a).applyMatrix4(world); h.hotB.value.copy(b).applyMatrix4(world); h.hotC.value.copy(c).applyMatrix4(world);
    h.hotR.value = radius; h.hotCol.value.copy(color).multiplyScalar(amount);
  }
  glowGlove(side: 'L' | 'R', color: THREE.Color, amount: number) { const g = this.gloveMat[side]; g.emissive.copy(color); g.emissiveIntensity = amount; }

  /** Where a counter lands: a point on the skin of the last solved pose (rig space). */
  spot(name: string, out: V): V {
    const left = name.endsWith('Left') ? 1 : name.endsWith('Right') ? -1 : 0;
    if (name.startsWith('body')) {
      const c = this.by.get('Spine2')!, h = this.by.get('Hips')!;
      out.set(left * 0.135, 0, left ? 0.075 : 0.135).applyQuaternion(c.d);
      return out.addScaledVector(c.p, 0.45).addScaledVector(h.p, 0.55);
    }
    const head = this.by.get('Head')!;
    if (name.startsWith('temple')) out.set(left * 0.072, 0.02, -0.035); else out.set(left * 0.047, -0.085, left ? -0.03 : 0.002);
    return out.add(this.eyeMid0).sub(head.restP).applyQuaternion(head.d).add(head.p);
  }

  /** Hide the head's small parts when the camera sits inside it. */
  showFace(on: boolean) { for (const n of ['eyes', 'brows', 'lashes']) this.meshes[n].visible = on; }

  /** World position of a joint of the last solved pose. Do not modify the result. */
  pos(n: string): V { return this.by.get(n)!.p; }

  private place(j: Joint) { // position follows the parent
    const p = j.parent!;
    j.p.copy(j.restP).sub(p.restP).applyQuaternion(p.d).add(p.p);
  }

  /** points: 33 landmarks in three coordinates (metres, floor at y = 0); dt in seconds. */
  apply(P: readonly V[], hands: readonly [HandPose, HandPose], dt = 0.016) {
    const life = this.life;
    life.t += dt;
    const J = this.by;
    const ls = P[LM.leftShoulder], rs = P[LM.rightShoulder], lh = P[LM.leftHip], rh = P[LM.rightHip];
    const hipMid = t1.copy(lh).add(rh).multiplyScalar(0.5);
    const shMid = kShMid.copy(ls).add(rs).multiplyScalar(0.5);
    const up = t3.copy(shMid).sub(hipMid).normalize();

    // --- hips ---
    const hips = J.get('Hips')!;
    t4.copy(lh).sub(rh);
    t5.copy(Y).lerp(up, 0.4);
    frameX(hips.d, t4, t5);
    // feet first: the hips may not be higher than the legs can reach
    for (const L of this.legs) this.foot(L, P);
    t5.copy(this.hipMid0).sub(hips.restP).applyQuaternion(hips.d); // hips bone -> hip centre
    hips.p.copy(hipMid); hips.p.y = hipMid.y * 1.035; hips.p.sub(t5);
    let drop = 0;
    for (const L of this.legs) {
      this.place(L.up);
      const R = (L.l1 + L.l2) * 0.988, dx = L.up.p.x - L.ankle.x, dz = L.up.p.z - L.ankle.z;
      const maxY = L.ankle.y + Math.sqrt(Math.max(0.04, R * R - dx * dx - dz * dz));
      drop = Math.max(drop, L.up.p.y - maxY);
    }
    hips.p.y -= drop;

    // --- spine and chest ---
    const chest = J.get('Spine2')!;
    t4.copy(ls).sub(rs); t4.y *= 0.45; // shrugs belong to the collar bones, not the ribs
    frameX(chest.d, t4, up);
    const rate = 0.23 + 0.22 * this.exertion;
    const br = Math.sin(life.t * rate * Math.PI * 2), breath = br * (0.6 + 0.4 * br) * (0.5 + this.exertion);
    q1.setFromAxisAngle(X, -0.014 * breath);
    chest.d.multiply(q1);
    const s0 = J.get('Spine')!, s1 = J.get('Spine1')!;
    s0.d.slerpQuaternions(hips.d, chest.d, 0.3); this.place(s0);
    s1.d.slerpQuaternions(hips.d, chest.d, 0.68); this.place(s1);
    this.place(chest);
    chest.bone.scale.set(1 + 0.006 * breath, 1, 1 + 0.016 * breath);

    // --- head ---
    const head = J.get('Head')!, neck = J.get('Neck')!;
    const ear = t4.copy(P[LM.leftEar]).add(P[LM.rightEar]).multiplyScalar(0.5);
    const fwd = t5.copy(P[LM.nose]).sub(ear); // the nose sits a little below the ears when level
    fwd.y += 0.02;
    fwd.normalize();
    this.place(neck);
    if (this.gazeHead > 0) {
      t6.copy(this.gaze).sub(neck.p).normalize();
      fwd.lerp(t6, this.gazeHead).normalize();
    }
    const tilt = t6.copy(ear).sub(shMid).normalize().lerp(Y, 0.35).normalize();
    // frame from (forward, up): x = up × forward
    fb.copy(tilt).addScaledVector(fwd, -tilt.dot(fwd)).normalize();
    fa.crossVectors(fb, fwd);
    q1.setFromRotationMatrix(m4.makeBasis(fa, fb, fwd));
    head.d.slerpQuaternions(chest.d, q1, 0.94);
    neck.d.slerpQuaternions(chest.d, head.d, 0.45);
    this.place(head);
    const earNow = t6.copy(this.earMid0).sub(head.restP).applyQuaternion(head.d).add(head.p);
    const headOff = kHeadOff.copy(earNow).sub(ear).clampLength(0, 0.2); // how far the model's head is from the pose's

    this.eyes(head);

    // --- arms ---
    const shNow = kShNow.copy(this.shMid0).sub(chest.restP).applyQuaternion(chest.d).add(chest.p);
    for (let i = 0; i < 2; i++) this.arm(this.arms[i], P, hands[i], chest, shNow, shMid, headOff, breath, i);

    // --- legs ---
    for (const L of this.legs) this.leg(L, P);

    this.face(dt);

    // --- write bone rotations ---
    for (const j of this.joints) {
      // world = d * restQ; local = parentWorld^-1 * world, with parentWorld = dp * parentRest
      const b = j.bone.quaternion;
      if (j.parent) b.copy(j.parent.d).invert().multiply(j.d).multiply(j.restQ).premultiply(j.parentRestInv);
      else {
        b.copy(j.d).multiply(j.restQ).premultiply(this.hipsParentQInv);
        j.bone.position.copy(j.p).applyMatrix4(this.hipsParentInv);
      }
    }
  }

  /** Where the foot stands: the ball of the foot is the anchor, the heel lifts around it. */
  private foot(L: Leg, P: readonly V[]) {
    const [, , , hi, ti] = L.lm;
    const heel = P[hi], toe = P[ti];
    const dx = toe.x - heel.x, dz = toe.z - heel.z;
    const yaw = Math.atan2(dx, dz) - L.restYaw;
    const heelH = Math.max(0, heel.y - 0.02), toeH = Math.max(0, toe.y);
    L.lift = Math.min(heelH, toeH);
    const pitch = Math.asin(clamp((heelH - L.lift) / 0.2, 0, 0.8));
    L.yaw.setFromAxisAngle(Y, yaw);
    // heel up = rotate about the foot's sideways axis
    t6.set(Math.cos(yaw + L.restYaw), 0, -Math.sin(yaw + L.restYaw));
    L.pitch.setFromAxisAngle(t6, pitch);
    const n = Math.hypot(dx, dz) || 1;
    const ball = this.feet[L.side > 0 ? 0 : 1];
    ball.set(toe.x - (dx / n) * 0.045, L.ballH + L.lift, toe.z - (dz / n) * 0.045);
    L.ankle.copy(L.ballToAnkle).applyQuaternion(L.yaw).applyQuaternion(L.pitch).add(ball);
  }

  private leg(L: Leg, P: readonly V[]) {
    const [hi, ki, ai] = L.lm;
    this.place(L.up);
    const d = t1.copy(L.ankle).sub(L.up.p);
    const dl = clamp(d.length(), Math.abs(L.l1 - L.l2) + 0.02, (L.l1 + L.l2) * 0.998);
    d.normalize();
    // the knee points where the pose's knee points, and always towards the toes
    const pole = t2.copy(P[ki]).sub(P[hi]);
    t3.copy(P[ai]).sub(P[hi]).normalize();
    pole.addScaledVector(t3, -pole.dot(t3)).multiplyScalar(3);
    t3.set(0, 0, 1).applyAxisAngle(Y, Math.atan2(P[L.lm[4]].x - P[L.lm[3]].x, P[L.lm[4]].z - P[L.lm[3]].z));
    pole.addScaledVector(t3, 0.5);
    pole.addScaledVector(d, -pole.dot(d)).normalize();
    const along = (L.l1 * L.l1 - L.l2 * L.l2 + dl * dl) / (2 * dl), h = Math.sqrt(Math.max(0, L.l1 * L.l1 - along * along));
    const u = t3.copy(d).multiplyScalar(along).addScaledVector(pole, h).normalize();
    const n = t4.crossVectors(pole, d).normalize();
    frameQ(L.up.d, u, n).multiply(L.upRestInv);
    this.place(L.low);
    t5.copy(L.up.p).addScaledVector(d, dl).sub(L.low.p).normalize();
    frameQ(L.low.d, t5, n).multiply(L.lowRestInv);
    this.place(L.foot);
    L.foot.d.copy(L.pitch).multiply(L.yaw);
    this.place(L.toe);
    L.toe.d.copy(L.yaw);
    if (L.lift > 0.004) L.toe.d.slerp(L.foot.d, 0.5);
  }

  private arm(A: Arm, P: readonly V[], hp: HandPose, chest: Joint, shNow: V, shMid: V, headOff: V, breath: number, i: number) {
    const S = P[A.lm[0]], E = P[A.lm[1]], W = P[A.lm[2]];
    const reachP = S.distanceTo(E) + E.distanceTo(W), ext = S.distanceTo(W) / Math.max(1e-3, reachP);
    // --- collar bone: aims at the pose's shoulder, plus a shrug as the arm rises or reaches ---
    this.place(A.clav);
    const reachOut = sstep(0.72, 1, ext);
    const want = t1.copy(S).sub(shMid);
    want.multiplyScalar(this.shHalf / 0.18).add(shNow);
    want.y += -0.010 + 0.004 * breath + 0.035 * sstep(-0.05, 0.16, E.y - S.y);
    t2.copy(W).sub(S).normalize();
    want.addScaledVector(t2, 0.030 * reachOut);
    want.sub(A.clav.p).normalize();
    t3.copy(A.clavDir).applyQuaternion(chest.d);
    q1.setFromUnitVectors(t3, want);
    const ang = 2 * Math.acos(clamp(Math.abs(q1.w), 0, 1)), lim = 0.5;
    if (ang > lim) q1.slerp(q2.identity(), 1 - lim / ang);
    A.clav.d.copy(q1).multiply(chest.d);
    // the shoulder blade does its share: it turns up under a raised arm and slides round for one across
    // the chest. Without it the whole bend sits in one spot and the muscles fold into each other.
    t2.copy(E).sub(S).normalize().applyQuaternion(q2.copy(chest.d).invert());
    const rise = sstep(0.05, 0.95, t2.y), across = sstep(-0.1, 0.75, -A.side * t2.x) * (1 - rise);
    A.clav.d.premultiply(q1.setFromAxisAngle(fa.copy(Z).applyQuaternion(chest.d), A.side * 0.45 * rise));
    A.clav.d.premultiply(q1.setFromAxisAngle(fa.copy(Y).applyQuaternion(chest.d), -A.side * 0.4 * across));
    // an arm that goes out and back pulls the shoulder back with it
    const back = sstep(0.1, 0.6, -t2.z) * sstep(0.2, 0.7, A.side * t2.x);
    A.clav.d.premultiply(q1.setFromAxisAngle(fa.copy(Y).applyQuaternion(chest.d), A.side * 0.4 * back));
    A.clav.d.premultiply(q1.setFromAxisAngle(fa.copy(Z).applyQuaternion(chest.d), -A.side * 0.25 * back));
    this.place(A.up);
    const sh = A.up.p;

    // --- where the hand goes: near the body relative to his head, reaching relative to his shoulder ---
    const reach = A.l1 + A.l2;
    const e = sstep(0.62, 0.92, ext);
    const T = t1.copy(W);
    t3.copy(sh).sub(S);
    t4.copy(headOff).lerp(t3, e);
    T.add(t4);
    const palm = t6.copy(hp.palm).normalize();
    const grip = fc2;
    if (hp.mitt) { // the landmark is where the pad is; put the wrist behind it
      this.mittGrip(grip, palm, t2.copy(W).sub(E).normalize());
      T.addScaledVector(grip, -0.052).addScaledVector(palm, -0.010);
    }
    const pull = !hp.mitt && hp.reach ? hp.pull ?? 0 : 0;
    const free = pull > 0 || (!hp.mitt && !!hp.shift && hp.shift.lengthSq() > 1e-10);
    if (free) { // natural length first, then towards the target
      t2.copy(T).sub(sh); const l0 = t2.length(), l1 = clamp(l0 + (ext * reach - l0) * e, 0.16, reach * 0.992);
      T.copy(sh).addScaledVector(t2, l1 / Math.max(1e-4, l0));
      if (hp.shift) T.add(hp.shift);
      if (pull > 0) T.lerp(t2.copy(A.lastFore).multiplyScalar(-0.1).add(hp.reach!), pull);
    }
    const d = t2.copy(T).sub(sh);
    let dl = d.length();
    d.multiplyScalar(1 / Math.max(1e-4, dl));
    if (!hp.mitt && !free) dl += (ext * reach - dl) * e;
    dl = clamp(dl, 0.16, reach * 0.992);

    // --- elbow ---
    const pole = t3.copy(E).sub(S);
    t4.copy(W).sub(S).normalize();
    pole.addScaledVector(t4, -pole.dot(t4)).multiplyScalar(4);
    pole.x += A.side * 0.12; pole.y -= 0.22; // when the arm is nearly straight: down and slightly out
    pole.addScaledVector(d, -pole.dot(d)).normalize();
    if (A.pole.lengthSq() > 0.5 && A.pole.dot(pole) > -0.5) pole.lerp(A.pole, 0.25).addScaledVector(d, -pole.dot(d)).normalize();
    A.pole.copy(pole);
    const along = (A.l1 * A.l1 - A.l2 * A.l2 + dl * dl) / (2 * dl), h = Math.sqrt(Math.max(0, A.l1 * A.l1 - along * along));
    const u = t4.copy(d).multiplyScalar(along).addScaledVector(pole, h).normalize();
    const n = t5.crossVectors(pole, d).normalize();
    // upper arm: the deltoid end follows the swing only, the elbow end carries the full twist
    q1.setFromUnitVectors(fa.copy(A.u0).applyQuaternion(A.clav.d), u);
    A.up.d.copy(q1).multiply(A.clav.d);
    frameQ(A.up2.d, u, n).multiply(A.upRestInv);
    if (u.y > 0.05) { // a raised arm turns in the shoulder too, not only between shoulder and elbow
      q2.copy(A.up2.d).multiply(q3.copy(A.up.d).invert());
      const twist = 2 * Math.atan2(fa.set(q2.x, q2.y, q2.z).dot(u) * Math.sign(q2.w || 1), Math.abs(q2.w));
      A.up.d.premultiply(q2.setFromAxisAngle(u, twist * 0.4 * sstep(0.05, 0.8, u.y)));
    }
    A.up1.d.slerpQuaternions(A.up.d, A.up2.d, 0.5);
    A.up1.p.copy(sh); A.up2.p.copy(sh);
    A.fore.p.copy(sh).addScaledVector(u, A.l1);
    const f = t4.copy(sh).addScaledVector(d, dl).sub(A.fore.p).normalize();
    A.lastFore.copy(f);
    frameQ(A.fore.d, f, n).multiply(A.foreRestInv);
    // --- hand: palm as asked for, within what a forearm can turn ---
    const pr = t3.copy(palm).addScaledVector(f, -palm.dot(f));
    const nat = fb2.copy(A.palm0).applyQuaternion(A.fore.d);
    if (pr.lengthSq() < 0.02) pr.copy(nat);
    pr.normalize();
    const sin = fa.crossVectors(nat, pr).dot(f), a = Math.atan2(sin, nat.dot(pr)), al = clamp(a, -1.75, 1.75);
    if (al !== a) pr.copy(nat).applyAxisAngle(f, al);
    frameQ(A.fore2.d, f, pr).multiply(A.handRestInv);
    A.fore1.d.slerpQuaternions(A.fore.d, A.fore2.d, 0.5);
    A.fore1.p.copy(A.fore.p); A.fore2.p.copy(A.fore.p);
    A.hand.p.copy(A.fore.p).addScaledVector(f, A.l2);
    if (hp.mitt) {
      this.mittGrip(grip, palm, f);
      frameQ(A.hand.d, grip, palm).multiply(A.handRestInv);
      // wrists bend about 70 degrees, no more
      q3.copy(A.fore2.d).invert().multiply(A.hand.d);
      const w = 2 * Math.acos(clamp(Math.abs(q3.w), 0, 1));
      if (w > 1.25) A.hand.d.slerpQuaternions(A.fore2.d, q4.copy(A.hand.d), 1.25 / w);
      this.fists[i].set(0, 0, 0).addScaledVector(grip.copy(A.f0).applyQuaternion(A.hand.d), 0.088).addScaledVector(nat.copy(A.palm0).applyQuaternion(A.hand.d), 0.034).add(A.hand.p);
    } else {
      A.hand.d.copy(A.fore2.d);
      this.fists[i].copy(A.hand.p).addScaledVector(f, 0.10);
    }
  }

  /** Fingers of a mitt hand: along the forearm as far as the pad's facing allows, otherwise up. */
  private mittGrip(out: V, normal: V, fore: V) {
    out.copy(fore).multiplyScalar(0.9);
    out.y += 0.55;
    out.addScaledVector(normal, -out.dot(normal)).normalize();
  }

  private eyes(head: Joint) {
    const life = this.life;
    if (life.t > life.saccadeAt) { // small darting movements; eyes are never perfectly still
      life.saccadeAt = life.t + 0.5 + Math.random() * 1.6;
      life.sx = (Math.random() - 0.5) * 0.05; life.sy = (Math.random() - 0.5) * 0.03;
    }
    for (const n of ['LeftEye', 'RightEye']) {
      const j = this.by.get(n)!;
      this.place(j);
      const look = fa.copy(this.gaze).sub(j.p).normalize().applyQuaternion(q1.copy(head.d).invert());
      const yaw = clamp(Math.atan2(look.x, look.z), -0.5, 0.5) + life.sx, pitch = clamp(Math.asin(clamp(look.y, -1, 1)), -0.35, 0.3) + life.sy;
      q1.setFromAxisAngle(Y, yaw); q2.setFromAxisAngle(X, -pitch);
      j.d.copy(head.d).multiply(q1).multiply(q2);
    }
  }

  private face(dt: number) {
    const L = this.life;
    if (L.t > L.blinkAt) { L.blink += dt / 0.075; if (L.blink >= 2) { L.blink = 0; L.blinkAt = L.t + (Math.random() < 0.15 ? 0.12 : 1.8 + Math.random() * 3.2); } }
    const b = L.blink <= 1 ? L.blink : 2 - L.blink;
    const eff = clamp(this.effort, 0, 1);
    for (const m of this.morphs) {
      const inf = m.mesh.morphTargetInfluences!;
      // upper lids rest slightly lowered: wide-open eyes look startled
      if (m.blink >= 0) inf[m.blink] = clamp(Math.max(this.lid + 0.12 * eff, b), 0, 1);
      if (m.effort >= 0) inf[m.effort] = this.calm + 0.75 * eff;
    }
  }

  dispose() {
    this.object.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.geometry.dispose(); m.skeleton?.dispose();
    });
    for (const m of this.mats) {
      for (const k of ['map', 'normalMap', 'roughnessMap'] as const) (m as THREE.MeshStandardMaterial)[k]?.dispose();
      m.dispose();
    }
    for (const t of this.texs) t.dispose();
  }
}
// inputs shared by both arms: never reuse these as scratch
const kShMid = new THREE.Vector3(), kHeadOff = new THREE.Vector3(), kShNow = new THREE.Vector3();
const fb2 = new THREE.Vector3(), fc2 = new THREE.Vector3();

/** Skin: light bleeds a little past the shadow edge (red furthest), and creases stay dark and warm
 * under direct light too. Costs a few instructions, not an extra pass. */
const NEAR = `if ( nearFade > 0.0 ) { // screen-door fade, cheaper than real transparency
	float far = smoothstep( nearFade * 0.75, nearFade, length( vViewPosition ) ), n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
	if ( n >= far ) discard;
}`;
function softSkin(mat: THREE.MeshStandardMaterial, hot: Record<string, THREE.IUniform>) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, hot);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHot;\nattribute vec3 atRest; varying vec3 vRest;').replace('#include <project_vertex>', 'vRest = atRest;\n#include <project_vertex>\nvHot = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vHot; uniform vec3 hotA, hotB, hotC, hotCol; uniform float hotR, nearFade; uniform vec2 foreArm;
varying vec3 vRest; float vStub = 0.0, vFace = 0.0, vPore = 0.0;
float hash3( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
float soft3( vec3 p ) { vec3 i = floor( p ), f = p - i; f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( hash3( i ), hash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 0 ) ), hash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
		mix( mix( hash3( i + vec3( 0, 0, 1 ) ), hash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 1 ) ), hash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z ); }
#ifdef RIVAL
float vRival = 0.0;
float grain( vec3 p ) { return fract( sin( dot( floor( p ), vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ); }
#endif
float hotSeg( vec3 a, vec3 b ) { vec3 d = b - a; return distance( vHot, a + d * clamp( dot( vHot - a, d ) / max( dot( d, d ), 1e-5 ), 0.0, 1.0 ) ); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
	if ( hotCol.r > 0.0 ) { // strongest towards the outline, so the muscles stay readable
		float q = 1.0 - smoothstep( hotR * 0.75, hotR * 1.5, min( hotSeg( hotA, hotB ), hotSeg( hotB, hotC ) ) ), rim = 1.0 - abs( dot( normalize( vViewPosition ), normal ) );
		totalEmissiveRadiance += hotCol * q * ( 0.10 + 1.5 * rim * rim );
	}`)
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment
        .replace('reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );', `vec3 wrap = vec3( 0.22, 0.08, 0.045 );
	vec3 softNL = clamp( ( dot( geometryNormal, directLight.direction ) + wrap ) / ( 1.0 + wrap ), 0.0, 1.0 );
	reflectedLight.directDiffuse += softNL * directLight.color * diffuseBRDF * ( 1.0 - F );`))
      .replace('#include <map_fragment>', `${NEAR}
#include <map_fragment>
	{ float cav = texture2D( aoMap, vAoMapUv ).r;
	diffuseColor.rgb *= mix( vec3( 1.0 ), pow( vec3( cav ), vec3( 0.75, 1.05, 1.15 ) ), 0.62 ); }
	{ // what keeps skin from looking like wax: uneven colour, redder nose, cheeks and ears, real lips, stubble, pores
		vec3 r = vRest; float x = abs( r.x ), m = soft3( r * 42.0 );
		diffuseColor.rgb *= mix( vec3( 0.90, 0.87, 0.86 ), vec3( 1.10, 1.11, 1.12 ), m );
		vFace = smoothstep( -0.150, -0.120, r.y ) * smoothstep( -0.12, -0.09, r.z );
		if ( vFace > 0.0 ) {
			float warm = 1.0 - smoothstep( 0.5, 1.2, length( vec3( ( x - 0.040 ) / 0.026, ( r.y + 0.040 ) / 0.022, 0.0 ) ) );
			warm = max( warm, 1.0 - smoothstep( 0.4, 1.2, length( vec2( x / 0.017, ( r.y + 0.038 ) / 0.016 ) ) ) ) * vFace;
			diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.16, 0.95, 0.92 ), warm );
			float lips = 1.0 - smoothstep( 0.7, 1.15, length( vec2( x / 0.027, ( r.y + 0.072 ) / 0.0125 ) ) );
			diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.18, 0.88, 0.88 ), lips * vFace );
			float fine = 1.0 - smoothstep( 0.0005, 0.0022, length( fwidth( r ) ) ); // gone before it can shimmer
			vPore = fine > 0.0 ? ( soft3( r * 950.0 ) - 0.5 ) * fine * ( 1.0 - lips ) : 0.0;
			#ifndef RIVAL
			float line = mix( -0.054, -0.012, smoothstep( -0.025, -0.075, r.z ) ) - 0.010 * smoothstep( 0.02, 0.045, x ) * smoothstep( -0.06, -0.01, r.z );
			vStub = smoothstep( 0.008, -0.012, r.y - line ) * smoothstep( -0.142, -0.112, r.y ) * smoothstep( -0.098, -0.080, r.z ) * ( 1.0 - lips );
			vStub *= 0.75 + 0.9 * vPore + 0.3 * ( m - 0.5 );
			diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.020, 0.017, 0.016 ), vStub * 0.5 );
			#endif
			diffuseColor.rgb *= 1.0 + 0.22 * vPore;
		}
	}
	#ifdef RIVAL
	{ // lighter skin, short dark hair, full beard
		vec3 r = vRest; float x = abs( r.x ), g = grain( r * 1400.0 ) * 0.5 + grain( r * 620.0 ) * 0.5;
		diffuseColor.rgb = pow( diffuseColor.rgb, vec3( 0.80, 0.83, 0.86 ) ) * vec3( 1.62, 1.66, 1.72 );
		float top = r.y - mix( 0.062, 0.028, smoothstep( -0.02, -0.07, r.z ) ) + 0.10 * smoothstep( -0.085, -0.15, r.z );
		float hair = smoothstep( -0.006, 0.012, top + ( g - 0.5 ) * 0.012 );
		float line = mix( -0.052, -0.004, smoothstep( -0.025, -0.075, r.z ) ) - 0.012 * smoothstep( 0.02, 0.045, x ) * smoothstep( -0.06, -0.01, r.z );
		float beard = smoothstep( 0.005, -0.008, r.y - line + ( g - 0.5 ) * 0.010 ) * smoothstep( -0.142, -0.118, r.y ) * smoothstep( -0.098, -0.084, r.z );
		float lips = 1.0 - smoothstep( 0.7, 1.15, length( vec2( x / 0.027, ( r.y + 0.072 ) / 0.0125 ) ) );
		beard *= 1.0 - lips; vRival = max( hair * 0.94, beard * 0.86 );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.016, 0.012, 0.010 ) * ( 0.6 + 0.9 * g ), vRival );
	}
	#endif`)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', `mapN.xy *= normalScale * ( 1.0 + 1.5 * smoothstep( foreArm.x - 0.03, foreArm.x + 0.04, abs( vRest.x ) ) ); // the forearms were carved softer than the chest`))
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
	roughnessFactor = clamp( roughnessFactor * ( 1.0 + 0.14 * vFace ) + 0.5 * vPore + 0.16 * vStub, 0.05, 1.0 );
	#ifdef RIVAL
	roughnessFactor = mix( roughnessFactor, 0.85, vRival );
	#endif`);
  };
}

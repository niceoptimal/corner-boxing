// Drives a rigged Mixamo human (public/models/fighter.glb) from a 33-point landmark pose.
// Each frame, bones are rotated so their direction matches the pose (limbs), and the torso,
// hips and head are oriented from two-vector frames (left/right + up). No animation clips —
// the same poses that drive the engine tests drive the character.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { LM } from '../engine/landmarks';

type V = THREE.Vector3;

/** Canonical (Mixamo-style) bone name → name in each supported rig. */
const RIGIFY: Record<string, string> = {
  Hips: 'spine', Spine: 'spine.001', Spine1: 'spine.002', Spine2: 'spine.003', Neck: 'spine.004', Head: 'spine.005',
  LeftShoulder: 'shoulder.L', LeftArm: 'upper_arm.L', LeftForeArm: 'forearm.L', LeftHand: 'hand.L',
  LeftUpLeg: 'thigh.L', LeftLeg: 'shin.L', LeftFoot: 'foot.L', LeftToeBase: 'toe.L',
  RightShoulder: 'shoulder.R', RightArm: 'upper_arm.R', RightForeArm: 'forearm.R', RightHand: 'hand.R',
  RightUpLeg: 'thigh.R', RightLeg: 'shin.R', RightFoot: 'foot.R', RightToeBase: 'toe.R',
};

interface Rest { bone: THREE.Object3D; restLocal: THREE.Quaternion; restWorld: THREE.Quaternion; restDir?: V }

const cache = new Map<string, Promise<THREE.Group>>();
function loadModel(url: string) {
  if (!cache.has(url)) cache.set(url, new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url).then((g) => g.scene as THREE.Group));
  return cache.get(url)!;
}

export interface Kit { skin: number; shorts: number; trim: number; boots: number; headgear: number | null }
export const KITS: Record<'boxer' | 'partner', Kit> = {
  boxer: { skin: 0xa86f4c, shorts: 0xb00d24, trim: 0xf2f2f2, boots: 0x18181b, headgear: 0xc8102e },
  partner: { skin: 0x7a4b31, shorts: 0x15151a, trim: 0xffd400, boots: 0x18181b, headgear: null },
};

export class HumanRig {
  object: THREE.Object3D;
  private bones = new Map<string, THREE.Object3D>();
  private map: Record<string, string> | null = null;
  private rest = new Map<string, Rest>();
  private hipsParent!: THREE.Object3D;
  private restHipsLeft!: V; private restHipsUp!: V;
  private restChestLeft!: V; private restChestUp!: V;
  private restHeadUp = new THREE.Vector3(0, 1, 0); private restHeadFwd = new THREE.Vector3(0, 0, 1);
  private restHeadWorld!: THREE.Quaternion;

  static async create(url: string, kit: Kit = KITS.boxer): Promise<HumanRig> {
    const src = await loadModel(url);
    // Clone with its own skeleton so several figures can coexist.
    const { clone } = await import('three/examples/jsm/utils/SkeletonUtils.js');
    return new HumanRig(clone(src) as THREE.Group, kit);
  }

  private constructor(model: THREE.Group, kit: Kit) {
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone || o.name.startsWith('mixamorig')) this.bones.set(o.name.replace(/[.:]/g, ''), o);
    });
    this.map = this.bones.has('upper_armL') ? RIGIFY : null;
    // Wrap the model so it faces +z (towards the viewer), is ~1.78 m tall, feet on the floor.
    const root = new THREE.Group();
    root.add(model);
    root.updateMatrixWorld(true);
    const left0 = this.pos('LeftArm').sub(this.pos('RightArm')); left0.y = 0;
    root.rotation.y = -Math.atan2(-left0.z, left0.x);
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const k = 1.78 / Math.max(0.5, box.max.y - box.min.y);
    root.scale.setScalar(k);
    root.position.y = -box.min.y * k;
    root.updateMatrixWorld(true);
    this.object = root;

    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.frustumCulled = false;
      if (this.map) m.material = kitMaterial(m.geometry, kit, this.boneRestInGeometry(m));
      else {
        const mat = m.material as THREE.MeshStandardMaterial;
        if (!mat) return;
        // MakeHuman materials come out as alpha-blended; that breaks depth sorting on the
        // body. Skin & eyes are solid; brows, lashes and hair use alpha cut-outs.
        const n = `${m.name} ${mat.name}`.toLowerCase();
        const cutout = /eyebrow|eyelash|short0|hair/.test(n);
        mat.transparent = false;
        mat.depthWrite = true;
        mat.alphaTest = cutout ? 0.45 : 0;
        if (!cutout) mat.alphaMap = null;
        if (cutout) { mat.side = THREE.DoubleSide; m.castShadow = false; }
        if (/body|male_muscle/.test(n) && !/short|boot|glove|waist|trim/.test(n)) {
          // Skin with a light sheen of sweat: the highlights roll over the muscle and give the
          // body its shape under the ring lights.
          const skin = new THREE.MeshPhysicalMaterial({
            map: mat.map, normalMap: mat.normalMap, color: mat.color, roughness: 0.5, metalness: 0,
            clearcoat: 0.28, clearcoatRoughness: 0.42, sheen: 0.25, sheenRoughness: 0.6, sheenColor: new THREE.Color(0x6b3a22),
            specularIntensity: 0.55,
          });
          skin.name = mat.name;
          m.material = skin;
          return;
        }
        if (/short0|hair/.test(n)) mat.color.setHex(0x2b2b2b);
        // kit colours
        if (mat.name === 'shorts') { m.material = mat.clone(); (m.material as THREE.MeshStandardMaterial).color.setHex(kit.shorts); }
        if (mat.name === 'waistband' || mat.name === 'boot_trim') { m.material = mat.clone(); (m.material as THREE.MeshStandardMaterial).color.setHex(kit.trim); }
        mat.needsUpdate = true;
      }
    });
    // Hands live inside boxing gloves / mitts: shrink them so fingers don't poke out.
    for (const [name, bone] of this.bones) {
      if (/Hand(Thumb|Index|Middle|Ring|Pinky)1$/.test(name) || /^(f_[a-z]+|thumb)01[LR]$/.test(name)) bone.scale.setScalar(0.35);
    }
    // Gloves modelled into the character (glove_L / glove_R), each with its own material copy.
    for (const s of ['L', 'R'] as const) {
      const g = model.getObjectByName(`glove_${s}`);
      if (!g) continue;
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.material = (m.material as THREE.MeshStandardMaterial).clone();
        if ((m.material as THREE.Material).name === 'glove') this.gloveMats[s].push(m.material as THREE.MeshStandardMaterial);
      });
      this.gloves[s] = g;
    }
    root.updateMatrixWorld(true);
    const wp = (n: string) => this.pos(n);
    const reg = (n: string, child?: string) => {
      const bone = this.b(n);
      const r: Rest = { bone, restLocal: bone.quaternion.clone(), restWorld: bone.getWorldQuaternion(new THREE.Quaternion()) };
      if (child) r.restDir = wp(child).sub(wp(n)).normalize();
      this.rest.set(n, r);
    };
    for (const s of ['Left', 'Right']) {
      reg(`${s}Arm`, `${s}ForeArm`); reg(`${s}ForeArm`, `${s}Hand`);
      reg(`${s}UpLeg`, `${s}Leg`); reg(`${s}Leg`, `${s}Foot`); reg(`${s}Foot`, `${s}ToeBase`);
      reg(`${s}Shoulder`); reg(`${s}Hand`);
    }
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']) reg(n);
    this.hipsParent = this.b('Hips').parent!;
    this.restHipsLeft = wp('LeftUpLeg').sub(wp('RightUpLeg')).normalize();
    this.restHipsUp = wp('Spine').sub(wp('Hips')).normalize();
    this.restChestLeft = wp('LeftArm').sub(wp('RightArm')).normalize();
    this.restChestUp = wp('Neck').sub(wp('Spine2')).normalize();
    this.restHeadWorld = this.rest.get('Head')!.restWorld.clone();
  }

  /** Rest positions of a few bones in the mesh's geometry space (for the kit shader). */
  private boneRestInGeometry(m: THREE.SkinnedMesh) {
    const inv = new THREE.Matrix4().copy(m.matrixWorld).invert();
    const g = (n: string) => this.pos(n).applyMatrix4(inv);
    return { hips: g('Hips'), neck: g('Neck'), head: g('Head'), knee: g('LeftLeg'), ankle: g('LeftFoot'), toe: g('LeftToeBase'), armL: g('LeftArm'), armR: g('RightArm') };
  }

  private b(n: string): THREE.Object3D {
    const x = this.bones.get((this.map ? this.map[n] ?? n : `mixamorig${n}`).replace(/[.:]/g, ''));
    if (!x) throw new Error(`bone ${n} missing`);
    return x;
  }

  private gloves: { L: THREE.Object3D | null; R: THREE.Object3D | null } = { L: null, R: null };
  private gloveMats: { L: THREE.MeshStandardMaterial[]; R: THREE.MeshStandardMaterial[] } = { L: [], R: [] };
  get hasGloves() { return !!(this.gloves.L && this.gloves.R); }

  /** Show/hide a modelled glove (hidden while that hand holds a mitt) and tint it. */
  setGlove(side: 'L' | 'R', visible: boolean, color?: number, glow = 0) {
    const g = this.gloves[side];
    if (!g) return;
    g.visible = visible;
    for (const m of this.gloveMats[side]) {
      if (color !== undefined) m.color.setHex(color);
      m.emissive.setHex(glow > 0 ? 0x664400 : 0x000000);
    }
  }

  /** World position of a bone (e.g. 'LeftHand'). */
  pos(n: string): V { return this.b(n).getWorldPosition(new THREE.Vector3()); }

  /** points: 33 landmark positions in world space (three coords). */
  apply(P: V[]) {
    const mid = (a: number, b: number) => P[a].clone().add(P[b]).multiplyScalar(0.5);
    const hipMid = mid(LM.leftHip, LM.rightHip), shMid = mid(LM.leftShoulder, LM.rightShoulder);
    // Hips: position + orientation.
    const hips = this.b('Hips');
    this.hipsParent.updateMatrixWorld(true);
    hips.position.copy(this.hipsParent.worldToLocal(hipMid.clone().add(new THREE.Vector3(0, 0.04, 0))));
    const hipLeft = P[LM.leftHip].clone().sub(P[LM.rightHip]);
    const hipUp = shMid.clone().sub(hipMid);
    this.setWorld('Hips', frameRot(this.restHipsLeft, this.restHipsUp, hipLeft, hipUp).multiply(this.rest.get('Hips')!.restWorld.clone()));
    // Spine: blend from "follow the hips" to the chest frame.
    const chestR = frameRot(this.restChestLeft, this.restChestUp, P[LM.leftShoulder].clone().sub(P[LM.rightShoulder]), hipUp);
    ['Spine', 'Spine1', 'Spine2'].forEach((n, i) => {
      const r = this.rest.get(n)!;
      const follow = this.parentWorld(r.bone).multiply(r.restLocal.clone());
      const target = chestR.clone().multiply(r.restWorld.clone());
      this.setWorld(n, follow.slerp(target, (i + 1) / 3));
    });
    // Clavicles keep their rest pose relative to the chest.
    for (const s of ['Left', 'Right']) this.setLocal(`${s}Shoulder`, this.rest.get(`${s}Shoulder`)!.restLocal);
    // Limbs: aim each bone at the next joint.
    const aim: [string, number, number][] = [
      ['LeftArm', LM.leftShoulder, LM.leftElbow], ['LeftForeArm', LM.leftElbow, LM.leftWrist],
      ['RightArm', LM.rightShoulder, LM.rightElbow], ['RightForeArm', LM.rightElbow, LM.rightWrist],
      ['LeftUpLeg', LM.leftHip, LM.leftKnee], ['LeftLeg', LM.leftKnee, LM.leftAnkle], ['LeftFoot', LM.leftAnkle, LM.leftFoot],
      ['RightUpLeg', LM.rightHip, LM.rightKnee], ['RightLeg', LM.rightKnee, LM.rightAnkle], ['RightFoot', LM.rightAnkle, LM.rightFoot],
    ];
    for (const [n, a, b] of aim) {
      if (n.endsWith('Foot')) {
        // keep the foot roughly flat: aim at the toe but level it
        const d = P[b].clone().sub(P[a]); d.y = Math.min(d.y, -0.02); this.aimBone(n, d.normalize());
      } else this.aimBone(n, P[b].clone().sub(P[a]).normalize());
    }
    for (const s of ['Left', 'Right']) this.setLocal(`${s}Hand`, this.rest.get(`${s}Hand`)!.restLocal);
    // Neck follows; head looks along ears → nose.
    this.setLocal('Neck', this.rest.get('Neck')!.restLocal);
    const earMid = mid(LM.leftEar, LM.rightEar);
    const fwd = P[LM.nose].clone().sub(earMid); fwd.y *= 0.5;
    const up = earMid.clone().sub(shMid);
    const headR = frameRot2(this.restHeadUp, this.restHeadFwd, up, fwd);
    const neckWorld = this.parentWorld(this.b('Head'));
    const target = headR.multiply(this.restHeadWorld.clone());
    this.setWorld('Head', neckWorld.slerp(target, 0.85));
    this.object.updateMatrixWorld(true);
  }

  private parentWorld(bone: THREE.Object3D): THREE.Quaternion {
    return bone.parent!.getWorldQuaternion(new THREE.Quaternion());
  }

  private setWorld(n: string, q: THREE.Quaternion) {
    const bone = this.b(n);
    bone.quaternion.copy(this.parentWorld(bone).invert().multiply(q));
    bone.updateMatrixWorld(true);
  }

  private setLocal(n: string, q: THREE.Quaternion) {
    const bone = this.b(n);
    bone.quaternion.copy(q);
    bone.updateMatrixWorld(true);
  }

  private aimBone(n: string, dir: V) {
    const r = this.rest.get(n)!;
    const pw = this.parentWorld(r.bone);
    const cur = pw.clone().multiply(r.restLocal);
    // direction the bone would point with its rest local rotation
    const curDir = r.restDir!.clone().applyQuaternion(cur.clone().multiply(r.restWorld.clone().invert()));
    const delta = new THREE.Quaternion().setFromUnitVectors(curDir.normalize(), dir);
    this.setWorld(n, delta.multiply(cur));
  }
}

/** Rotation taking the frame (restLeft, restUp) onto (left, up). */
function frameRot(restLeft: V, restUp: V, left: V, up: V): THREE.Quaternion {
  const m1 = basis(restLeft, restUp), m2 = basis(left.clone(), up.clone());
  return new THREE.Quaternion().setFromRotationMatrix(m2.multiply(m1.invert()));
}
function basis(left: V, up: V): THREE.Matrix4 {
  const x = left.clone().normalize();
  const z = new THREE.Vector3().crossVectors(x, up).normalize();
  const y = new THREE.Vector3().crossVectors(z, x).normalize();
  return new THREE.Matrix4().makeBasis(x, y, z);
}
/** Rotation taking (restUp, restFwd) onto (up, fwd). */
function frameRot2(restUp: V, restFwd: V, up: V, fwd: V): THREE.Quaternion {
  const b = (u: V, f: V) => {
    const y = u.clone().normalize();
    const x = new THREE.Vector3().crossVectors(y, f).normalize();
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    return new THREE.Matrix4().makeBasis(x, y, z);
  };
  return new THREE.Quaternion().setFromRotationMatrix(b(up, fwd).multiply(b(restUp, restFwd).invert()));
}

/** Paints a boxing kit onto an untextured body, by rest-pose position: boots, shorts with a
 * waistband, open-face headgear with cheek pads, simple eyes. Done in the shader so the edges
 * stay sharp on a low-poly mesh and the kit moves with the skin. */
function kitMaterial(geo: THREE.BufferGeometry, kit: Kit, b: Record<string, V>): THREE.Material {
  geo.computeBoundingBox();
  const top = geo.boundingBox!.max.y;
  const front = b.toe.clone().sub(b.ankle); front.y = 0; front.normalize();
  const lat = b.armL.clone().sub(b.armR); lat.y = 0; lat.normalize();
  const height = top - geo.boundingBox!.min.y;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0 });
  const c = (h: number) => new THREE.Color(h);
  const uniforms = {
    uFront: { value: front }, uLat: { value: lat },
    uHead: { value: new THREE.Vector3(b.head.x, b.head.y, b.head.z) }, uTop: { value: top }, uNeckY: { value: b.neck.y },
    uKneeY: { value: b.knee.y }, uAnkleY: { value: b.ankle.y }, uHipY: { value: b.hips.y }, uH: { value: height },
    uSkin: { value: c(kit.skin) }, uShorts: { value: c(kit.shorts) }, uTrim: { value: c(kit.trim) },
    uBoots: { value: c(kit.boots) }, uGear: { value: c(kit.headgear ?? kit.skin) }, uHasGear: { value: kit.headgear !== null ? 1 : 0 },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'varying vec3 vRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    sh.fragmentShader = `varying vec3 vRest;
uniform vec3 uFront, uLat, uHead, uSkin, uShorts, uTrim, uBoots, uGear;
uniform float uTop, uNeckY, uKneeY, uAnkleY, uHipY, uH, uHasGear;
float gRough = 0.55;
vec3 kitColor() {
  float y = vRest.y;
  // boots: high-top, up to mid-calf, with a trim line
  float bootTop = uAnkleY + 0.5 * (uKneeY - uAnkleY);
  if (y < bootTop) { gRough = 0.35; return y > bootTop - 0.012 * uH ? uTrim : uBoots; }
  // shorts: long and baggy, just above the knee to the navel, waistband on top
  float shortsLow = uKneeY + 0.32 * (uHipY - uKneeY);
  float waist = uHipY + 0.12 * (uNeckY - uHipY);
  if (y > shortsLow && y < waist) {
    gRough = 0.3;
    if (y > waist - 0.045 * uH) return uTrim;
    vec3 d = vRest - vec3(0.0, y, 0.0);
    float side = abs(dot(vRest, uLat));
    return (y > shortsLow + 0.01 * uH && y < waist - 0.05 * uH && fract(side * 0.0) < 0.0) ? uTrim : uShorts;
  }
  // head: open-face headgear
  float u = (y - uNeckY) / max(1e-4, uTop - uNeckY);
  vec3 hp = vRest - uHead; hp.y = 0.0;
  float r = 0.055 * uH;
  float f = dot(hp, uFront) / r, l = dot(hp, uLat) / r;
  if (u > 0.3) {
    bool face = f > 0.2 && u > 0.38 && u < 0.8 && abs(l) < 0.62;
    if (uHasGear > 0.5 && !face && u > 0.4) {
      gRough = 0.45;
      // brow ridge & cheek pads read as padding: a slightly lighter band around the opening
      float edge = (f > 0.0 && abs(l) < 0.85 && u > 0.36 && u < 0.86) ? 1.0 : 0.0;
      return mix(uGear, uGear * 1.25 + 0.04, edge * 0.6);
    }
    if (face) {
      // eyes and brows
      float ey = 0.69, ex = 0.3;
      vec2 e1 = vec2((l - ex) / 0.14, (u - ey) / 0.035), e2 = vec2((l + ex) / 0.14, (u - ey) / 0.035);
      if (dot(e1, e1) < 1.0 || dot(e2, e2) < 1.0) return vec3(0.06, 0.05, 0.05);
      vec2 b1 = vec2((l - ex) / 0.17, (u - ey - 0.06) / 0.014), b2 = vec2((l + ex) / 0.17, (u - ey - 0.06) / 0.014);
      if (dot(b1, b1) < 1.0 || dot(b2, b2) < 1.0) return uSkin * 0.35;
      // mouthguard
      vec2 m = vec2(l / 0.3, (u - 0.47) / 0.03);
      if (dot(m, m) < 1.0) return uTrim * 0.9;
    }
  }
  return uSkin;
}
` + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= kitColor();')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gRough;');
  };
  return mat;
}

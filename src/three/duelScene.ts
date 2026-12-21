// Draws a counter replay (duel.ts): two rigged fighters on one stage, contact solved on the model's
// real skin, slow motion that follows the story, and three cameras.
//
// World: the fighters stand on the z axis, the user at -dist/2 looking along +z.
import * as THREE from 'three';
import type { Pose } from '../engine/synthPose';
import type { CounterPhase, CounterScript, CounterView } from './counterTypes';
import { ease, gloveOffset, planDuel, type Duel } from './duel';
import { Figure3D, naturalPalm } from './figure';
import { HumanRig, KITS, type HandPose, type Kit } from './humanRig';
import { softDisc } from './textures';

const V = () => new THREE.Vector3();
const OPPONENT: Kit = { ...KITS.partner, look: 'rival', shorts: 0x16357f, trim: 0xe9edf4, boots: 0xe4e4e6, glove: 0x1b48b4 };
const lerp = THREE.MathUtils.lerp;
const RED = new THREE.Color(1, 0.1, 0.04);
const TRAIL = 14, DROPS = 7;

interface Fighter { rig: HumanRig; group: THREE.Group; pts: THREE.Vector3[]; hands: [HandPose, HandPose]; blobs: THREE.Mesh[] }

export class DuelScene {
  fig: Figure3D;
  t = 0;
  ready = false;
  duel: Duel | null = null;
  view: CounterView = 'side';
  /** how far the open spot's glove is from the contact point right now (m); for checks */
  gap = 0;
  onPhase?: (p: CounterPhase) => void;
  onEnd?: () => void;
  private user!: Fighter; private opp!: Fighter;
  private script: CounterScript | null = null;
  private owned: { dispose(): void }[] = [];
  private spot: THREE.Sprite; private puff: THREE.Sprite; private drops: THREE.Sprite[] = [];
  private trail: THREE.Mesh; private trailAt: THREE.Vector3[] = []; private trailT: number[] = [];
  private rate = 1; private ended = false; private phase = 0; private clock = 0;
  private side = 1; private orbit = 0; private orbitNow = 0;
  private eye = V(); private look = V(); private cut = true; private lastFov = 32;
  private a = V(); private b = V(); private c = V();

  constructor(canvas: HTMLCanvasElement, onReady?: () => void) {
    const f = this.fig = new Figure3D(canvas, { ring: true, empty: true });
    const own = <T extends { dispose(): void }>(o: T) => { this.owned.push(o); return o; };
    Object.assign(f.key.shadow.camera, { left: -1.7, right: 1.7, top: 1.5, bottom: -1.7, near: 1, far: 10 });
    f.key.shadow.camera.updateProjectionMatrix();
    f.renderer.shadowMap.autoUpdate = false; // redrawn every other frame: nobody sees it, and it's a quarter of the work
    const glow = own(softDisc([[0, 'rgba(255,90,60,.95)'], [0.2, 'rgba(255,40,24,.7)'], [0.5, 'rgba(255,24,16,.22)'], [1, 'rgba(255,0,0,0)']], 96));
    const dust = own(softDisc([[0, 'rgba(255,250,240,.75)'], [0.35, 'rgba(255,246,232,.3)'], [1, 'rgba(255,255,255,0)']], 64));
    const sprite = (map: THREE.Texture, add: boolean, over: boolean) => {
      const s = new THREE.Sprite(own(new THREE.SpriteMaterial({ map, transparent: true, depthTest: !over, depthWrite: false, toneMapped: false, opacity: 0, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending })));
      s.visible = false; s.renderOrder = 8; f.scene.add(s); return s;
    };
    this.spot = sprite(glow, true, true); this.puff = sprite(dust, true, false);
    for (let i = 0; i < DROPS; i++) this.drops.push(sprite(dust, true, false));
    // glove trail: a ribbon that always faces the camera
    const g = own(new THREE.BufferGeometry()), idx: number[] = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 8), 4).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < TRAIL - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    this.trail = new THREE.Mesh(g, own(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false })));
    this.trail.frustumCulled = false; this.trail.renderOrder = 7; f.scene.add(this.trail);
    for (let i = 0; i < TRAIL; i++) { this.trailAt.push(V()); this.trailT.push(-1e9); }

    const blob = own(softDisc([[0, 'rgba(0,0,0,.85)'], [0.45, 'rgba(0,0,0,.5)'], [1, 'rgba(0,0,0,0)']], 64)), bg = own(new THREE.PlaneGeometry(1, 1)); bg.rotateX(-Math.PI / 2);
    const bm = own(new THREE.MeshBasicMaterial({ map: blob, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }));
    const url = `${import.meta.env.BASE_URL}models/boxer.glb`;
    Promise.all([HumanRig.create(url, KITS.boxer, true), HumanRig.create(url, OPPONENT, true)]).then((rigs) => {
      if (this.dead) { rigs.forEach((r) => r.dispose()); return; }
      const [u, o] = rigs.map((rig): Fighter => {
        const group = new THREE.Group(); group.add(rig.object); f.scene.add(group);
        rig.setHand('L', false, undefined, 0); rig.setHand('R', false, undefined, 0);
        const blobs = [0, 1].map((i) => { const m = new THREE.Mesh(bg, bm); m.renderOrder = 1; m.position.y = 0.004 + i * 0.0005; group.add(m); return m; });
        return { rig, group, pts: Array.from({ length: 33 }, V), hands: [{ mitt: false, palm: V(), reach: V(), pull: 0, shift: V() }, { mitt: false, palm: V(), reach: V(), pull: 0, shift: V() }], blobs };
      });
      this.user = u; this.opp = o; o.group.rotation.y = Math.PI;
      this.ready = true; this.place(); onReady?.();
    }).catch((e) => { console.warn('counter replay: model failed to load', e); this.failed = true; });
  }
  failed = false;
  private odd = false;
  private dead = false;

  load(script: CounterScript, mode: 'mistake' | 'fixed') {
    this.script = script; this.duel = planDuel(script, mode);
    const g = script.guiltyPart, s = script.openSpot;
    // film the side the mistake is on
    this.side = g === 'rightArm' ? -1 : g === 'leftArm' ? 1 : s.endsWith('Left') ? 1 : s.endsWith('Right') ? -1 : script.userStance === 'southpaw' ? 1 : -1;
    this.place(); this.restart();
  }
  private place() {
    if (!this.ready || !this.duel) return;
    this.user.group.position.z = -this.duel.dist / 2; this.opp.group.position.z = this.duel.dist / 2;
    this.calibrate();
    this.setView(this.view);
  }
  restart() {
    if (!this.duel) return;
    this.seek(this.duel.t0);
    this.rate = 1; this.orbit = 0;
  }
  /** Jump to a moment (ms). */
  seek(t: number) { this.t = t; this.phase = 0; this.ended = false; this.cut = true; this.trailT.fill(-1e9); }

  setView(v: CounterView) {
    this.view = v; this.cut = true; this.orbit = this.orbitNow = 0;
    // the painted arena is behind one side of the ring: turn that side away from the camera
    const ring = this.fig.ring!.group; ring.rotation.y = v === 'side' ? this.side * Math.PI / 2 : v === 'pov' ? Math.PI : 0; ring.updateMatrix();
    if (this.ready) { this.user.rig.showFace(v !== 'pov'); this.opp.rig.showFace(v !== 'opponent'); this.user.rig.fadeNear(v === 'side' ? 0 : v === 'pov' ? 0.3 : 0.28, v === 'side' ? 0 : v === 'pov' ? 0.07 : 0.28); this.opp.rig.fadeNear(v === 'opponent' ? 0.24 : 0, v === 'opponent' ? 0.12 : 0); }
  }
  drag(dx: number) { if (this.view === 'side') this.orbit = THREE.MathUtils.clamp(this.orbit - dx * 0.008, -1.15, 1.15); }

  /** How fast the story should run here, before the chosen speed. */
  private pace(speed: number): number {
    const d = this.duel!, t = this.t, land = d.focus.t, last = (d.contacts[d.contacts.length - 1] ?? d.focus).t;
    const from = Math.min(d.phases.find((p) => p.p === 'opening')!.t, d.timing.startMs), slow = speed < 0.9 ? 0.62 : 0.34;
    const k = ease(from - 160, from + 60, t) * (1 - ease(last + 160, last + 640, t));
    // slowest as the glove goes through, but never a still picture: at least a fifth of real speed
    const r = 1 + (slow - 1) * k, hit = ease(land - 60, land + 5, t) * (1 - ease(land + 70, land + 190, t));
    return lerp(r, speed < 0.9 ? 0.5 : 0.22, hit);
  }

  private times: number[] = []; private before = 0; private detail = Math.min(2, window.devicePixelRatio || 1); private settled = false;
  /** Sharpness gives way when frames run long. Call once per shown frame with the real time since the last one. */
  adapt(ms: number) {
    if (this.settled || !this.ready || this.times.push(ms) < 40) return;
    const mid = this.times.sort((a, b) => a - b)[20]; this.times = [];
    if (this.before && mid > this.before * 0.93) { this.settled = true; this.detail = Math.min(2, this.detail / 0.8); this.fig.setDetail(this.detail); return; } // it wasn't the pixels (e.g. low power mode): sharp again
    this.before = 0; if (mid < 25 || this.detail <= 1) return;
    this.before = mid; this.detail = Math.max(1, this.detail * 0.8); this.fig.setDetail(this.detail);
  }

  /** One frame: real time step in ms. */
  frame(dtReal: number, speed: number, playing: boolean, draw = true) {
    const d = this.duel; if (!this.ready || !d) return;
    this.clock += dtReal;
    let dt = 0;
    if (playing && this.t < d.t1) {
      this.rate += (this.pace(speed) - this.rate) * (1 - Math.exp(-dtReal / 60));
      dt = dtReal * this.rate * speed;
      this.t = Math.min(d.t1, this.t + dt);
      while (this.phase < d.phases.length && d.phases[this.phase].t <= this.t) { const p = d.phases[this.phase++].p; this.onPhase?.(p); }
      if (this.t >= d.t1 && !this.ended) { this.ended = true; this.onEnd?.(); }
    }
    this.pose(Math.max(dt, playing ? dtReal * 0.15 : 0.5) / 1000);
    this.camera(dtReal);
    if (draw) { if (this.odd = !this.odd) this.fig.renderer.shadowMap.needsUpdate = true; this.fig.render(); }
  }

  private fill(f: Fighter, p: Pose) {
    for (let i = 0; i < 33; i++) { const q = p[i]; f.pts[i].set(q.x, -q.y + 0.92, -q.z); }
    for (let i = 0; i < 2; i++) { naturalPalm(f.pts, f.hands[i].palm, i); f.hands[i].pull = 0; f.hands[i].shift!.set(0, 0, 0); }
  }
  private shadows(f: Fighter) { for (let i = 0; i < 2; i++) { const b = f.rig.feet[i], m = f.blobs[i], k = 1 + b.y * 4; m.position.x = b.x; m.position.z = b.z - 0.03; m.scale.set(0.27 * k, 1, 0.36 * k); } }

  /** The model's arms differ a little from the plan's: measure by how much each blow would miss. */
  private calibrate() {
    const d = this.duel!, keep = this.t; this.aimOff = d.contacts.map(() => V()); this.measuring = true;
    for (let i = 0; i < d.contacts.length; i++) {
      const k = d.contacts[i]; this.t = k.t;
      for (let n = 0; n < 5; n++) { this.pose(0); this.target(k, this.c); this.opp.group.worldToLocal(this.c); this.aimOff[i].add(this.c.sub(this.opp.rig.fists[k.left ? 0 : 1])).clampLength(0, 0.2); }
      this.pose(0); this.target(k, this.a); this.user.rig.spot('chinFront', this.c); this.c.lerp(this.b.copy(this.user.rig.pos('Head')), 0.62); this.user.group.localToWorld(this.c); this.ring[i] = this.a.distanceTo(this.c);
    }
    this.measuring = false; this.t = keep;
  }
  /** contact distance from the middle of the head, per blow */
  private ring: number[] = []; private turn = new THREE.Quaternion(0, 1, 0, 0); private own = V();
  private aimOff: THREE.Vector3[] = []; private measuring = false;
  /** Where the middle of the hitting glove belongs (world). */
  private target(k: Duel['contacts'][number], out: THREE.Vector3) {
    const U = this.user, g = gloveOffset(k.punch, k.glove ? 0.118 : 0.058);
    if (k.glove) out.copy(U.rig.fists[k.glove === 'l' ? 0 : 1]); else U.rig.spot(k.spot, out);
    out.x += g.x + k.miss.x; out.y -= g.y + k.miss.y; out.z -= g.z + k.miss.z;
    return U.group.localToWorld(out);
  }

  pose(dt: number) {
    const d = this.duel!, s = this.script!, t = this.t, U = this.user, O = this.opp, { a, b, c } = this;
    U.group.updateMatrixWorld(); O.group.updateMatrixWorld();
    // --- the user
    this.fill(U, d.user(t));
    U.rig.gaze.copy(O.rig.pos('Head')); O.group.localToWorld(U.rig.gaze); U.group.worldToLocal(U.rig.gaze);
    const hurt = d.contacts.reduce((m, k) => Math.max(m, k.safe ? 0.2 : k.power * ease(k.t - 10, k.t + 40, t) * (1 - ease(k.t + 250, k.t + 700, t))), 0);
    U.rig.effort = Math.max(hurt, 0.45 * ease(s.defenceAtMs - 260, s.defenceAtMs - 60, t) * (1 - ease(s.defenceAtMs + 60, s.defenceAtMs + 300, t)));
    if (this.view === 'pov') this.clearView(U, O, dt); else U.rig.apply(U.pts, U.hands, dt);
    // --- the opponent: eyes on the chest, then on the opening, before the hand goes
    this.fill(O, d.opponent(t));
    const open = ease(Math.min(s.openFromMs, d.timing.startMs - 120), Math.min(s.openFromMs, d.timing.startMs - 120) + 90, t) * (1 - ease(d.focus.t + 500, d.focus.t + 800, t));
    a.copy(U.rig.pos('Spine2')); a.y += 0.08; U.rig.spot(d.focus.spot, b); a.lerp(b, open); U.group.localToWorld(a); O.group.worldToLocal(a);
    O.rig.gaze.copy(a); O.rig.effort = d.effort(t); O.rig.exertion = 0.35 + 0.3 * d.effort(t);
    for (const k of d.contacts) {
      const h = O.hands[k.left ? 0 : 1], o = this.aimOff[d.contacts.indexOf(k)]; if (o) h.shift!.addScaledVector(o, d.spread(t, k));
      const w = this.measuring ? 0 : d.pull(t, k); if (w <= 0) continue;
      O.group.worldToLocal(this.target(k, c));
      if (w > (h.pull ?? 0)) { h.reach!.copy(c); h.pull = w; }
    }
    const gp = d.guardPull(t);
    if (gp > 0) { const h = O.hands[d.guardLeft ? 0 : 1]; a.copy(U.rig.fists[d.userPunchLeft ? 0 : 1]); a.z += 0.12; U.group.localToWorld(a); O.group.worldToLocal(a); h.reach!.copy(a); h.pull = gp * 0.9; }
    if (this.view === 'opponent') this.clearView(O, U, dt); else O.rig.apply(O.pts, O.hands, dt);
    if (!this.measuring) for (const k of d.contacts) {
      if (k.body || t < k.t || t > k.t + 260) continue;
      const h = O.hands[k.left ? 0 : 1], i = d.contacts.indexOf(k), r0 = this.ring[i];
      U.rig.spot('chinFront', c); b.copy(U.rig.pos('Head')); c.lerp(b, 0.62); U.group.localToWorld(c); // the middle of the head
      a.copy(O.rig.fists[k.left ? 0 : 1]); O.group.localToWorld(a); b.copy(a).sub(c); const far = b.length(), miss = r0 - far; if (miss <= 0.001) continue;
      b.z += 0.6 * far; b.normalize().multiplyScalar(miss * (1 - ease(k.t + 190, k.t + 260, t))); b.applyQuaternion(this.turn); // out and towards him
      h.shift!.add(b); O.rig.apply(O.pts, O.hands, 0);
    }
    this.shadows(U); this.shadows(O);
    const k0 = d.focus; // measured on the solved hands, not assumed
    { this.target(k0, c); a.copy(O.rig.fists[k0.left ? 0 : 1]); O.group.localToWorld(a); this.gap = a.distanceTo(c); }
    this.effects();
  }

  /** First person: a guarding glove between the eyes and the other man moves down and out to the edge. */
  private clearView(me: Fighter, you: Fighter, dt: number) {
    me.rig.apply(me.pts, me.hands, dt); if (this.measuring) return;
    const { a, b, c, own } = this; own.copy(me.rig.pos('LeftEye')).add(me.rig.pos('RightEye')).multiplyScalar(0.5);
    c.copy(you.rig.pos('Head')); you.group.localToWorld(c); me.group.worldToLocal(c); c.y -= 0.1; c.sub(own).normalize();
    let any = false;
    for (let i = 0; i < 2; i++) {
      a.copy(me.rig.fists[i]).sub(own); const near = a.dot(c); b.copy(a).addScaledVector(c, -near); const r = b.length(), room = 0.30 * Math.max(0.2, near) + 0.13, k = THREE.MathUtils.smoothstep(room - r, -0.02, 0.16) * (1 - THREE.MathUtils.smoothstep(near, 0.5, 0.85)) * this.keepEdge(me, i);
      if (k <= 0) continue;
      b.set(i ? -0.8 : 0.8, -0.75, 0).normalize(); me.hands[i].shift!.addScaledVector(b, Math.min(0.2, room - r + 0.03) * k); any = true;
    }
    if (any) me.rig.apply(me.pts, me.hands, 0);
  }
  /** The glove that hits and the one that stops it stay where they are. */
  private keepEdge(me: Fighter, i: number) {
    if (me === this.opp) return this.duel!.contacts.reduce((m, k) => ((k.left ? 0 : 1) === i ? Math.min(m, 1 - ease(k.t - 330, k.t - 170, this.t) * (1 - ease(k.t + 200, k.t + 500, this.t))) : m), 1);
    const k = this.duel!.contacts[0]; if (!k?.glove || (k.glove === 'l' ? 0 : 1) !== i) return 1; return 1 - 0.45 * ease(k.t - 260, k.t - 90, this.t) * (1 - ease(k.t + 150, k.t + 400, this.t));
  }

  private effects() {
    const d = this.duel!, s = this.script!, t = this.t, { a, b } = this, U = this.user, k0 = d.focus;
    const on = ease(s.openFromMs - 60, s.openFromMs + 120, t) * (1 - ease(k0.t + 260, k0.t + 700, t)), bad = !k0.safe || !d.timing.inWindow, none = !d.contacts.length;
    // open spot
    U.rig.spot(k0.spot, a); U.group.localToWorld(a);
    const fixed = k0.safe && d.timing.inWindow;
    const shown = on * (1 - 0.75 * ease(k0.t - 60, k0.t, t)); this.spot.visible = on > 0.01 && !fixed && this.view !== 'pov'; this.spot.position.copy(a);
    this.spot.scale.setScalar(0.17 + 0.02 * Math.sin(this.clock / 110)); (this.spot.material as THREE.SpriteMaterial).opacity = shown * 0.75;
    // the part that made the opening
    const P = U.rig, g = s.guiltyPart, n = g === 'leftArm' ? ['LeftArm', 'LeftForeArm', 'LeftHand'] : g === 'rightArm' ? ['RightArm', 'RightForeArm', 'RightHand'] : g === 'head' ? ['Neck', 'Head', 'Head'] : g === 'torso' ? ['Hips', 'Spine2', 'Neck'] : ['LeftLeg', 'Hips', 'RightLeg'];
    P.setHot(P.pos(n[0]), P.pos(n[1]), P.pos(n[2]), U.group.matrixWorld, g.endsWith('Arm') ? 0.085 : 0.17, bad ? on * (0.34 + 0.12 * Math.sin(this.clock / 260)) : 0, RED);
    if (g.endsWith('Arm')) P.glowGlove(g === 'leftArm' ? 'L' : 'R', RED, bad ? on * (this.view === 'pov' ? 0.05 : 0.1) : 0);
    // trail of the hitting glove
    let act = k0; for (const k of d.contacts) if (t > k.t - k.from) act = k;
    a.copy(this.opp.rig.fists[act.left ? 0 : 1]); this.opp.group.localToWorld(a);
    if (t - this.trailT[0] > 5 || t < this.trailT[0]) { for (let i = TRAIL - 1; i > 0; i--) { this.trailAt[i].copy(this.trailAt[i - 1]); this.trailT[i] = this.trailT[i - 1]; } this.trailT[0] = t; }
    this.trailAt[0].copy(a);
    const vis = ease(act.t - 190, act.t - 90, t) * (1 - ease(act.t + 10, act.t + 130, t)); this.trail.visible = !none && vis > 0.01 && this.view === 'side';
    if (this.trail.visible) {
      const pos = this.trail.geometry.attributes.position as THREE.BufferAttribute, col = this.trail.geometry.attributes.color as THREE.BufferAttribute;
      for (let i = 0; i < TRAIL; i++) {
        const p = this.trailAt[i], q = this.trailAt[Math.min(TRAIL - 1, i + 1)], fresh = this.trailT[i] > t - 110 ? 1 - i / TRAIL : 0;
        b.copy(p).sub(q); this.c.copy(this.fig.camera.position).sub(p); b.cross(this.c).normalize().multiplyScalar(0.045 * fresh); if (!fresh) { pos.setXYZ(i * 2, a.x, a.y, a.z); pos.setXYZ(i * 2 + 1, a.x, a.y, a.z); } else { pos.setXYZ(i * 2, p.x + b.x, p.y + b.y, p.z + b.z); pos.setXYZ(i * 2 + 1, p.x - b.x, p.y - b.y, p.z - b.z); }
        for (const j of [0, 1]) col.setXYZW(i * 2 + j, 0.75, 0.85, 1, fresh * fresh * 0.2 * vis);
      }
      pos.needsUpdate = col.needsUpdate = true;
    }
    // a puff of sweat where it lands
    let hit = k0; for (const k of d.contacts) if (t >= k.t - 4) hit = k;
    const e = (t - hit.t + 4) / 330, live = !none && e > 0 && e < 1 && (!hit.safe || !!hit.glove);
    this.puff.visible = live; for (const q of this.drops) q.visible = live && !hit.glove;
    if (live) {
      const soft = hit.glove ? 0.55 : 1, o = 1 - Math.pow(1 - e, 3); U.rig.spot(hit.spot, a); if (hit.glove) a.copy(U.rig.fists[hit.glove === 'l' ? 0 : 1]); U.group.localToWorld(a); b.copy(this.fig.camera.position).sub(a).normalize();
      this.puff.position.copy(a).addScaledVector(b, 0.09); this.puff.scale.setScalar(0.1 + 0.28 * o * soft); (this.puff.material as THREE.SpriteMaterial).opacity = 0.42 * (1 - e) * Math.min(1, e * 12) * soft;
      const dx = hit.punch === 'leadHook' ? 1 : hit.punch === 'rearHook' ? -1 : 0;
      this.drops.forEach((q, i) => { const r = Math.sin(i * 12.9898) * 43758.5453, f = r - Math.floor(r), an = i * 2.4; q.position.set(a.x + (dx * 0.26 + Math.cos(an) * 0.13) * o * (0.5 + f), a.y + (Math.sin(an) * 0.12 + 0.07) * o - 0.2 * e * e, a.z - (0.1 + 0.16 * f) * o); q.scale.setScalar(0.011 + 0.008 * f); (q.material as THREE.SpriteMaterial).opacity = 0.8 * (1 - e) * Math.min(1, e * 10); });
    }
  }

  private camera(dt: number) {
    const d = this.duel!, s = this.script!, cam = this.fig.camera, t = this.t, { a, b, c } = this, h = this.clock / 1000;
    const from = Math.min(s.openFromMs, d.timing.startMs), hit = d.contacts[0] ?? null, land = d.focus.t, last = (d.contacts[d.contacts.length - 1] ?? d.focus).t;
    const close = ease(from - 120, land - 40, t) * (1 - ease(last + 230, last + 900, t));
    let fov = 32, soft = 130;
    if (this.view === 'side') {
      this.orbitNow += (this.orbit - this.orbitNow) * (1 - Math.exp(-dt / 90));
      const asp = cam.aspect, wide = Math.max(2.05, (d.dist + 1.15) / Math.max(0.55, asp)), full = wide / 2 / Math.tan(16 * Math.PI / 180) + 0.35, r = full * (1 - 0.40 * close), az = this.side * (Math.PI / 2 + 0.2) + this.orbitNow - this.side * 0.1 * close;
      this.user.rig.spot(d.focus.spot, b); this.user.group.localToWorld(b);
      a.copy(this.opp.rig.pos('Head')); this.opp.group.localToWorld(a); b.z = b.z * 0.52 + a.z * 0.48; b.y = Math.max(b.y - 0.12, 1.28); a.set(0, 0.98, 0).lerp(b, close * 0.9);
      c.set(a.x + Math.sin(az) * r, 1.32 + 0.14 * close, a.z * 0.6 + Math.cos(az) * r);
    } else {
      const me = this.view === 'pov' ? this.user : this.opp, you = this.view === 'pov' ? this.opp : this.user, z = this.view === 'pov' ? 1 : -1;
      c.copy(me.rig.pos('LeftEye')).add(me.rig.pos('RightEye')).multiplyScalar(0.5); me.group.localToWorld(c); c.z -= z * 0.055; c.y += 0.045;
      a.copy(you.rig.pos('Head')); you.group.localToWorld(a); a.y -= this.view === 'pov' ? 0.14 : 0.06;
      // eyes go to the glove that is coming, and the blow shakes the picture
      if (hit && this.view === 'pov') { b.copy(this.opp.rig.fists[hit.left ? 0 : 1]); this.opp.group.localToWorld(b); a.lerp(b, 0.34 * ease(land - 170, land - 50, t) * (1 - ease(land + 60, land + 260, t))); }
      fov = cam.aspect < 1 ? 86 : 74; soft = 45;
    }
    const k = this.cut ? 1 : 1 - Math.exp(-dt / soft); this.cut = false;
    this.eye.lerp(c, k); this.look.lerp(a, this.view === 'side' ? k : 1 - Math.exp(-dt / 110));
    if (k === 1) this.look.copy(a);
    if (fov !== this.lastFov) { cam.fov = this.lastFov = fov; cam.near = fov > 40 ? 0.045 : 0.1; cam.updateProjectionMatrix(); }
    // a person is holding this camera
    const w = this.view === 'side' ? 0.007 : 0.003;
    cam.position.copy(this.eye); cam.position.x += w * Math.sin(h * 1.1); cam.position.y += w * (Math.sin(h * 1.63 + 1) + 0.4 * Math.sin(h * 3.1)); cam.position.z += w * Math.sin(h * 0.83 + 2);
    b.copy(this.look); b.y += w * 0.8 * Math.sin(h * 1.37 + 0.6);
    cam.lookAt(b);
    if (this.view === 'pov') for (const k of d.contacts) { const e = (t - k.t) / 1000; if (e <= 0 || e > 0.6) continue; const j = Math.min(1, e / 0.02) * Math.exp(-e * 8) * (k.glove ? 0.4 : k.power), dir = k.punch === 'leadHook' ? 1 : k.punch === 'rearHook' ? -1 : 0; cam.rotateZ(-dir * 0.16 * j * Math.cos(e * 22)); cam.rotateX((dir ? 0.03 : 0.11) * j * Math.cos(e * 26)); cam.rotateY(dir * 0.10 * j * Math.cos(e * 18)); }
    cam.updateMatrixWorld();
    this.fig.lights.rotation.y = this.view === 'side' ? this.side * Math.PI / 2 : this.view === 'pov' ? Math.PI : 0;
  }

  dispose() {
    this.dead = true;
    if (this.user) { this.user.rig.dispose(); this.opp.rig.dispose(); }
    for (const o of this.owned) o.dispose();
    this.fig.dispose();
  }
}

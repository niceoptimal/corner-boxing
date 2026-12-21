// The fighter doing the stretch you're in, on a see-through background.
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Figure3D, type HandStyle } from '../three/figure';
import { stretchPose, stretchView, type StretchId } from '../three/stretches';

const FIST: HandStyle = { kind: 'glove' }, HANDS = { left: FIST, right: FIST, mood: { effort: 0, exertion: 0.1, watchViewer: 0 } };

export interface StretchNow { id: StretchId; t: number; seconds: number; sides: boolean; breath?: number }
/** `get` is asked for every frame, so the timer stays the only clock. */
export function StretchView({ get, onFail }: { get: () => StretchNow; onFail: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null), cb = useRef({ get, onFail });
  cb.current = { get, onFail };
  useEffect(() => {
    const cv = ref.current!;
    let fig: Figure3D;
    try { fig = new Figure3D(cv, { mirror: true }); } catch { cb.current.onFail(); return; }
    const wallG = new THREE.PlaneGeometry(1.5, 1.9), wallM = new THREE.MeshStandardMaterial({ color: 0x3a3a44, roughness: 0.9, transparent: true, opacity: 0, side: THREE.DoubleSide });
    const wall = new THREE.Mesh(wallG, wallM);
    wall.position.set(0, 0.95, 0.73); wall.receiveShadow = true; fig.scene.add(wall);
    let raf = 0, w = 0, h = 0, last = 0, az: number | null = null, dist = 3, look = 1;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden || now - last < 30) return;
      const dt = Math.min(100, now - last); last = now;
      const W = cv.clientWidth, H = cv.clientHeight;
      if (W !== w || H !== h) { w = W; h = H; fig.resize(W, H); }
      const s = cb.current.get(), view = stretchView(s.id), full = view.view === 'full';
      // room for him in both directions, also on a narrow screen
      const to = { az: view.az, dist: (full ? 4.1 : 2.75) * Math.max(1, (full ? 0.82 : 0.72) * H / Math.max(1, W)), look: full ? 0.82 : 1.28 }, k = az === null ? 1 : Math.min(1, dt / 420);
      az = (az ?? 0) + (to.az - (az ?? 0)) * k; dist += (to.dist - dist) * k; look += (to.look - look) * k;
      wallM.opacity += ((view.wall ? 0.55 : 0) - wallM.opacity) * k; wall.visible = wallM.opacity > 0.01;
      fig.setView(az, dist, look + 0.32, look);
      fig.setPose(stretchPose(s.id, s.t, s.seconds, s.sides, s.breath), HANDS);
      fig.render();
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); wallG.dispose(); wallM.dispose(); fig.dispose(); };
  }, []);
  return <canvas ref={ref} className="stretch3d" aria-hidden="true" />;
}

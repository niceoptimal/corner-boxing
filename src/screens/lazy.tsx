// The heavy parts: 3D (three.js) and live sessions (camera, pose model, runners). Split out of the
// first download, fetched while the menus are idle. Placeholders keep the exact size, so nothing jumps.
import { useEffect, useRef, type ComponentProps } from 'react';
import { lazyView } from '../ui/lazyView';
import { useScreen, useSettled } from '../ui/screen';

type DemoProps = ComponentProps<typeof import('../ui/Demo3D').Demo3D>;
const Demo = lazyView<DemoProps>(() => import('../ui/Demo3D').then((m) => m.Demo3D));
/** The 3D demo. Waits until its screen has finished sliding in, so the transition stays smooth. */
export function Demo3D(p: DemoProps) {
  const on = useSettled();
  return <div className="demo3d" style={{ minHeight: (p.height ?? 360) + (p.compact ? 0 : 56) }}>{on && <Demo {...p} />}</div>;
}
Demo3D.preload = Demo.preload;

type PadProps = ComponentProps<typeof import('../ui/PadHolderPreview').PadHolderPreview>;
const Pad = lazyView<PadProps>(() => import('../ui/PadHolderPreview').then((m) => m.PadHolderPreview));
/** The last picture of him, shown while the live one starts again, so coming back Home never flashes empty. */
const stills = new Map<number, HTMLCanvasElement>();
/** The live pad holder. Stops drawing (and frees the GPU) while another screen is in front. */
export function PadHolder(p: PadProps) {
  const { active, settled } = useScreen();
  // Leaving: keep drawing until the next screen covers it. Coming back: start once we've arrived.
  const on = active === settled;
  const slot = useRef<HTMLDivElement>(null), under = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = under.current;
    const still = stills.get(p.height ?? 0);
    if (c && still) { c.width = still.width; c.height = still.height; c.getContext('2d')!.drawImage(still, 0, 0); }
  }, [on, p.height]);
  useEffect(() => {
    const el = slot.current;
    if (!on || !active || !el) return;
    let raf = 0;
    const t0 = performance.now(), probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    const px = probe.getContext('2d', { willReadFrequently: true })!;
    // A WebGL picture can only be copied in the same frame it was drawn, so look every frame until one
    // lands: the first swaps the still for the live figure, a later one becomes the next still.
    const look = (now: number) => {
      const gl = el.querySelector<HTMLCanvasElement>('canvas.pad-preview');
      if (gl && gl.width > 1) {
        px.clearRect(0, 0, 1, 1);
        px.drawImage(gl, gl.width >> 1, gl.height >> 1, 1, 1, 0, 0, 1, 1);
        if (px.getImageData(0, 0, 1, 1).data[3] > 0) {
          el.classList.add('live');
          if (now - t0 > 1500) {
            const c = document.createElement('canvas');
            c.width = gl.width; c.height = gl.height;
            c.getContext('2d')!.drawImage(gl, 0, 0);
            stills.set(p.height ?? 0, c);
            return;
          }
        }
      }
      if (now - t0 < 8000) raf = requestAnimationFrame(look); else el.classList.add('live');
    };
    raf = requestAnimationFrame(look);
    return () => { cancelAnimationFrame(raf); };
  }, [on, active, p.height]);
  useEffect(() => { if (!on) slot.current?.classList.remove('live'); }, [on]);
  return <div ref={slot} className="pad-slot" style={{ height: p.height }}><canvas ref={under} className="pad-still" aria-hidden="true" />{on && <Pad {...p} />}</div>;
}
PadHolder.preload = Pad.preload;

const stage = () => <div className="stage"><div className="overlay-screen solid"><span className="spinner" role="progressbar" aria-label="Loading" /><div className="muted">Setting up…</div></div></div>;
export const WorkoutRunner = lazyView(() => import('../session/WorkoutRunner').then((m) => m.WorkoutRunner), stage);
export const DrillRunner = lazyView(() => import('../session/DrillRunner').then((m) => m.DrillRunner), stage);
export const GuardHoldRunner = lazyView(() => import('../session/GuardHoldRunner').then((m) => m.GuardHoldRunner), stage);
export const PadsRunner = lazyView(() => import('../session/PadsRunner').then((m) => m.PadsRunner), stage);
export const ShadowRunner = lazyView(() => import('../session/ShadowRunner').then((m) => m.ShadowRunner), stage);
export const ReadRunner = lazyView(() => import('../session/ReadRunner').then((m) => m.ReadRunner), stage);
export const CalibrationRunner = lazyView(() => import('../session/CalibrationRunner').then((m) => m.CalibrationRunner), stage);

/** Everything a session needs, so pressing Start never waits. */
export const loadSessions = () => Promise.all([WorkoutRunner, DrillRunner, GuardHoldRunner, PadsRunner, ShadowRunner, ReadRunner, CalibrationRunner].map((v) => v.preload())).then(() => {});

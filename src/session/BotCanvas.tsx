// Full-screen pad holder: a 3D human in a ring (three.js) plus a 2D overlay canvas for
// approach rings, grades and banners. Animates at display refresh rate.
import { useEffect, useRef } from 'react';
import { botFrame, drawOverlay, type BotScene } from './botDraw';
import { Figure3D } from '../three/figure';
import { KITS } from '../three/humanRig';

export function BotCanvas({ scene }: { scene: React.MutableRefObject<BotScene> }) {
  const wrap = useRef<HTMLDivElement>(null);
  const gl = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let fig: Figure3D | null = null;
    try { fig = new Figure3D(gl.current!, { ring: true, kit: KITS.partner, lowPower: true }); } catch (e) { console.error('3D unavailable', e); }
    let id = 0;
    let lastW = 0, lastH = 0, last3d = 0;
    // Adaptive detail: if frames keep running long (phone busy tracking), lower the 3D resolution a step.
    const steps = [2, 1.6, 1.35];
    let detail = 0, slowSince = 0, prevNow = 0;
    const loop = () => {
      const cv = ov.current, box = wrap.current;
      if (cv && box) {
        const now = performance.now();
        const gap = prevNow ? now - prevNow : 16; prevNow = now;
        if (gap > 26 && gap < 500) { if (!slowSince) slowSince = now; } else if (gap < 20) slowSince = 0;
        if (slowSince && now - slowSince > 2500 && detail < steps.length - 1) { detail++; slowSince = 0; fig?.setDetail(steps[detail]); }
        const sc = scene.current;
        const W = box.clientWidth, H = box.clientHeight;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (W !== lastW || H !== lastH) {
          lastW = W; lastH = H;
          cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
          fig?.resize(W, H);
          // frame his upper body and the mitts; back off on narrow (portrait) screens
          const aspect = W / Math.max(1, H);
          fig?.setView(0, Math.min(4.6, 2.5 * Math.max(1, 0.8 / aspect)), 1.5, 1.2);
        }
        try {
          const f = botFrame(sc, now);
          // The 3D view at ~30 fps leaves the GPU free for pose tracking (the priority).
          if (fig && now - last3d > 30) { last3d = now; fig.setPose(f.pose, f.hands); fig.render(); }
          const ctx = cv.getContext('2d')!;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawOverlay(ctx, W, H, sc, now, f, (side) => fig ? fig.handScreen(side > 0 ? 0 : 1, W, H) : { x: W / 2 + side * W * 0.15, y: H * 0.4, r: 30 });
          // getting tagged shakes the view
          const sh = now - sc.taggedAt < 350 ? (1 - (now - sc.taggedAt) / 350) * 14 : 0;
          box.style.transform = sh ? `translate(${(Math.random() - 0.5) * sh}px, ${(Math.random() - 0.5) * sh}px)` : '';
        } catch (e) { console.error(e); }
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(id); fig?.dispose(); };
  }, [scene]);
  return (
    <div ref={wrap} className="bot-scene">
      <canvas ref={gl} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      <canvas ref={ov} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
    </div>
  );
}

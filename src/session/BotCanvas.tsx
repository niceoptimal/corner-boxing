// Full-screen pad holder: a 3D human in a ring (three.js) plus a 2D overlay canvas for
// approach rings, grades and banners. Animates at display refresh rate; how sharp and how often
// the 3D is drawn follows what the phone can spare while tracking (see lib/qualityGovernor).
import { useEffect, useRef } from 'react';
import { botFrame, drawOverlay, type BotScene } from './botDraw';
import { Figure3D } from '../three/figure';
import { KITS } from '../three/humanRig';
import { QualityGovernor } from '../lib/qualityGovernor';
import { liveMetrics, setMetrics } from '../lib/trackingMetrics';

export function BotCanvas({ scene }: { scene: React.MutableRefObject<BotScene> }) {
  const wrap = useRef<HTMLDivElement>(null);
  const gl = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ov.current!, box = wrap.current!, ctx = cv.getContext('2d')!;
    let fig: Figure3D | null = null;
    try { fig = new Figure3D(gl.current!, { ring: true, kit: KITS.partner, lowPower: true }); } catch (e) { console.error('3D unavailable', e); }
    const gov = new QualityGovernor();
    gov.level = 2; // start modestly so the first punches are tracked at full speed, then climb if there is room
    fig?.setDetail(gov.quality.pixelRatio);
    const input = { tracking: false, trackingFps: 0, cameraFps: 0 };
    let id = 0, last3d = 0, prevNow = 0, drawn = 0, countT = 0, shaking = false, lastError = '';
    let W = 0, H = 0, dpr = 1;

    // Sizes come from an observer: reading them every frame would force a layout each time.
    const measure = () => {
      const w = box.clientWidth, h = box.clientHeight, d = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h || (w === W && h === H && d === dpr)) return;
      W = w; H = h; dpr = d;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      fig?.resize(W, H);
      // frame his upper body and the mitts; back off on narrow (portrait) screens
      fig?.setView(0, Math.min(4.6, 2.5 * Math.max(1, 0.8 / (W / H))), 1.5, 1.2);
      last3d = 0; // resizing clears the picture: draw again straight away
    };
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    measure();
    const handAt = (side: number) => fig ? fig.handScreen(side > 0 ? 0 : 1, W, H) : { x: W / 2 + side * W * 0.15, y: H * 0.4, r: 30 };

    const loop = () => {
      id = requestAnimationFrame(loop);
      const now = performance.now();
      const gap = prevNow ? now - prevNow : 16;
      prevNow = now;
      if (!W) return;
      input.tracking = liveMetrics.active && !liveMetrics.simulated;
      input.trackingFps = liveMetrics.fps; input.cameraFps = liveMetrics.cameraFps;
      gov.best = input.tracking && liveMetrics.thread === 'main' ? 2 : 0;
      if (gov.frame(now, gap, input)) { fig?.setDetail(gov.quality.pixelRatio); last3d = 0; }
      const sc = scene.current;
      try {
        const f = botFrame(sc, now);
        if (fig && now - last3d >= gov.quality.minGap) { last3d = now; drawn++; fig.setPose(f.pose, f.hands); fig.render(); }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawOverlay(ctx, W, H, sc, now, f, handAt);
        // getting tagged shakes the view
        const sh = now - sc.taggedAt < 350 ? (1 - (now - sc.taggedAt) / 350) * 14 : 0;
        if (sh || shaking) { shaking = !!sh; box.style.transform = sh ? `translate(${(Math.random() - 0.5) * sh}px, ${(Math.random() - 0.5) * sh}px)` : ''; }
      } catch (e) { if (String(e) !== lastError) { lastError = String(e); console.error(e); } } // once, not 60 times a second
      if (now - countT >= 1000) { setMetrics({ botLevel: gov.level, botFps: countT ? (drawn * 1000) / (now - countT) : 0 }); drawn = 0; countT = now; }
    };
    id = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(id); ro.disconnect(); fig?.dispose(); setMetrics({ botLevel: 0, botFps: 0 }); };
  }, [scene]);
  return (
    <div ref={wrap} className="bot-scene">
      <canvas ref={gl} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      <canvas ref={ov} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
    </div>
  );
}

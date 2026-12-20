// The pad holder, live in 3D, idling with his mitts up. Drawn at a low frame rate (it's decoration),
// and not at all while it is scrolled away or the app is in the background.
import { useEffect, useRef } from 'react';
import { Figure3D } from '../three/figure';
import { KITS } from '../three/humanRig';
import { botFrame, type BotScene } from '../session/botDraw';

export function PadHolderPreview({ stance, height = 190 }: { stance: 'orthodox' | 'southpaw'; height?: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let fig: Figure3D;
    try { fig = new Figure3D(cv.current!, { kit: KITS.partner, lowPower: true }); } catch { return; }
    fig.setDetail(1.75);
    const sc: BotScene = { stance, beatMs: 600, combo: null, tellAmp: 1, labelTells: false, taggedAt: -1e9, banner: null, resting: false };
    let raf = 0, last = 0, w = 0, h = 0, visible = true;
    const io = new IntersectionObserver((e) => { visible = e[e.length - 1].isIntersecting; });
    io.observe(cv.current!);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden || now - last < 32) return;
      last = now;
      const c = cv.current;
      if (!c) return;
      if (c.clientWidth !== w || c.clientHeight !== h) {
        w = c.clientWidth; h = c.clientHeight;
        fig.resize(w, h);
        fig.setView(-18, 2.7, 1.45, 1.22);
      }
      const f = botFrame(sc, now);
      fig.setPose(f.pose, f.hands);
      fig.render();
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); io.disconnect(); fig.dispose(); };
  }, [stance]);
  return <canvas ref={cv} className="pad-preview" style={{ height }} />;
}

// Full-screen canvas that animates the pad-holder bot at display refresh rate.
import { useEffect, useRef } from 'react';
import { drawBot, type BotScene } from './botDraw';

export function BotCanvas({ scene }: { scene: React.MutableRefObject<BotScene> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let id = 0;
    const loop = () => {
      const cv = ref.current;
      if (cv) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const W = cv.clientWidth, H = cv.clientHeight;
        if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
        const ctx = cv.getContext('2d')!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        try { drawBot(ctx, W, H, scene.current, performance.now()); } catch (e) { console.error(e); }
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [scene]);
  return <canvas ref={ref} className="bot-scene" />;
}

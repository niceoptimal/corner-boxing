// An opponent punishing the mistake on the user's own movement (or failing to, once it is fixed).
// The choreography is in three/duel.ts, the drawing in three/duelScene.ts.
import { useEffect, useRef, useState } from 'react';
import type { CounterReplayProps } from '../three/counterTypes';
import { DuelScene } from '../three/duelScene';

export function CounterReplay({ script, mode, speed, playing, view, onPhase, onEnd, onTiming, height = 360 }: CounterReplayProps) {
  const cv = useRef<HTMLCanvasElement>(null), scene = useRef<DuelScene | null>(null);
  const live = useRef({ speed, playing, onPhase, onEnd, onTiming, over: false }), drag = useRef<number | null>(null);
  const [failed, setFailed] = useState(false), [shown, setShown] = useState(false);
  // pressing play after the end starts again
  if (playing && !live.current.playing && live.current.over) { live.current.over = false; scene.current?.restart(); }
  Object.assign(live.current, { speed, playing, onPhase, onEnd, onTiming });

  useEffect(() => {
    const el = cv.current!; let s: DuelScene;
    try { s = scene.current = new DuelScene(el, () => setShown(true)); } catch { setFailed(true); return; }
    s.onPhase = (p) => live.current.onPhase?.(p);
    s.onEnd = () => { live.current.over = true; live.current.onEnd?.(); };
    let raf = 0, last = performance.now(), w = 0, h = 0, seen = true;
    const io = new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; }); io.observe(el);
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const gap = now - last, dt = Math.min(50, gap); last = now;
      if (s.failed) { cancelAnimationFrame(raf); setFailed(true); return; }
      if (!seen || document.hidden) return;
      if (el.clientWidth !== w || el.clientHeight !== h) { w = el.clientWidth; h = el.clientHeight; if (w && h) s.fig.resize(w, h); }
      if (gap < 150) s.adapt(gap);
      if (w && h) s.frame(dt, live.current.speed, live.current.playing);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); io.disconnect(); s.dispose(); scene.current = null; };
  }, []);

  useEffect(() => {
    const s = scene.current; if (!s) return;
    live.current.over = false;
    s.load(script, mode);
    live.current.onTiming?.(s.duel!.timing);
  }, [script, mode]);

  // a short dip to black hides the jump between cameras
  useEffect(() => {
    const s = scene.current, el = cv.current; if (!s || !el || s.view === view) return;
    el.style.opacity = '0';
    const id = setTimeout(() => { s.setView(view); el.style.opacity = '1'; }, 130);
    return () => { clearTimeout(id); s.setView(view); el.style.opacity = '1'; };
  }, [view]);

  if (failed) return <div className="small muted" style={{ padding: 20, textAlign: 'center' }}>3D isn’t available on this device.</div>;
  return (
    <div style={{ height, background: '#08080b', borderRadius: 14, overflow: 'hidden' }}>
      <canvas
        ref={cv} role="img" aria-label="3D replay of an opponent countering your mistake"
        style={{ width: '100%', height: '100%', display: 'block', touchAction: 'pan-y', transition: 'opacity 130ms ease', visibility: shown ? 'visible' : 'hidden' }}
        onPointerDown={(e) => { drag.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (drag.current !== null) { scene.current?.drag(e.clientX - drag.current); drag.current = e.clientX; } }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      />
    </div>
  );
}

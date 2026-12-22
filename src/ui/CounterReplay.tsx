// An opponent punishing the mistake on the user's own movement (or failing to, once it is fixed):
// in a ring with a figure of the user, or (view 'film') on the user's own video.
// The choreography is in three/duel.ts, the drawing in three/duelScene.ts.
import { useEffect, useRef, useState } from 'react';
import type { CounterReplayProps } from '../three/counterTypes';
import { DuelScene } from '../three/duelScene';
import { useSeen } from './screen';

export function CounterReplay({ script, mode, speed, playing, view, film = null, onPhase, onEnd, onTiming, onFilmError, onHit, height = 360 }: CounterReplayProps) {
  const cv = useRef<HTMLCanvasElement>(null), scene = useRef<DuelScene | null>(null), video = useRef<HTMLVideoElement>(null), stage = useRef<HTMLDivElement>(null), flash = useRef<HTMLDivElement>(null);
  const live = useRef({ speed, playing, view, onPhase, onEnd, onTiming, onFilmError, onHit, over: false }), drag = useRef<number | null>(null);
  const front = useSeen();
  const [failed, setFailed] = useState(false), [shown, setShown] = useState(false);
  // pressing play after the end starts again
  if (playing && !live.current.playing && live.current.over) { live.current.over = false; scene.current?.restart(); }
  Object.assign(live.current, { speed, playing, view, onPhase, onEnd, onTiming, onFilmError, onHit });

  useEffect(() => {
    const el = cv.current!; let s: DuelScene;
    try { s = scene.current = new DuelScene(el, () => setShown(true)); } catch { setFailed(true); return; }
    s.view = live.current.view;
    s.onPhase = (p) => live.current.onPhase?.(p);
    s.onEnd = () => { live.current.over = true; live.current.onEnd?.(); };
    s.onHit = (h) => live.current.onHit?.(h);
    let raf = 0, last = performance.now(), w = 0, h = 0, seen = true, dressed = '', told = false;
    const io = new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; if (!seen) s.sync?.pause(); }); io.observe(el);
    const hide = () => { if (document.hidden) s.sync?.pause(); }; document.addEventListener('visibilitychange', hide);
    const dress = () => { // where the video lies under the canvas, mirrored like the preview the user knows
      const onFilm = s.view === 'film' && s.filmable, v = video.current, k = s.crop, q = s.shake, st = stage.current!;
      const key = onFilm ? `${k.w}|${k.h}|${k.left}|${k.top}` : '';
      if (key !== dressed) {
        dressed = key;
        if (v) { v.style.visibility = onFilm ? 'visible' : 'hidden'; if (onFilm) for (const [n, x] of [['left', k.left], ['top', k.top], ['width', k.w], ['height', k.h]] as const) v.style.setProperty(n, `${x}px`, 'important'); }
      }
      st.style.transform = onFilm ? `scaleX(-1) translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px) rotate(${q.r.toFixed(4)}rad)` : '';
      flash.current!.style.opacity = onFilm ? q.flash.toFixed(3) : '0';
      el.style.visibility = !s.ready || (onFilm && s.sync && !s.sync.shown) ? 'hidden' : 'visible';
      if (!told && s.view === 'film' && (s.sync?.failed || (s.duel && s.sync && !s.filmable))) { told = true; live.current.onFilmError?.(); }
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const gap = now - last, dt = Math.min(50, gap); last = now;
      if (s.failed) { cancelAnimationFrame(raf); setFailed(true); return; }
      if (!seen || !front.current || document.hidden) { s.sync?.pause(); return; }
      if (el.clientWidth !== w || el.clientHeight !== h) { w = el.clientWidth; h = el.clientHeight; if (w && h) s.fig.resize(w, h); }
      if (gap < 150) s.adapt(gap);
      if (w && h) { s.frame(dt, live.current.speed, live.current.playing); dress(); }
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); io.disconnect(); document.removeEventListener('visibilitychange', hide); s.dispose(); scene.current = null; };
  }, []);

  useEffect(() => {
    const s = scene.current; if (!s) return;
    live.current.over = false;
    s.load(script, mode);
    s.setFilm(film, video.current); s.restart();
    live.current.onTiming?.(s.duel!.timing);
  }, [script, mode, film]);

  // a short dip to black hides the jump between cameras
  useEffect(() => {
    const s = scene.current, el = stage.current; if (!s || !el || s.view === view) return;
    el.style.opacity = '0';
    const id = setTimeout(() => { s.setView(view); el.style.opacity = '1'; }, 130);
    return () => { clearTimeout(id); s.setView(view); el.style.opacity = '1'; };
  }, [view]);

  if (failed) return <div className="small muted" style={{ padding: 20, textAlign: 'center' }}>3D isn’t available on this device.</div>;
  return (
    <div style={{ position: 'relative', height, background: '#08080b', borderRadius: 14, overflow: 'hidden' }}>
      <div ref={stage} style={{ position: 'absolute', inset: 0, transition: 'opacity 130ms ease' }}>
        {film && <video ref={video} src={film.url} muted playsInline preload="auto" aria-hidden style={{ position: 'absolute', inset: 'auto', objectFit: 'fill', transform: 'none', visibility: 'hidden' }} />}
        <canvas
          ref={cv} role="img" aria-label={view === 'film' ? 'Your video with an opponent countering your mistake' : '3D replay of an opponent countering your mistake'}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', touchAction: 'pan-y', visibility: shown ? 'visible' : 'hidden' }}
          onPointerDown={(e) => { drag.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (drag.current !== null) { scene.current?.drag(e.clientX - drag.current); drag.current = e.clientX; } }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        />
      </div>
      <div ref={flash} style={{ position: 'absolute', inset: 0, background: '#fff', opacity: 0, pointerEvents: 'none' }} />
    </div>
  );
}

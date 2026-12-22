// Plays one recorded moment in slow motion, over and over: the real video with the skeleton on it,
// or (without a video) the 3D figure doing exactly what you did. The part that goes wrong turns red.
import { useEffect, useRef, useState } from 'react';
import { Pause, Play, StepBack, StepForward } from 'lucide-react';
import { Figure3D } from '../../three/figure';
import { BONES } from '../../engine/landmarks';
import type { Clip, P3 } from './clip';
import { useSeen } from '../../ui/screen';

export interface Film { url: string; /** where the clip starts in the video, ms */ startMs: number }
export type Speed = 0.25 | 0.5 | 1;
/** how long the picture stands still before it starts again */
const PAUSE_MS = 600;

/** The figure stands on the floor of its scene, whatever the hips were doing. */
export function grounded(w: Record<number, P3>): Record<number, P3> {
  let low = -Infinity;
  for (const i of [27, 28, 29, 30, 31, 32]) if (w[i]) low = Math.max(low, w[i].y);
  const dy = 0.89 - low, out: Record<number, P3> = {};
  for (const k in w) out[k] = { x: w[k].x, y: w[k].y + dy, z: w[k].z };
  return out;
}

export function ClipPlayer({ clip, parts, badFrom, badTo, film, height, compact = false }: {
  clip: Clip; parts: number[]; badFrom: number; badTo: number; film: Film | null; height: number; /** just the picture */ compact?: boolean;
}) {
  const box = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null), video = useRef<HTMLVideoElement>(null), bar = useRef<HTMLDivElement>(null);
  const seen = useSeen();
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<Speed>(0.25);
  const [three, setThree] = useState(!film);
  const [failed, setFailed] = useState(false);
  const useFilm = !!film && !three && !failed;
  const s = useRef({ t: 0, hold: 0, playing, speed, az: 24, drag: null as null | { x: number; az: number } });
  s.current.playing = playing; s.current.speed = speed;
  const dur = clip.durationMs;

  useEffect(() => {
    const cv = box.current!, o = over.current!, v = video.current, st = s.current;
    const red = new Set(parts), none = new Set<number>();
    let fig: Figure3D | null = null;
    if (!useFilm) {
      try { fig = new Figure3D(cv, { mirror: true, lowPower: compact }); fig['markerMat'].color.set(0xff3b3b); } catch { setFailed(true); return; }
    }
    let raf = 0, last = performance.now(), drawn = '';
    const ctx = o.getContext('2d')!;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(100, now - last); last = now;
      if (!seen.current) { if (v && !v.paused) v.pause(); return; }
      if (useFilm && v) {
        if (v.readyState >= 2 && !v.seeking) {
          const at = v.currentTime * 1000 - film!.startMs;
          if (st.playing) {
            if (at >= dur || at < -400 || v.ended) { v.pause(); st.hold += dt; if (st.hold > PAUSE_MS) { st.hold = 0; v.currentTime = Math.max(0, film!.startMs) / 1000; } }
            else { if (v.playbackRate !== st.speed) v.playbackRate = st.speed; if (v.paused) v.play().catch(() => setFailed(true)); }
            st.t = Math.max(0, Math.min(dur, at));
          } else { if (!v.paused) v.pause(); if (Math.abs(at - st.t) > 6) v.currentTime = Math.max(0, film!.startMs + st.t) / 1000; }
        }
      } else if (st.playing) {
        if (st.t >= dur) { st.hold += dt; if (st.hold > PAUSE_MS) { st.hold = 0; st.t = 0; } } else st.t = Math.min(dur, st.t + dt * st.speed);
      }
      const t = st.t, bad = t >= badFrom - 40 && t <= badTo + 40;
      const W = o.clientWidth, H = o.clientHeight, key = `${t.toFixed(0)}|${W}|${H}|${st.az}|${v?.videoWidth ?? 0}`;
      if (bar.current) bar.current.style.setProperty('--t', `${(t / dur) * 100}%`);
      if (fig) {
        // markers pulse while something is wrong, so keep drawing then
        if (key === drawn && !bad && fig.rig) return;
        fig.resize(W, H);
        fig.setView(st.az, compact ? 3.5 : 3.3, 1.2, 0.95);
        fig.setPose(grounded(clip.world(t)) as never, undefined, bad ? red : none);
        fig.render();
      } else if (key !== drawn) {
        const dpr = Math.min(2, devicePixelRatio || 1);
        if (o.width !== Math.round(W * dpr)) o.width = Math.round(W * dpr);
        if (o.height !== Math.round(H * dpr)) o.height = Math.round(H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
        const vw = v?.videoWidth || clip.aspect * 1000, vh = v?.videoHeight || 1000, k = Math.min(W / vw, H / vh), ox = (W - vw * k) / 2, oy = (H - vh * k) / 2;
        const p = clip.image(t), X = (i: number) => ox + (1 - p[i].x) * vw * k, Y = (i: number) => oy + p[i].y * vh * k;
        ctx.lineCap = 'round';
        for (const [a, b] of BONES) {
          if (!p[a] || !p[b] || p[a].v < 0.4 || p[b].v < 0.4) continue;
          const r = bad && red.has(a) && red.has(b);
          ctx.strokeStyle = r ? '#ff3b3b' : 'rgba(46,230,138,.9)'; ctx.lineWidth = r ? 7 : 3.5;
          ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(b), Y(b)); ctx.stroke();
        }
        if (bad && red.has(0) && p[0].v > 0.4) { ctx.strokeStyle = '#ff3b3b'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(X(0), Y(0), Math.max(12, Math.abs(X(11) - X(12)) * 0.35), 0, 7); ctx.stroke(); }
      }
      drawn = key;
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); v?.pause(); fig?.dispose(); };
  }, [clip, parts, badFrom, badTo, film, useFilm, dur, compact, seen]);

  const to = (t: number) => { setPlaying(false); s.current.t = Math.max(0, Math.min(dur, t)); };
  const scrub = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); to(((e.clientX - r.left) / r.width) * dur); };
  const step = (d: 1 | -1) => to(clip.time(Math.max(0, Math.min(clip.n - 1, clip.frameAt(s.current.t + 1) + d))));
  const turn = {
    onPointerDown: (e: React.PointerEvent) => { if (useFilm) return; e.currentTarget.setPointerCapture(e.pointerId); s.current.drag = { x: e.clientX, az: s.current.az }; },
    onPointerMove: (e: React.PointerEvent) => { const d = s.current.drag; if (d) s.current.az = d.az + (e.clientX - d.x) * 0.5; },
    onPointerUp: () => { s.current.drag = null; }, onPointerCancel: () => { s.current.drag = null; },
  };
  return (
    <div className="mr-player">
      <div className="mr-view" style={{ height }} {...turn}>
        <canvas key={useFilm ? 'v' : '3d'} ref={box} />
        {film && <video ref={video} src={film.url} muted playsInline preload="auto" style={{ visibility: useFilm ? 'visible' : 'hidden' }} onLoadedMetadata={(e) => { e.currentTarget.currentTime = Math.max(0, film.startMs) / 1000; }} onError={() => setFailed(true)} />}
        <canvas ref={over} className="over" />
        {!compact && film && !failed && <button className="chip tap mr-switch" onClick={() => setThree(!three)}>{three ? 'Show video' : 'Show 3D'}</button>}
      </div>
      {!compact && (<>
        <div className="mr-bar" ref={bar} role="slider" tabIndex={0} aria-label="Position in the replay" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(s.current.t)}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); scrub(e); }} onPointerMove={(e) => { if (e.buttons) scrub(e); }}
          onKeyDown={(e) => { const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (k) { e.preventDefault(); step(k); } }}>
          <i className="track" /><i className="bad" style={{ left: `${(badFrom / dur) * 100}%`, width: `${Math.max(1.5, ((badTo - badFrom) / dur) * 100)}%` }} /><i className="knob" />
        </div>
        <div className="mr-ctl">
          <button className="icon-btn" aria-label="One picture back" onClick={() => step(-1)}><StepBack size={20} /></button>
          <button className="play-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}</button>
          <button className="icon-btn" aria-label="One picture on" onClick={() => step(1)}><StepForward size={20} /></button>
          <SpeedPick speed={speed} onChange={setSpeed} />
        </div>
      </>)}
    </div>
  );
}

export function SpeedPick({ speed, onChange }: { speed: Speed; onChange: (s: Speed) => void }) {
  return <button className="chip tap mr-speed" aria-label={`Speed ${speed}, tap to change`} onClick={() => onChange(speed === 0.25 ? 0.5 : speed === 0.5 ? 1 : 0.25)}>{speed === 0.25 ? '¼×' : speed === 0.5 ? '½×' : '1×'}</button>;
}

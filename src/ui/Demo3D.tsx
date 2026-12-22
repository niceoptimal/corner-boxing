import { Pause, Play } from 'lucide-react';
// 3D lesson demo: the fighter performs the moves, with slow motion and freeze-frame
// highlights (pause, glow the body parts that matter, show the coaching point). Drag to rotate.
import { useEffect, useRef, useState } from 'react';
import { Figure3D, type HandStyle } from '../three/figure';
import type { DemoMove } from './StickFigure';
import { useSeen } from './screen';
import { moveTiming, palmUp, sampleMove } from '../three/technique';
import { DEMO_NOTES, mirrorIdx, type DemoNote } from '../content/demoNotes';

const PAUSE_MS = 2200;
const NO_JOINTS = new Set<number>();

const LABEL: Record<DemoMove, string> = {
  guard: 'Guard', jab: 'Jab (1)', cross: 'Cross (2)', leadHook: 'Lead hook (3)', rearHook: 'Rear hook (3)', leadUppercut: 'Lead uppercut (4)', rearUppercut: 'Rear uppercut (4)',
  jabBody: 'Jab to the body (1B)', crossBody: 'Cross to the body (2B)', leadHookBody: 'Lead hook to the body (3B)', rearHookBody: 'Rear hook to the body (3B)',
  slipLeft: 'Slip left', slipRight: 'Slip right', roll: 'Roll', duck: 'Duck', pullBack: 'Pull back', pivot: 'Pivot', stepBack: 'Step back',
};

/** `compact`: just the fighter on a transparent background, looping (for live screens like calibration).
 * `fullBody`: with `compact`, frames him from head to boots (for moves where the feet matter). */
export function Demo3D({ moves, southpaw = false, height = 360, compact = false, fullBody = false }: { moves: DemoMove[]; southpaw?: boolean; height?: number; compact?: boolean; fullBody?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null), seen = useSeen();
  const [speed, setSpeed] = useState(1);
  const [highlights, setHighlights] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [note, setNote] = useState<{ text: string; move: string } | null>(null);
  const [moveLabel, setMoveLabel] = useState(LABEL[moves[0]]);
  const [failed, setFailed] = useState(false);
  const ctl = useRef({ speed, highlights, playing, az: -32, drag: null as null | { x: number; az: number }, skip: false });
  ctl.current.speed = speed; ctl.current.highlights = highlights && !compact; ctl.current.playing = playing;
  // callers often pass a fresh array each render: only a real change restarts the demo
  const key = moves.join();

  useEffect(() => {
    const cv = canvasRef.current!;
    let fig: Figure3D;
    try { fig = new Figure3D(cv, { mirror: true, lowPower: compact }); } catch { setFailed(true); return; }
    if (compact) fig.setDetail(1.5);
    let lastDraw = 0, w = 0, h = 0, az = ctl.current.az, visible = true, life = 0;
    const io = new IntersectionObserver((e) => { visible = e[e.length - 1].isIntersecting; });
    io.observe(cv);
    const left: HandStyle = { kind: 'glove' }, right: HandStyle = { kind: 'glove' }, hands = { left, right };
    const seq = (key.split(',') as DemoMove[]).map((m) => ({ m, time: moveTiming(m), notes: (DEMO_NOTES[m] ?? []).map((n) => ({ ...n, set: new Set(southpaw ? n.joints.map(mirrorIdx) : n.joints) })) }));
    let mi = 0, local = 0, lastNow = performance.now(), pauseUntil = 0, pausedNote: (DemoNote & { set: Set<number> }) | null = null, lastU = 0;
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(100, now - lastNow); lastNow = now;
      if (!visible || !seen.current || document.hidden) return;
      const c = ctl.current;
      const W = cv.clientWidth, H = cv.clientHeight;
      if (W !== w || H !== h) { w = W; h = H; fig.resize(W, H); }
      az += (c.az - az) * (c.drag ? 1 : Math.min(1, dt / 140)); // the angle buttons swing the camera round
      if (compact) fig.setView(-24, fullBody ? 4.0 * Math.max(1, 0.62 * H / Math.max(1, W)) : 3.0, 1.3, fullBody ? 0.9 : 1.02); else fig.setView(az, 3.55, 1.3, 0.9);
      const cur = seq[mi];
      if (c.skip) { c.skip = false; pauseUntil = 0; }
      if (pausedNote && now >= pauseUntil) { pausedNote = null; setNote(null); }
      const running = c.playing && !pausedNote;
      if (running) local += dt * c.speed;
      // time → progress u (0..1 out, 1 hold, 1..2 back)
      const { out: OUT, hold: HOLD, back: BACK, rest: REST } = cur.time;
      let u: number;
      if (local < OUT) u = local / OUT;
      else if (local < OUT + HOLD) u = 1;
      else if (local < OUT + HOLD + BACK) u = 1 + (local - OUT - HOLD) / BACK;
      else u = 2;
      // freeze-frame highlight: stop when the progress passes a note
      if (c.highlights && !pausedNote) {
        const n = cur.notes.find((x) => x.at > lastU && x.at <= u);
        if (n) { pausedNote = n; pauseUntil = now + PAUSE_MS; setNote({ text: n.text, move: LABEL[cur.m] }); }
      }
      lastU = u;
      // between moves he keeps breathing and bouncing; during a move the body belongs to the move
      const idle = u <= 0 || u >= 2 || cur.m === 'guard' ? 1 : 0;
      life += (idle - life) * Math.min(1, dt / 160);
      const pose = sampleMove(cur.m, u, southpaw, { t: now / 1000, amount: pausedNote ? 0 : life });
      const up = palmUp(cur.m, u), lead = cur.m.startsWith('lead') !== southpaw; // uppercuts: palm faces you
      for (const [st, s, on] of [[left, 1, lead], [right, -1, !lead]] as const) {
        st.palm = on && up > 0 ? { x: -s * 0.85 * (1 - up), y: 0.1, z: 0.55 + 0.45 * up } : undefined;
      }
      fig.setPose(pose, hands, pausedNote ? pausedNote.set : NO_JOINTS);
      // compact demos share the GPU with live tracking: ~30 fps is plenty
      if (!compact || now - lastDraw > 32) { lastDraw = now; fig.render(); }
      if (local >= OUT + HOLD + BACK + REST) {
        local = 0; lastU = 0;
        mi = (mi + 1) % seq.length;
        setMoveLabel(LABEL[seq[mi].m]);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); io.disconnect(); fig.dispose(); };
  }, [key, southpaw, compact, fullBody, seen]);

  if (failed) return <div className="small muted" style={{ padding: 20, textAlign: 'center' }}>3D isn’t available on this device.</div>;

  const onDown = (e: React.PointerEvent) => { ctl.current.drag = { x: e.clientX, az: ctl.current.az }; (e.target as HTMLElement).setPointerCapture(e.pointerId); };
  const onMove = (e: React.PointerEvent) => { const d = ctl.current.drag; if (d) ctl.current.az = Math.max(-170, Math.min(170, d.az - (e.clientX - d.x) * 0.5)); };
  const onUp = () => { ctl.current.drag = null; };

  if (compact) return <canvas ref={canvasRef} style={{ width: '100%', height, display: 'block' }} />;

  return (
    <div>
      <div style={{ position: 'relative', height, borderRadius: 14, overflow: 'hidden', background: 'radial-gradient(circle at 50% 35%, #2a2610, #0c0c0e 70%)' }}>
        <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none' }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        <div style={{ position: 'absolute', left: 12, top: 10, fontFamily: 'var(--display)', fontStyle: 'italic', fontWeight: 900, textTransform: 'uppercase', fontSize: 20, textShadow: '0 2px 8px #000' }}>
          {moveLabel}{speed < 1 && <span style={{ color: 'var(--accent)', marginLeft: 8, fontSize: 14 }}>SLOW-MO {speed === 0.5 ? '½×' : '¼×'}</span>}
        </div>
        {note && (
          <button onClick={() => { ctl.current.skip = true; }} style={{ position: 'absolute', left: 10, right: 10, bottom: 10, background: 'rgba(0,0,0,.78)', border: '2px solid var(--accent)', borderRadius: 12, padding: '10px 12px', color: '#fff', fontWeight: 800, fontSize: 16, textAlign: 'left', cursor: 'pointer' }}>
            <span style={{ color: 'var(--accent)' }}>● </span>{note.text}
          </button>
        )}
        <div className="small muted" style={{ position: 'absolute', right: 10, top: 12, fontSize: 15 }}>Drag to rotate</div>
      </div>
      <div className="row wrap" style={{ gap: 8, marginTop: 10, justifyContent: 'center' }}>
        <button className="btn" onClick={() => setPlaying((p) => !p)} style={{ minWidth: 70 }}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
        {[1, 0.5, 0.25].map((s) => (
          <button key={s} className={`btn ${speed === s ? 'primary' : ''}`} onClick={() => setSpeed(s)}>{s === 1 ? '1×' : s === 0.5 ? '½×' : '¼×'}</button>
        ))}
        <button className={`btn ${highlights ? 'primary' : ''}`} onClick={() => setHighlights((h) => !h)}>Highlights</button>
        <button className="btn" onClick={() => { ctl.current.az = Math.abs(ctl.current.az) > 60 ? 0 : -90; }}>{'Side / front'}</button>
      </div>
    </div>
  );
}

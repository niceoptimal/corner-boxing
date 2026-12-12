import { Pause, Play } from 'lucide-react';
// 3D lesson demo: a low-poly fighter performs the moves, with slow motion and freeze-frame
// highlights (pause, glow the body parts that matter, show the coaching point). Drag to rotate.
import { useEffect, useRef, useState } from 'react';
import { Figure3D } from '../three/figure';
import { blend, type Pose } from '../engine/synthPose';
import type { DemoMove } from './StickFigure';
import { techniqueKeys } from '../three/technique';
import { DEMO_NOTES, mirrorIdx, type DemoNote } from '../content/demoNotes';

const OUT = 700, HOLD = 300, BACK = 600, REST = 450;
const PAUSE_MS = 2200;
const ease = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

function poseAt(keys: Pose[], u: number): Pose {
  const n = keys.length - 1;
  if (n <= 0) return keys[0];
  if (u <= 1) { const s = ease(u) * n; const i = Math.min(n - 1, Math.floor(s)); return blend(keys[i], keys[i + 1], s - i); }
  return blend(keys[n], keys[0], ease(u - 1));
}

const LABEL: Record<DemoMove, string> = {
  guard: 'Guard', jab: 'Jab (1)', cross: 'Cross (2)', leadHook: 'Lead hook (3)', rearHook: 'Rear hook (4)', leadUppercut: 'Lead uppercut (5)', rearUppercut: 'Rear uppercut (6)',
  jabBody: 'Jab to the body (1B)', crossBody: 'Cross to the body (2B)', leadHookBody: 'Lead hook to the body (3B)', rearHookBody: 'Rear hook to the body (4B)',
  slipLeft: 'Slip left', slipRight: 'Slip right', roll: 'Roll', duck: 'Duck', pullBack: 'Pull back', pivot: 'Pivot', stepBack: 'Step back',
};

/** `compact`: just the fighter on a transparent background, looping (for live screens like calibration). */
export function Demo3D({ moves, southpaw = false, height = 360, compact = false }: { moves: DemoMove[]; southpaw?: boolean; height?: number; compact?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [speed, setSpeed] = useState(1);
  const [highlights, setHighlights] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [note, setNote] = useState<{ text: string; move: string } | null>(null);
  const [moveLabel, setMoveLabel] = useState(LABEL[moves[0]]);
  const [failed, setFailed] = useState(false);
  const ctl = useRef({ speed, highlights, playing, az: 28, drag: null as null | { x: number; az: number }, skip: false });
  ctl.current.speed = speed; ctl.current.highlights = highlights && !compact; ctl.current.playing = playing;

  useEffect(() => {
    const cv = canvasRef.current!;
    let fig: Figure3D;
    try { fig = new Figure3D(cv, { mirror: true, lowPower: compact }); } catch { setFailed(true); return; }
    if (compact) fig.setDetail(1.5);
    let lastDraw = 0;
    const seq = moves.map((m) => ({ m, keys: techniqueKeys(m, southpaw), notes: (DEMO_NOTES[m] ?? []).map((n): DemoNote => ({ ...n, joints: southpaw ? n.joints.map(mirrorIdx) : n.joints })) }));
    let mi = 0, local = 0, lastNow = performance.now(), pauseUntil = 0, pausedNote: DemoNote | null = null, lastU = 0;
    let raf = 0;
    const frame = (now: number) => {
      const dt = Math.min(100, now - lastNow); lastNow = now;
      const c = ctl.current;
      const W = cv.clientWidth, H = cv.clientHeight;
      if (cv.width !== Math.round(W * Math.min(compact ? 1.5 : 2, devicePixelRatio || 1))) fig.resize(W, H);
      if (compact) fig.setView(-24, 3.0, 1.3, 1.02); else fig.setView(c.az, 3.3, 1.15, 0.92);
      const cur = seq[mi];
      if (c.skip) { c.skip = false; pauseUntil = 0; }
      if (pausedNote && now >= pauseUntil) { pausedNote = null; setNote(null); }
      if (c.playing && !pausedNote) local += dt * c.speed;
      // time → progress u (0..1 out, 1 hold, 1..2 back)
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
      const pose = poseAt(cur.keys, u);
      const hi = new Set<number>(pausedNote ? pausedNote.joints : []);
      fig.setPose(pose, { left: { kind: 'glove' }, right: { kind: 'glove' } }, hi);
      // compact demos share the GPU with live tracking: ~30 fps is plenty
      if (!compact || now - lastDraw > 32) { lastDraw = now; fig.render(); }
      if (local >= OUT + HOLD + BACK + REST) {
        local = 0; lastU = 0;
        mi = (mi + 1) % seq.length;
        setMoveLabel(LABEL[seq[mi].m]);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); fig.dispose(); };
  }, [moves, southpaw, compact]);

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
        <div className="small muted" style={{ position: 'absolute', right: 10, top: 12, fontSize: 11 }}>drag to rotate</div>
      </div>
      <div className="row wrap" style={{ gap: 8, marginTop: 10, justifyContent: 'center' }}>
        <button className="btn" onClick={() => setPlaying((p) => !p)} style={{ minWidth: 70 }}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
        {[1, 0.5, 0.25].map((s) => (
          <button key={s} className={`btn ${speed === s ? 'primary' : ''}`} onClick={() => setSpeed(s)}>{s === 1 ? '1×' : s === 0.5 ? '½×' : '¼×'}</button>
        ))}
        <button className={`btn ${highlights ? 'primary' : ''}`} onClick={() => setHighlights((h) => !h)}>Highlights</button>
        <button className="btn" onClick={() => { ctl.current.az = ctl.current.az > 60 ? 0 : 90; }}>{'Side / front'}</button>
      </div>
    </div>
  );
}

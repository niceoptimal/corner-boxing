import { ChevronLeft, Video } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { db, type RecordingRecord } from '../data/db';
import { BONES } from '../engine/landmarks';
import { Empty, Page, fmtDate, fmtTime } from '../ui/components';

export function Recordings() {
  const [list, setList] = useState<Omit<RecordingRecord, 'blob'>[]>([]);
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [open, setOpen] = useState<RecordingRecord | null>(null);
  const load = async () => {
    const all = await db.recordings.orderBy('date').reverse().toArray();
    setList(all.map(({ blob, ...r }) => { void blob; return r; }));
    const est = await navigator.storage?.estimate?.();
    if (est) setUsage({ used: est.usage ?? 0, quota: est.quota ?? 0 });
  };
  useEffect(() => { load(); navigator.storage?.persist?.(); }, []);
  if (open) return <Player rec={open} onClose={() => setOpen(null)} />;
  const total = list.reduce((a, r) => a + r.size, 0);
  return (
    <Page title="Recordings">
      <div className="card tight" style={{ marginBottom: 12 }}>
        <div className="row" style={{ alignItems: 'baseline', gap: 10 }}><b className="grow">Storage</b><span className="small" style={{ whiteSpace: 'nowrap' }}>{mb(total)} in recordings</span></div>
        {usage && <div className="small muted" style={{ marginTop: 2 }}>{mb(usage.used)} of {mb(usage.quota)} available space used</div>}
        {usage && <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${Math.min(100, (usage.used / Math.max(1, usage.quota)) * 100)}%` }} /></div>}
        <div className="small muted" style={{ marginTop: 6 }}>Recordings stay on this phone. Turn on “Record” before a pad, shadow or workout session.</div>
      </div>
      {!list.length && <Empty icon={<Video size={30} />} title="No recordings">Switch on “Record” before a session to review it here with your skeleton and flagged moments.</Empty>}
      {list.map((r) => (
        <div key={r.id} className="card tight row" style={{ marginBottom: 8 }}>
          <button className="grow" style={{ background: 'none', border: 0, textAlign: 'left', cursor: 'pointer' }} onClick={async () => setOpen((await db.recordings.get(r.id!))!)}>
            <b>{r.title}</b><div className="small muted">{fmtDate(r.date)} · {fmtTime(r.durationMs / 1000)} · {mb(r.size)} · {r.flags.length} flags</div>
          </button>
          <button className="btn danger" onClick={async () => { if (confirm('Delete this recording? This can’t be undone.')) { await db.recordings.delete(r.id!); load(); } }}>Delete</button>
        </div>
      ))}
    </Page>
  );
}

function Player({ rec, onClose }: { rec: RecordingRecord; onClose: () => void }) {
  const v = useRef<HTMLVideoElement>(null), c = useRef<HTMLCanvasElement>(null);
  const [url] = useState(() => URL.createObjectURL(rec.blob));
  const [t, setT] = useState(0);
  const [skeleton, setSkeleton] = useState(true);
  const dur = rec.durationMs;
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const video = v.current, cv = c.current;
      if (video && cv) {
        const ms = video.currentTime * 1000;
        setT(ms);
        const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
        if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
        const ctx = cv.getContext('2d')!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
        const p = nearest(rec.poses, ms);
        const vw = video.videoWidth || 640, vh = video.videoHeight || 480;
        const s = Math.min(W / vw, H / vh), ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
        const flagNear = rec.flags.some((f) => Math.abs(f.t - ms) < 700);
        if (skeleton && p && p.p.length) {
          const P = (i: number) => ({ x: ox + (1 - p.p[i * 3]) * vw * s, y: oy + p.p[i * 3 + 1] * vh * s, v: p.p[i * 3 + 2] });
          ctx.lineCap = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = flagNear ? '#ff3b3b' : '#22e07a';
          for (const [a, b] of BONES) { const A = P(a), B = P(b); if (A.v < 0.4 || B.v < 0.4) continue; ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [rec, skeleton]);
  const seek = (ms: number) => { if (v.current) v.current.currentTime = Math.max(0, ms / 1000 - 1); };
  const current = rec.flags.filter((f) => Math.abs(f.t - t) < 900);
  return (
    <div className="stage">
      <video ref={v} src={url} playsInline controls={false} style={{ transform: 'scaleX(-1)', objectFit: 'contain' }} onClick={() => (v.current?.paused ? v.current.play() : v.current?.pause())} />
      <canvas ref={c} className="overlay" style={{ pointerEvents: 'none' }} />
      {current.length > 0 && <div className="banner" style={{ fontSize: 28 }}>{current[0].label}</div>}
      <div className="hud" style={{ pointerEvents: 'none' }}>
        <div className="hud-top"><button className="back" aria-label="Back" onClick={onClose}><ChevronLeft size={22} /></button><button className="btn" onClick={() => setSkeleton(!skeleton)}>{skeleton ? 'Hide' : 'Show'} skeleton</button></div>
        <div className="grow" />
        <div className="pill" style={{ pointerEvents: 'auto' }}>
          <div className="row"><button className="btn" onClick={() => (v.current?.paused ? v.current.play() : v.current?.pause())}>⏯</button><span className="num">{fmtTime(t / 1000)} / {fmtTime(dur / 1000)}</span></div>
          <div style={{ position: 'relative', height: 34, marginTop: 8, background: '#222', borderRadius: 8 }}
            onClick={(e) => { const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * dur + 1000); }}>
            <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${(t / dur) * 100}%`, background: 'rgba(255,212,0,.35)', borderRadius: 8 }} />
            {rec.flags.map((f, i) => <div key={i} title={f.label} style={{ position: 'absolute', left: `${(f.t / dur) * 100}%`, top: 4, bottom: 4, width: 4, background: 'var(--bad)', borderRadius: 2 }} />)}
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>Red marks = auto-flagged moments (guard drops, flawed reps). Tap the bar to jump.</div>
        </div>
      </div>
    </div>
  );
}

function nearest(poses: RecordingRecord['poses'], ms: number) {
  let lo = 0, hi = poses.length - 1;
  if (hi < 0) return null;
  while (lo < hi) { const m = (lo + hi) >> 1; if (poses[m].t < ms) lo = m + 1; else hi = m; }
  return poses[lo];
}
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(b > 100 * 1024 * 1024 ? 0 : 1)} MB`;

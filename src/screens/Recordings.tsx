import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, ChevronLeft, Flag, Pause, Play, Share2, SkipBack, SkipForward, Trash2, Video } from 'lucide-react';
import { useStore } from '../app/store';
import { db, type RecordingRecord } from '../data/db';
import { BONES } from '../engine/landmarks';
import { shareBlob } from '../lib/shareFile';
import { Empty, Page, fmtDate, fmtTime, plural } from '../ui/components';
import { useScreen } from '../ui/screen';
import { askSheet, toast } from '../ui/sheet';
import { videoLimit } from '../data/settings';
import { MistakeReview, ReviewButton, useMistakes } from '../session/review/entry';

type Item = Pick<RecordingRecord, 'id' | 'date' | 'title' | 'size' | 'durationMs' | 'keep'> & { flags: number };
const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(b >= 1e8 ? 0 : 1)} MB`);
const ext = (mime: string) => (/webm/.test(mime) ? 'webm' : 'mp4');

async function confirmDelete(id: number): Promise<boolean> {
  const a = await askSheet({ title: 'Delete this recording?', body: <p>The video is only on this phone, so this can’t be undone.</p>, actions: [{ value: 'yes', label: 'Delete recording', tone: 'danger' }] });
  if (!a) return false;
  try { await db.recordings.delete(id); toast('Recording deleted'); return true; } catch { toast('Couldn’t delete it. Try again.', 'bad'); return false; }
}

export function Recordings() {
  const { go, settings } = useStore();
  const [list, setList] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [free, setFree] = useState<number | null>(null);
  const [open, setOpen] = useState<RecordingRecord | null>(null);
  const load = useCallback(async () => {
    try {
      // One at a time: holding every skeleton track in memory at once could take hundreds of MB.
      const out: Item[] = [];
      await db.recordings.orderBy('date').reverse().each((r) => { out.push({ id: r.id, date: r.date, title: r.title, size: r.size, durationMs: r.durationMs, keep: r.keep, flags: r.flags?.length ?? 0 }); });
      setList(out);
    } catch (e) { console.error(e); setFailed(true); }
    const est = await navigator.storage?.estimate?.().catch(() => null);
    if (est?.quota) setFree(Math.max(0, est.quota - (est.usage ?? 0)));
  }, []);
  useEffect(() => { load(); }, [load]);
  const show = async (id: number) => {
    const r = await db.recordings.get(id).catch(() => undefined);
    if (r?.blob) setOpen(r); else toast('This recording can’t be opened', 'bad');
  };
  const keep = async (r: RecordingRecord) => {
    const on = r.keep ? undefined : (1 as const);
    try { await db.recordings.update(r.id!, { keep: on }); setOpen({ ...r, keep: on }); toast(on ? 'Kept until you delete it' : 'Can be removed when space runs short'); } catch { toast('Couldn’t save that. Try again.', 'bad'); }
  };
  if (open) return <Player rec={open} onClose={() => setOpen(null)} onKeep={async () => { await keep(open); load(); }} onDelete={async () => { if (await confirmDelete(open.id!)) { setOpen(null); load(); } }} />;
  const total = list?.reduce((a, r) => a + r.size, 0) ?? 0;
  return (
    <Page title="Recordings">
      {failed && <Empty icon={<Video size={30} />} title="Couldn’t read your recordings">Close the app fully and open it again.</Empty>}
      {list?.length === 0 && <Empty icon={<Video size={30} />} title="No recordings yet">Switch on “Film my sessions” before pads, shadowboxing or a workout. You’ll get the video here with your skeleton drawn on it and every mistake marked.<br /><button className="btn primary" onClick={() => go({ name: 'shadow' })}>Go to shadowboxing</button></Empty>}
      {!!list?.length && (<>
        <p className="small muted">{plural(list.length, 'recording')}, {mb(total)}. They stay on this phone{free !== null ? `, which has about ${mb(free)} left for the app` : ''}. Above {mb(videoLimit(settings))} the oldest are removed, except the ones you keep.</p>
        <div className="card list">
          {list.map((r) => (
            <div key={r.id} className="list-pair">
              <button className="list-row" onClick={() => show(r.id!)}>
                <span className="icon-tile plain"><Play size={16} fill="currentColor" /></span>
                <span className="grow"><b className="clip">{r.keep && <Bookmark size={13} fill="currentColor" aria-label="Kept" style={{ marginRight: 5, color: 'var(--accent)' }} />}{r.title}</b><span className="small muted">{fmtDate(r.date)} · {fmtTime(r.durationMs / 1000)} · {r.flags ? plural(r.flags, 'marked moment') : 'nothing marked'} · {mb(r.size)}</span></span>
              </button>
              <button className="row-del" aria-label={`Delete ${r.title}, ${fmtDate(r.date)}`} onClick={async () => { if (await confirmDelete(r.id!)) load(); }}><Trash2 size={18} /></button>
            </div>
          ))}
        </div>
      </>)}
    </Page>
  );
}

function Player({ rec, onClose, onDelete, onKeep }: { onKeep: () => void; rec: RecordingRecord; onClose: () => void; onDelete: () => void }) {
  const v = useRef<HTMLVideoElement>(null), c = useRef<HTMLCanvasElement>(null);
  const [url, setUrl] = useState('');
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [bad, setBad] = useState(false);
  const [skeleton, setSkeleton] = useState(true);
  const [slow, setSlow] = useState(false);
  const { setBack } = useScreen();
  const source = useMemo(() => (rec.key ? { recKey: rec.key } : null), [rec.key]);
  const mistakes = useMistakes(source);
  const [review, setReview] = useState(false);
  const dur = Math.max(1, rec.durationMs), flags = rec.flags ?? [], poses = rec.poses ?? [];
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => { if (review) return; setBack(() => close.current()); return () => setBack(null); }, [setBack, review]);
  useEffect(() => { const u = URL.createObjectURL(rec.blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [rec.blob]);
  useEffect(() => { if (v.current) v.current.playbackRate = slow ? 0.5 : 1; }, [slow, url]);
  useEffect(() => {
    let raf = 0, shownT = -1e9, drawn = '';
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const video = v.current, cv = c.current;
      if (!video || !cv) return;
      const ms = video.currentTime * 1000;
      if (Math.abs(ms - shownT) > 90) { shownT = ms; setT(ms); }
      const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
      const key = `${ms}|${W}|${H}|${video.videoWidth}`;
      if (key === drawn) return; // paused: nothing to redraw
      drawn = key;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      const ctx = cv.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const p = skeleton ? nearest(poses, ms) : null;
      if (!p?.p.length) return;
      const vw = video.videoWidth || 640, vh = video.videoHeight || 480, s = Math.min(W / vw, H / vh), ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
      const P = (i: number) => ({ x: ox + (1 - p.p[i * 3]) * vw * s, y: oy + p.p[i * 3 + 1] * vh * s, v: p.p[i * 3 + 2] });
      ctx.lineCap = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = flags.some((f) => Math.abs(f.t - ms) < 700) ? '#ff4646' : '#2ee68a';
      for (const [a, b] of BONES) { const A = P(a), B = P(b); if (A.v < 0.4 || B.v < 0.4) continue; ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [poses, flags, skeleton]);
  const seek = (ms: number) => { if (v.current) { v.current.currentTime = Math.max(0, Math.min(dur - 50, ms)) / 1000; setT(Math.max(0, Math.min(dur, ms))); } };
  const toggle = () => { const x = v.current; if (!x) return; if (x.paused) x.play().catch(() => setBad(true)); else x.pause(); };
  // Arrive a second early, so you see how the fault happened.
  const jump = (dir: 1 | -1) => {
    const at = flags.map((f) => Math.max(0, f.t - 1000)).sort((a, b) => a - b);
    const to = dir > 0 ? at.find((x) => x > t + 150) : [...at].reverse().find((x) => x < t - 600);
    if (to !== undefined) seek(to);
  };
  const bar = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * dur); };
  const current = flags.find((f) => Math.abs(f.t - t) < 900);
  const share = async () => { try { if (await shareBlob(rec.blob, `corner-${new Date(rec.date).toISOString().slice(0, 10)}.${ext(rec.mime)}`) === 'saved') toast('Video saved'); } catch { toast('Couldn’t share the video', 'bad'); } };
  if (review && mistakes) return <MistakeReview moments={mistakes} onClose={() => setReview(false)} />;
  return (
    <div className="stage player">
      {url && <video ref={v} src={url} playsInline preload="auto" onClick={toggle} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setBad(true)} />}
      <canvas ref={c} className="overlay" />
      {bad && <div className="overlay-screen"><b>This video can’t be played here</b><span className="muted">The file may be damaged. You can still share it and open it somewhere else.</span></div>}
      {current && !bad && <div className="player-flag" role="status"><Flag size={16} /> {current.label.charAt(0).toUpperCase() + current.label.slice(1)}</div>}
      <div className="player-top">
        <button className="icon-btn" aria-label="Back to recordings" onClick={onClose}><ChevronLeft size={22} /></button>
        <div className="grow player-title"><b className="clip">{rec.title}</b><span className="small">{fmtDate(rec.date)}</span></div>
        <button className={`icon-btn ${rec.keep ? 'accent' : ''}`} aria-pressed={!!rec.keep} aria-label="Keep this video" onClick={onKeep}><Bookmark size={20} fill={rec.keep ? 'currentColor' : 'none'} /></button>
        <button className="icon-btn" aria-label="Share video" onClick={share}><Share2 size={20} /></button>
        <button className="icon-btn" aria-label="Delete recording" onClick={onDelete}><Trash2 size={20} /></button>
      </div>
      <div className="player-panel">
        {!!mistakes?.length && <div style={{ pointerEvents: 'auto' }}><ReviewButton quiet moments={mistakes} onOpen={() => setReview(true)} /></div>}
        <div className="scrub" role="slider" tabIndex={0} aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(dur / 1000)} aria-valuenow={Math.round(t / 1000)} aria-valuetext={fmtTime(t / 1000)}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); bar(e); }} onPointerMove={(e) => { if (e.buttons) bar(e); }}
          onKeyDown={(e) => { const k = e.key === 'ArrowRight' ? 2000 : e.key === 'ArrowLeft' ? -2000 : 0; if (k) { e.preventDefault(); seek(t + k); } }}>
          <div className="scrub-track"><i style={{ transform: `scaleX(${Math.min(1, t / dur)})` }} /></div>
          {flags.map((f, i) => <span key={i} className="scrub-flag" style={{ left: `${Math.min(100, (f.t / dur) * 100)}%` }} />)}
          <span className="scrub-knob" style={{ left: `${Math.min(100, (t / dur) * 100)}%` }} />
        </div>
        <div className="row between small num"><span>{fmtTime(t / 1000)}</span><span className="muted">{flags.length ? plural(flags.length, 'marked moment') : 'Nothing marked'}</span><span>{fmtTime(dur / 1000)}</span></div>
        <div className="player-controls">
          <button className={`chip tap ${skeleton ? 'on' : ''}`} aria-pressed={skeleton} onClick={() => setSkeleton(!skeleton)}>Skeleton</button>
          <button className="icon-btn" aria-label="Previous marked moment" disabled={!flags.length} onClick={() => jump(-1)}><SkipBack size={20} /></button>
          <button className="play-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}</button>
          <button className="icon-btn" aria-label="Next marked moment" disabled={!flags.length} onClick={() => jump(1)}><SkipForward size={20} /></button>
          <button className={`chip tap ${slow ? 'on' : ''}`} aria-pressed={slow} aria-label="Half speed" onClick={() => setSlow(!slow)}>½×</button>
        </div>
      </div>
    </div>
  );
}

export function nearest(poses: RecordingRecord['poses'], ms: number) {
  let lo = 0, hi = poses.length - 1;
  if (hi < 0) return null;
  while (lo < hi) { const m = (lo + hi) >> 1; if (poses[m].t < ms) lo = m + 1; else hi = m; }
  return lo > 0 && ms - poses[lo - 1].t < poses[lo].t - ms ? poses[lo - 1] : poses[lo];
}

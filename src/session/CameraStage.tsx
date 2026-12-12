// The in-session host: camera + pose loop + Tracker + skeleton overlay + hands-free
// gestures (gassed / auto-pause / resume) + tracking messages + debug readouts + recording.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../app/store';
import { Tracker, type TrackerOutput } from '../engine/tracker';
import { BONES, LM, angle } from '../engine/landmarks';
import type { BodyPart } from '../engine/formChecks';
import type { Landmark, PoseFrame, PunchEvent, Thresholds } from '../engine/types';
import { acquireCamera, cameraErrorMessage, releaseCamera, type CameraError } from '../lib/camera';
import { getPoseLandmarker, PoseLoop } from '../lib/pose';
import { SessionRecorder } from '../lib/recorder';
import { SimLoop, simEnabled } from '../lib/simCamera';
import { keepAwake } from '../lib/wakeLock';
import { sfx } from '../lib/sfx';
import { voice } from '../lib/speech';
import { db } from '../data/db';
import { download } from '../data/backup';
import { Ring } from '../ui/components';

export type Project = (x: number, y: number) => { x: number; y: number };

export interface StageApi {
  tracker: Tracker;
  recorder: SessionRecorder | null;
  flag: (label: string) => void;
  setPaused: (p: boolean) => void;
}

interface Props {
  needFullBody?: boolean;
  boxing?: boolean;
  thresholds?: Partial<Thresholds>;
  onOutput?: (out: TrackerOutput, api: StageApi) => void;
  /** every raw (unsmoothed) pose frame, e.g. to save a recording for replay */
  onRaw?: (frame: PoseFrame | null, t: number, fps: number) => void;
  onGassed?: () => void;
  onPauseChange?: (paused: boolean) => void;
  /** extra drawing on the overlay canvas (pads etc.), in screen pixels */
  draw?: (ctx: CanvasRenderingContext2D, project: Project, out: TrackerOutput | null, w: number, h: number) => void;
  record?: { title: string } | null;
  onRecordingSaved?: (id: number) => void;
  gassedButton?: boolean;
  dim?: boolean;
  /** show tracking messages (move back, more light...) */
  messages?: boolean;
  children?: ReactNode;
  apiRef?: React.MutableRefObject<StageApi | null>;
  /** full-screen scene behind everything (e.g. the pad bot); the camera then shows as a small picture-in-picture */
  background?: ReactNode;
}

const PART_BONES: Record<BodyPart, number[]> = {
  leadArm: [], rearArm: [], head: [0, 7, 8], legs: [23, 24, 25, 26, 27, 28, 29, 30, 31, 32], torso: [11, 12, 23, 24],
};

export function CameraStage(p: Props) {
  const { settings, calib } = useStore();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'starting' | 'loading' | 'ready' | 'error'>('starting');
  const [error, setError] = useState<string>('');
  const [ui, setUi] = useState({ msg: null as string | null, gassed: 0, resume: 0, away: 0, paused: false, fps: 0 });
  const [debugText, setDebugText] = useState('');
  const propsRef = useRef(p);
  propsRef.current = p;
  const trackerRef = useRef<Tracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new Tracker({ stance: settings.stance, calib, needFullBody: p.needFullBody, boxing: p.boxing !== false, thresholds: p.thresholds as Thresholds | undefined });
  const tracker = trackerRef.current;
  const recorderRef = useRef<SessionRecorder | null>(null);
  const lastOut = useRef<TrackerOutput | null>(null);
  const lastPunch = useRef<PunchEvent | null>(null);
  const fixture = useRef<{ until: number; frames: PoseFrame[] } | null>(null);
  const loopRef = useRef<PoseLoop | null>(null);
  const apiRef = useRef<StageApi | null>(null);

  useEffect(() => { tracker.opts.needFullBody = !!p.needFullBody; tracker.opts.boxing = p.boxing !== false; }, [p.needFullBody, p.boxing, tracker]);
  useEffect(() => { if (p.thresholds) tracker.setThresholds(p.thresholds); }, [p.thresholds, tracker]);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    const api: StageApi = {
      tracker,
      get recorder() { return recorderRef.current; },
      flag: (label) => recorderRef.current?.flag(label),
      setPaused: (paused) => { tracker.gestures.setPaused(paused); setUi((u) => ({ ...u, paused })); propsRef.current.onPauseChange?.(paused); },
    };
    apiRef.current = api;
    if (p.apiRef) p.apiRef.current = api;

    (async () => {
      if (simEnabled()) {
        const sim = new SimLoop((frame, t) => onFrame(frame, t, sim as unknown as PoseLoop));
        loopRef.current = sim as unknown as PoseLoop;
        sim.start();
        setStatus('ready');
        return;
      }
      try {
        keepAwake(true);
        stream = await acquireCamera();
        if (cancelled) return;
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        setStatus('loading');
        const { lm, delegate } = await getPoseLandmarker(settings.model);
        if (cancelled) return;
        (window as unknown as { __delegate: string }).__delegate = delegate;
        if (propsRef.current.record && typeof MediaRecorder !== 'undefined') {
          try { const r = new SessionRecorder(); r.start(stream); recorderRef.current = r; } catch (e) { console.warn(e); }
        }
        const loop = new PoseLoop(v, lm, (frame, t) => onFrame(frame, t, loop));
        loopRef.current = loop;
        loop.start();
        setStatus('ready');
      } catch (e) {
        if (cancelled) return;
        setStatus('error');
        setError(typeof e === 'string' ? cameraErrorMessage(e as CameraError) : `Tracking failed to load: ${(e as Error)?.message ?? e}. Check your connection for the first load, then it works offline.`);
      }
    })();

    let lastUi = 0;
    function onFrame(frame: PoseFrame | null, t: number, loop: PoseLoop) {
      propsRef.current.onRaw?.(frame, t, loop.fps);
      const out = tracker.process(frame, t, loop.brightness);
      lastOut.current = out;
      if (out.punches.length) lastPunch.current = out.punches[out.punches.length - 1];
      recorderRef.current?.addPose(frame?.image ?? null, t);
      if (fixture.current) {
        if (frame) fixture.current.frames.push(frame);
        if (t > fixture.current.until) {
          const f = fixture.current; fixture.current = null;
          download(new Blob([JSON.stringify({ app: 'corner-fixture', stance: settings.stance, calib, frames: f.frames })], { type: 'application/json' }), `fixture-${Date.now()}.json`);
        }
      }
      for (const g of out.gestures) {
        if (g === 'pause') { sfx.warn(); voice.say('Paused. Step back in and take your guard to resume.', 'urgent'); propsRef.current.onPauseChange?.(true); }
        if (g === 'resume') { sfx.go(); voice.say('Back to work.', 'urgent'); propsRef.current.onPauseChange?.(false); }
        if (g === 'gassed') propsRef.current.onGassed?.();
      }
      if (out.guardDropped) recorderRef.current?.flag('guard dropped');
      try { propsRef.current.onOutput?.(out, api); } catch (e) { console.error(e); }
      drawOverlay(frame, out);
      if (t - lastUi > 100) {
        lastUi = t;
        const show = propsRef.current.messages !== false && out.quality.issue !== 'ok';
        setUi({ msg: show ? out.quality.message : null, gassed: out.gesture.gassedProgress, resume: out.gesture.resumeProgress, away: out.gesture.awayProgress, paused: out.gesture.paused, fps: loop.fps });
        if (settings.debug) setDebugText(debugReadout(frame, out, loop.fps, lastPunch.current));
      }
    }

    return () => {
      cancelled = true;
      loopRef.current?.stop();
      const rec = recorderRef.current;
      recorderRef.current = null;
      if (rec?.active) {
        const title = propsRef.current.record?.title ?? 'Session';
        rec.stop().then(async (r) => {
          if (r && r.blob.size > 0) {
            const id = await db.recordings.add({ date: Date.now() - r.durationMs, title, mime: r.mime, blob: r.blob, size: r.blob.size, durationMs: r.durationMs, poses: r.poses, flags: r.flags });
            propsRef.current.onRecordingSaved?.(id);
          }
        });
      }
      if (stream) releaseCamera();
      keepAwake(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function drawOverlay(frame: PoseFrame | null, out: TrackerOutput) {
    const cv = canvasRef.current, v = videoRef.current;
    if (!cv || !v) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const vw = v.videoWidth || 640, vh = v.videoHeight || 480;
    const s = Math.max(W / vw, H / vh);
    const ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
    // mirrored, object-fit: cover
    const project: Project = (x, y) => ({ x: ox + (1 - x) * vw * s, y: oy + y * vh * s });
    if (settings.overlay && frame) drawSkeleton(ctx, frame.image, project, out, settings.stance === 'orthodox');
    propsRef.current.draw?.(ctx, project, out, W, H);
  }

  const showRing = ui.gassed > 0.05 || ui.resume > 0.05 || (ui.away > 0.2 && !ui.paused);
  return (
    <div className={`stage ${p.dim ? 'dim' : ''} ${p.background ? 'pip' : ''}`}>
      {p.background}
      <video ref={videoRef} playsInline muted autoPlay />
      <canvas ref={canvasRef} className="overlay" />
      {status !== 'ready' && status !== 'error' && (
        <div className="overlay-screen"><div className="spinner" /><div className="callout accent" style={{ fontSize: 'min(6vh, 9vw)' }}>{status === 'starting' ? 'Starting camera' : 'Loading tracking'}</div><div className="muted">First launch can take a few seconds.</div></div>
      )}
      {status === 'error' && (
        <div className="overlay-screen solid">
          <div className="callout bad" style={{ fontSize: 40 }}>Can’t track</div>
          <p style={{ maxWidth: 520 }}>{error}</p>
          <div className="row"><button className="btn" onClick={() => history.back()}>Back</button><button className="btn primary" onClick={() => location.reload()}>Try again</button></div>
        </div>
      )}
      {status === 'ready' && p.children}
      {status === 'ready' && ui.msg && !ui.paused && <div className="banner">{ui.msg}</div>}
      {showRing && (
        <div className="ring-wrap">
          {ui.gassed > 0.05 ? <Ring progress={ui.gassed} color="var(--bad)" size={Math.min(innerWidth, innerHeight) * 0.55} label="GASSED?" sub="keep holding" />
            : ui.resume > 0.05 ? <Ring progress={ui.resume} color="var(--good)" size={Math.min(innerWidth, innerHeight) * 0.55} label="RESUMING" sub="hold your guard" />
            : <Ring progress={ui.away} color="var(--warn)" size={Math.min(innerWidth, innerHeight) * 0.45} label="AWAY" sub="pausing…" />}
        </div>
      )}
      {ui.paused && status === 'ready' && (
        <div className="overlay-screen">
          <div className="callout accent">Paused</div>
          <div style={{ fontSize: 'min(4vh, 5vw)', fontWeight: 800 }}>Step in and hold your guard 2 s to resume</div>
          <button className="btn primary big" onClick={() => apiRef.current?.setPaused(false)}>Resume</button>
        </div>
      )}
      {status === 'ready' && p.gassedButton !== false && !ui.paused && (
        <button className="gassed-btn" onClick={() => propsRef.current.onGassed?.()}>I’m<br />gassed</button>
      )}
      {settings.debug && status === 'ready' && (
        <div className="debug">
          {debugText}
          <div>
            <button onClick={() => { fixture.current = { until: performance.now() + 10_000, frames: [] }; sfx.beep(); }}>● Save 10 s fixture</button>
          </div>
        </div>
      )}
    </div>
  );
}

function drawSkeleton(ctx: CanvasRenderingContext2D, lm: Landmark[], P: Project, out: TrackerOutput, orthodox: boolean) {
  const bad = new Set<number>();
  const f = out.form;
  if (f) {
    const leadArm = orthodox ? [11, 13, 15] : [12, 14, 16];
    const rearArm = orthodox ? [12, 14, 16] : [11, 13, 15];
    if (!f.leadUp) leadArm.forEach((i) => bad.add(i));
    if (!f.rearUp) rearArm.forEach((i) => bad.add(i));
    for (const part of f.bad) PART_BONES[part].forEach((i) => bad.add(i));
  }
  const good = '#22e07a', wrong = '#ff3b3b';
  ctx.lineCap = 'round';
  for (const [a, b] of BONES) {
    const A = lm[a], B = lm[b];
    if ((A.visibility ?? 1) < 0.4 || (B.visibility ?? 1) < 0.4) continue;
    const pa = P(A.x, A.y), pb = P(B.x, B.y);
    const isBad = bad.has(a) && bad.has(b);
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    ctx.strokeStyle = isBad ? wrong : good; ctx.lineWidth = isBad ? 8 : 6;
    ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
  }
  for (const i of [LM.leftWrist, LM.rightWrist]) {
    const l = lm[i];
    if ((l.visibility ?? 1) < 0.4) continue;
    const q = P(l.x, l.y);
    ctx.fillStyle = bad.has(i) ? wrong : '#ffd400';
    ctx.beginPath(); ctx.arc(q.x, q.y, 13, 0, Math.PI * 2); ctx.fill();
  }
  const n = lm[LM.nose];
  if ((n.visibility ?? 1) > 0.4) { const q = P(n.x, n.y); ctx.strokeStyle = bad.has(0) ? wrong : good; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(q.x, q.y, 22, 0, Math.PI * 2); ctx.stroke(); }
}

function debugReadout(frame: PoseFrame | null, out: TrackerOutput, fps: number, last: PunchEvent | null): string {
  const L: string[] = [];
  L.push(`FPS ${fps.toFixed(1)}  delegate ${(window as unknown as { __delegate?: string }).__delegate ?? '?'}  quality ${out.quality.issue}  framing ${(out.quality.framing * 100).toFixed(0)}%`);
  if (frame) {
    const v = (i: number) => (frame.image[i].visibility ?? 0).toFixed(2);
    L.push(`vis nose ${v(0)} sh ${v(11)}/${v(12)} el ${v(13)}/${v(14)} wr ${v(15)}/${v(16)} hip ${v(23)}/${v(24)} ank ${v(27)}/${v(28)}`);
    const w = frame.world;
    L.push(`elbow L ${angle(w[11], w[13], w[15]).toFixed(0)}° R ${angle(w[12], w[14], w[16]).toFixed(0)}°  knee L ${angle(w[23], w[25], w[27]).toFixed(0)}° R ${angle(w[24], w[26], w[28]).toFixed(0)}°`);
  } else L.push('no pose');
  const ff = out.ff;
  if (ff) {
    L.push(`sw ${(ff.sw * 100).toFixed(1)}cm  guard lead ${ff.lead.guardDist.toFixed(2)} rear ${ff.rear.guardDist.toFixed(2)} sw  ext ${ff.lead.ext.toFixed(2)}/${ff.rear.ext.toFixed(2)}`);
    L.push(`head rel ${fmtV(ff.headHip)} pitch ${ff.headPitch.toFixed(2)}  feet ${ff.footRatio.toFixed(2)} leadFwd ${ff.leadFootForward}`);
    L.push(`yaw sh ${ff.shoulderYaw.toFixed(0)}° hip ${ff.hipYaw.toFixed(0)}°`);
  }
  if (out.form) L.push(`form guard ${out.form.guardUp ? 'UP' : 'DOWN'} chin ${out.form.chin} stance ${out.form.stanceWidth} cue ${out.form.cue ?? '-'}`);
  if (last) {
    L.push(`last punch ${last.hand} ${last.base}/${last.target} conf ${last.confidence.toFixed(2)} ${last.verdict.status}${last.verdict.reason ? ' (' + last.verdict.reason + ')' : ''}`);
    L.push(`  ret ${last.guardReturnMs?.toFixed(0) ?? '-'}ms turn ${last.shoulderTurnDeg?.toFixed(0) ?? '-'}°  f[${last.features.map((x) => x.toFixed(2)).join(' ')}]`);
  }
  L.push(`gesture gassed ${out.gesture.gassedProgress.toFixed(2)} away ${out.gesture.awayProgress.toFixed(2)} resume ${out.gesture.resumeProgress.toFixed(2)}`);
  return L.join('\n');
}
const fmtV = (v: { x: number; y: number; z: number }) => `${v.x.toFixed(2)},${v.y.toFixed(2)},${v.z.toFixed(2)}`;

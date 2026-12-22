// The in-session host: camera + pose loop + Tracker + skeleton overlay + hands-free
// gestures (gassed / auto-pause / resume) + tracking messages + debug readouts + recording.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../app/store';
import { Tracker, type TrackerOutput } from '../engine/tracker';
import { BONES, angle } from '../engine/landmarks';
import type { BodyPart } from '../engine/formChecks';
import type { PoseFrame, PunchEvent, Thresholds } from '../engine/types';
import { acquireCamera, cameraErrorMessage, releaseCamera, reviveCamera, type CameraError } from '../lib/camera';
import { getPoseEngine, PoseLoop } from '../lib/pose';
import { PosePredictor } from '../lib/posePredict';
import { trainingClock } from './trainingClock';
import { liveMetrics, metricsLine } from '../lib/trackingMetrics';
import { SessionRecorder } from '../lib/recorder';
import { SimLoop, simEnabled } from '../lib/simCamera';
import { keepAwake } from '../lib/wakeLock';
import { sfx } from '../lib/sfx';
import { voice } from '../lib/speech';
import type { SessionMetrics } from '../engine/metrics';
import { videoLimit } from '../data/settings';
import { toast } from '../ui/sheet';
import { analyse, titleOf } from './review/analyse';
import { Clip, PoseRing } from './review/clip';
import { measureClip, seenWell } from './review/measure';
import { reviewLog, type Mistake, type Moment } from './review/moments';
import { saveVideo } from './review/store';
import { holdPersonal } from './personal';
import type { PersonalModel } from '../engine/personalModel';
import { download } from '../data/backup';
import { Ring } from '../ui/components';

export type Project = (x: number, y: number) => { x: number; y: number };

export interface StageApi {
  tracker: Tracker;
  recorder: SessionRecorder | null;
  /** learns how this person punches; null while loading or switched off */
  readonly personal: PersonalModel | null;
  flag: (label: string) => void;
  /** something went wrong: keep the movement around it for the review after the session */
  mistake: (x: Mistake | null) => void;
  /** a called combo that turned out not to count (nobody was punching) */
  takeBack: (combo: object) => void;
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
  /** where mistakes are kept: the session's metrics, and what this part is called */
  review?: { metrics: SessionMetrics; title: string };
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

/** What the overlay and the stage need from a pose source (the real loop or the simulator). */
type Loop = Pick<PoseLoop, 'fps' | 'brightness' | 'videoStamp' | 'start' | 'stop'>;
interface Ui { msg: string | null; gassed: number; resume: number; away: number; paused: boolean }
/** progress rings only need 2% steps: fewer pointless re-renders */
const step = (x: number) => Math.round(x * 50) / 50;

/** How long to keep watching after a mistake before it's stored: the way back to the guard is part of it. */
const AFTER_MS: Partial<Record<Mistake['kind'], number>> = { otherHandDropped: 1500, slowReturn: 1200, noReturn: 1600, guardDrop: 1700, wrongPunch: 1700, wrongLevel: 1700, feint: 1300 };
/** Filming has to give way if tracking can't keep up for this long. */
const SLOW_FPS = 18, SLOW_MS = 6000;

const PART_BONES: Record<BodyPart, number[]> = {
  leadArm: [], rearArm: [], head: [0, 7, 8], legs: [23, 24, 25, 26, 27, 28, 29, 30, 31, 32], torso: [11, 12, 23, 24],
};

export function CameraStage(p: Props) {
  const { settings, calib } = useStore();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'starting' | 'loading' | 'ready' | 'error'>('starting');
  const [error, setError] = useState<string>('');
  const [ui, setUi] = useState<Ui>({ msg: null, gassed: 0, resume: 0, away: 0, paused: false });
  const uiNow = useRef(ui);
  const showUi = (n: Ui) => {
    const o = uiNow.current;
    if (o.msg === n.msg && o.gassed === n.gassed && o.resume === n.resume && o.away === n.away && o.paused === n.paused) return;
    uiNow.current = n;
    setUi(n);
  };
  const [filming, setFilming] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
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
  const loopRef = useRef<Loop | null>(null);
  const predictor = useRef(new PosePredictor()).current;
  const badMask = useRef(0);
  const apiRef = useRef<StageApi | null>(null);

  useEffect(() => { tracker.opts.needFullBody = !!p.needFullBody; tracker.opts.boxing = p.boxing !== false; }, [p.needFullBody, p.boxing, tracker]);
  useEffect(() => { if (p.thresholds) tracker.setThresholds(p.thresholds); }, [p.thresholds, tracker]);

  useEffect(() => {
    let cancelled = false;
    let holding = false;
    let noVideo = 0, reviving = false;
    let stream: MediaStream | null = null;
    const ring = new PoseRing();
    const log = p.review ? reviewLog(p.review.metrics) : null;
    const films: SessionRecorder[] = [];
    let aspect = 0.75, slowSince = 0;
    const style = holdPersonal(settings.stance, settings.learnStyle && p.boxing !== false);
    let personal: PersonalModel | null = null, toldOff = false;
    style.ready.then((pm) => { if (!cancelled && pm) { personal = pm; tracker.setPersonal(pm); } });
    const finals = new Map<number, PunchEvent>();

    /** The moment itself, cut out of the last seconds once what follows has been seen. */
    const finish = (x: Mistake): Moment | null => {
      const until = x.until ?? x.t + 300;
      const cut = ring.cut(x.t - (x.lead ?? 1.5) * 1000, until + (AFTER_MS[x.kind] ?? 1000), aspect);
      const c = cut && Clip.read(cut.clip);
      if (!cut || !c) return null; // nothing was seen, so there's nothing to show or to claim
      const rel = (t: number) => Math.max(0, Math.min(c.durationMs, Math.round(t - cut.t0)));
      const m: Moment = {
        at: Math.round(Date.now() - (performance.now() - x.t)), block: propsRef.current.review?.title ?? '', kind: x.kind, stance: settings.stance,
        m: { ...x.m }, confidence: x.confidence ?? 0.8, clip: cut.clip, badFrom: rel(x.t), badTo: Math.max(rel(until), rel(x.t) + 100),
      };
      if (x.hitT !== undefined) m.hit = rel(x.hitT);
      for (const k of ['round', 'hand', 'base', 'exercise', 'called', 'thrown', 'attack', 'tell', 'move', 'also'] as const) if (x[k] !== undefined) (m as unknown as Record<string, unknown>)[k] = x[k];
      // what was reported at impact may have been read again once the punch was over
      const ev = x.punchId === undefined ? undefined : finals.get(x.punchId), features = ev?.features ?? x.features;
      if (features) m.features = features.map((v) => Math.round(v * 1000) / 1000);
      if (ev?.model && x.base) m.model = ev.model.map((v) => Math.round(v * 1000) / 1000);
      measureClip(m, c);
      if (!m.confidence) return null; // the recorded movement says it didn't happen
      m.confidence = Math.round(seenWell(m, c, analyse(m).parts) * 100) / 100;
      const film = films.find((r) => r.at(x.t) !== null);
      if (film) { m.recKey = film.key; m.recMs = Math.round((film.at(x.t) ?? 0) - (x.t - cut.t0)); film.flag(titleOf(m), x.t); }
      return m;
    };
    const mistake = (x: Mistake | null) => {
      if (!x || !log || cancelled) return;
      // "Missed" can still be taken back when the whole combo turns out to be a break.
      log.add(x, finish, (x.until ?? x.t + 300) + (x.kind === 'missed' ? 5000 : AFTER_MS[x.kind] ?? 1000));
    };

    const film = () => {
      const title = propsRef.current.record?.title;
      if (!title || !stream || cancelled) return;
      const r = new SessionRecorder();
      r.onEnded = () => { if (recorderRef.current === r) { recorderRef.current = null; setFilming(false); store(r, title); } };
      try { r.start(stream); recorderRef.current = r; films.push(r); slowSince = 0; setFilming(true); }
      catch (e) { console.warn(e); toast('Filming didn’t start. The session goes on without video.', 'bad'); }
    };
    /** Ends a video and keeps it. Whatever goes wrong here, the session itself isn't touched. */
    const store = async (r: SessionRecorder, title: string) => {
      try {
        const v = await r.stop();
        if (!v || !v.blob.size || v.durationMs < 1500) return;
        const res = await saveVideo({ date: Date.now() - Math.round(v.durationMs), title, mime: v.mime, blob: v.blob, size: v.blob.size, durationMs: v.durationMs, poses: v.poses, flags: v.flags, key: v.key, offsetMs: v.offsetMs }, videoLimit(settings));
        if (res.ok) propsRef.current.onRecordingSaved?.(res.id);
        else toast(res.full ? 'No space left for the video. Your session and mistakes are saved.' : 'The video couldn’t be saved. Your session and mistakes are.', 'bad');
      } catch (e) { console.warn(e); }
    };
    const stopFilm = () => {
      const r = recorderRef.current;
      recorderRef.current = null;
      if (r) store(r, propsRef.current.record?.title ?? 'Session');
      return !!r;
    };

    const api: StageApi = {
      tracker,
      get personal() { return personal; },
      get recorder() { return recorderRef.current; },
      flag: (label) => recorderRef.current?.flag(label),
      mistake,
      takeBack: (combo) => log?.takeBack(combo),
      setPaused: (paused) => { tracker.gestures.setPaused(paused); showUi({ ...uiNow.current, paused }); trainingClock.paused = paused; propsRef.current.onPauseChange?.(paused); },
    };
    apiRef.current = api;
    if (p.apiRef) p.apiRef.current = api;

    (async () => {
      if (simEnabled()) {
        const sim = new SimLoop((frame, t) => onFrame(frame, t, sim));
        loopRef.current = sim;
        sim.start();
        setStatus('ready');
        return;
      }
      try {
        keepAwake(true);
        // Load tracking while the camera opens, not after it.
        const engineP = getPoseEngine(settings.model);
        engineP.catch(() => {});
        stream = await acquireCamera();
        if (cancelled) { releaseCamera(); return; }
        holding = true;
        const v = videoRef.current!;
        v.srcObject = stream;
        watch(stream);
        await v.play().catch(() => {});
        setStatus('loading');
        const engine = await engineP;
        if (cancelled) return;
        film();
        const loop = new PoseLoop(v, engine, (frame, t) => onFrame(frame, t, loop));
        loop.onNoVideo = () => { noVideo++; revive(noVideo > 1); };
        loop.onFatal = (e) => { setStatus('error'); setError(`Tracking stopped: ${(e as Error)?.message ?? e}`); };
        loopRef.current = loop;
        loop.start();
        setStatus('ready');
      } catch (e) {
        if (cancelled) return;
        setStatus('error');
        setError(typeof e === 'string' ? cameraErrorMessage(e as CameraError) : `Tracking failed to load: ${(e as Error)?.message ?? e}. Check your connection for the first load, then it works offline.`);
      }
    })();

    // --- camera recovery: track ended, app back from the background, or frames just stop ---
    function watch(s: MediaStream) { for (const tr of s.getVideoTracks()) tr.addEventListener('ended', () => revive(false)); }
    async function revive(force: boolean) {
      const v = videoRef.current;
      if (cancelled || reviving || !holding || !v || document.hidden) return;
      reviving = true;
      try {
        const s = await reviveCamera(force);
        if (cancelled) return;
        if (s !== stream) { stream = s; v.srcObject = s; watch(s); stopFilm(); film(); }
        await v.play().catch(() => {});
      } catch (e) {
        if (!cancelled && e === 'denied') { setStatus('error'); setError(cameraErrorMessage(e)); }
        else if (!cancelled) setReconnecting(true); // the loop asks again every few seconds
      } finally { reviving = false; }
    }
    const onVisible = () => { if (!document.hidden) revive(false); };
    document.addEventListener('visibilitychange', onVisible);

    let lastUi = 0;
    function onFrame(frame: PoseFrame | null, t: number, loop: Loop) {
      if (cancelled) return;
      if (noVideo) { noVideo = 0; setReconnecting(false); }
      propsRef.current.onRaw?.(frame, t, loop.fps);
      const out = tracker.process(frame, t, loop.brightness);
      lastOut.current = out;
      if (out.punches.length) lastPunch.current = out.punches[out.punches.length - 1];
      for (const e of out.punches) if (e.id !== undefined) { finals.set(e.id, e); if (finals.size > 40) finals.delete(finals.keys().next().value!); }
      recorderRef.current?.addPose(frame?.image ?? null, t);
      if (log) {
        ring.push(out.frame, out.ff); log.tick(t);
        for (const e of out.punches) log.samples.add(e, ring, { stance: settings.stance, aspect, now: performance.now() });
      }
      const v = videoRef.current;
      if (v?.videoWidth) aspect = v.videoWidth / v.videoHeight;
      if (recorderRef.current) {
        // In a dim room the camera itself slows down. Tracking can't be faster than that, and filming isn't why.
        const cam = liveMetrics.cameraFps, enough = cam > 0 ? Math.min(SLOW_FPS, cam * 0.8) : SLOW_FPS;
        if (loop.fps <= 0 || loop.fps >= enough) slowSince = 0;
        else if (t - (slowSince ||= t) > SLOW_MS) { slowSince = 0; stopFilm(); setFilming(false); toast('Filming stopped: the phone needs its power for tracking.'); }
      }
      if (fixture.current) {
        if (frame) fixture.current.frames.push(frame);
        if (t > fixture.current.until) {
          const f = fixture.current; fixture.current = null;
          download(new Blob([JSON.stringify({ app: 'corner-fixture', stance: settings.stance, calib, frames: f.frames })], { type: 'application/json' }), `fixture-${Date.now()}.json`);
        }
      }
      for (const g of out.gestures) {
        if (g === 'pause') { trainingClock.paused = true; sfx.warn(); voice.say('Paused. Step back in and take your guard to resume.', 'urgent'); propsRef.current.onPauseChange?.(true); }
        if (g === 'resume') { trainingClock.paused = false; sfx.go(); voice.say('Back to work.', 'urgent'); propsRef.current.onPauseChange?.(false); }
        if (g === 'gassed') propsRef.current.onGassed?.();
      }
      try { propsRef.current.onOutput?.(out, api); } catch (e) { console.error(e); }
      predictor.push(frame?.image ?? null, t, performance.now());
      badMask.current = formMask(out, settings.stance === 'orthodox');
      if (t - lastUi > 100) {
        lastUi = t;
        if (personal && !toldOff) {
          const s = personal.status;
          if (!s.active && s.learned.length) { toldOff = true; toast('Using the general punch recognition today. What was learned about your style is kept.'); }
        }
        const show = propsRef.current.messages !== false && out.quality.issue !== 'ok';
        showUi({ msg: show ? out.quality.message : null, gassed: step(out.gesture.gassedProgress), resume: step(out.gesture.resumeProgress), away: step(out.gesture.awayProgress), paused: out.gesture.paused });
        if (settings.debug) setDebugText(debugReadout(frame, out, lastPunch.current));
      }
    }

    return () => {
      tracker.setPersonal(null);
      style.release();
      log?.flush(); // before the recorder stops: the flags belong in its video
      cancelled = true;
      trainingClock.paused = false;
      document.removeEventListener('visibilitychange', onVisible);
      loopRef.current?.stop();
      stopFilm();
      if (holding) releaseCamera();
      keepAwake(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The overlay runs at display rate: tracker results arrive less often and a little late, so
  // between them the skeleton is carried along its motion to the moment the video is showing.
  useEffect(() => {
    const cv = canvasRef.current!, v = videoRef.current!;
    const ctx = cv.getContext('2d')!;
    let id = 0, W = 0, H = 0, dpr = 1, dirty = true, blank = true, drawnMask = -1;
    const px = new Float32Array(66), drawn = new Float32Array(66);
    let vw = 640, vh = 480, s = 1, ox = 0, oy = 0;
    const measure = () => {
      const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(2, window.devicePixelRatio || 1);
      if (w === W && h === H && d === dpr) return;
      W = w; H = h; dpr = d;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      dirty = true;
    };
    const ro = new ResizeObserver(measure);
    ro.observe(cv);
    measure();
    // mirrored, object-fit: cover
    const project: Project = (x, y) => ({ x: ox + (1 - x) * vw * s, y: oy + y * vh * s });

    const loop = () => {
      id = requestAnimationFrame(loop);
      const src = loopRef.current, custom = propsRef.current.draw;
      if (!src || !W || (!settings.overlay && !custom)) return;
      const now = performance.now();
      if (v.videoWidth && (v.videoWidth !== vw || v.videoHeight !== vh)) { vw = v.videoWidth; vh = v.videoHeight; predictor.reset(); } // phone turned
      s = Math.max(W / vw, H / vh); ox = (W - vw * s) / 2; oy = (H - vh * s) / 2;
      const alpha = settings.overlay ? predictor.alpha(now) : 0;
      const show = alpha > 0 && predictor.sample(src.videoStamp, now);
      let moved = 0;
      if (show) {
        for (let i = 0; i < 66; i += 2) {
          px[i] = ox + (1 - predictor.out[i]) * vw * s; px[i + 1] = oy + predictor.out[i + 1] * vh * s;
          moved = Math.max(moved, Math.abs(px[i] - drawn[i]), Math.abs(px[i + 1] - drawn[i + 1]));
        }
      }
      if (!custom && !dirty && (show ? !blank && moved < 0.25 && alpha === 1 && drawnMask === badMask.current : blank)) return;
      dirty = false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      blank = !show;
      if (show) {
        ctx.globalAlpha = alpha;
        // thinner lines in the small picture-in-picture view
        drawSkeleton(ctx, px, predictor.vis, badMask.current, Math.max(0.4, Math.min(1, Math.min(W, H) / 320)));
        ctx.globalAlpha = 1;
        drawn.set(px); drawnMask = alpha === 1 ? badMask.current : -1;
      }
      custom?.(ctx, project, lastOut.current, W, H);
    };
    id = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(id); ro.disconnect(); };
  }, [settings.overlay, predictor]);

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
      {status === 'ready' && (reconnecting || ui.msg) && !ui.paused && <div className="banner">{reconnecting ? 'Camera stopped. Reconnecting…' : ui.msg}</div>}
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
      {filming && status === 'ready' && <div className="s-rec" role="status"><i /> REC</div>}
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

/** Landmark → bit. There are 33 points and 32 bits; the last one borrows 10 (a mouth corner, never drawn). */
const bit = (i: number) => 1 << (i === 32 ? 10 : i);
/** One bit per landmark that belongs to something the form check is unhappy with. */
function formMask(out: TrackerOutput, orthodox: boolean): number {
  const f = out.form;
  if (!f) return 0;
  let m = 0;
  if (!(orthodox ? f.leadUp : f.rearUp)) m |= (1 << 11) | (1 << 13) | (1 << 15);
  if (!(orthodox ? f.rearUp : f.leadUp)) m |= (1 << 12) | (1 << 14) | (1 << 16);
  for (const part of f.bad) for (const i of PART_BONES[part]) m |= bit(i);
  return m;
}

const SEEN = 0.4;
/** `p` = x,y screen positions. Batched into three strokes for the whole body. */
function drawSkeleton(ctx: CanvasRenderingContext2D, p: Float32Array, vis: Float32Array, bad: number, k: number) {
  const good = '#22e07a', wrong = '#ff3b3b';
  const isBad = (i: number) => (bad & bit(i)) !== 0;
  const lines = (want: 0 | 1 | 2) => { // 2 = all
    ctx.beginPath();
    for (const [a, b] of BONES) {
      if (vis[a] < SEEN || vis[b] < SEEN) continue;
      if (want !== 2 && (isBad(a) && isBad(b) ? 1 : 0) !== want) continue;
      ctx.moveTo(p[a * 2], p[a * 2 + 1]); ctx.lineTo(p[b * 2], p[b * 2 + 1]);
    }
    ctx.stroke();
  };
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 11 * k; lines(2);
  ctx.strokeStyle = good; ctx.lineWidth = 6 * k; lines(0);
  if (bad) { ctx.strokeStyle = wrong; ctx.lineWidth = 8 * k; lines(1); }
  for (let i = 15; i <= 16; i++) { // wrists
    if (vis[i] < SEEN) continue;
    ctx.fillStyle = isBad(i) ? wrong : '#ffd400';
    ctx.beginPath(); ctx.arc(p[i * 2], p[i * 2 + 1], 13 * k, 0, Math.PI * 2); ctx.fill();
  }
  if (vis[0] > SEEN) { ctx.strokeStyle = isBad(0) ? wrong : good; ctx.lineWidth = 5 * k; ctx.beginPath(); ctx.arc(p[0], p[1], 22 * k, 0, Math.PI * 2); ctx.stroke(); }
}

function debugReadout(frame: PoseFrame | null, out: TrackerOutput, last: PunchEvent | null): string {
  const L: string[] = [];
  L.push(metricsLine());
  if (liveMetrics.restarts || liveMetrics.lastProblem) L.push(`restarts ${liveMetrics.restarts}  ${liveMetrics.lastProblem.slice(0, 70)}`);
  L.push(`via ${liveMetrics.transfer}  skipped ${liveMetrics.skipped}${liveMetrics.botFps ? `  3D ${liveMetrics.botFps.toFixed(0)} fps step ${liveMetrics.botLevel}` : ''}  quality ${out.quality.issue}  framing ${(out.quality.framing * 100).toFixed(0)}%`);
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

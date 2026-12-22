// Shared pieces for session runners: timing, the "are you in place" gate, the big HUD,
// recovery (gassed) screen, round report, session context.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { avgGuardReturn, cleanPct, metricsDelta, overallCleanPct, punchRate, totalPunches, type MetricsCollector, type SessionMetrics } from '../engine/metrics';
import type { Coach } from './coach';
import type { StageApi } from './CameraStage';
import { vary } from './coachLines';
import { ReadyGate } from '../engine/roundClock';
import { comboLabels, type ComboToken } from '../engine/combos';
import type { TrackerOutput } from '../engine/tracker';
import { LM } from '../engine/landmarks';
import { STEP_BACK, tooTight } from '../engine/frameQuality';
import { Stat, fmtTime, pct } from '../ui/components';
import { PUNCH_NAME } from '../engine/punchDetector';
import type { PunchBase, Stance } from '../engine/types';
import { CornerMan, type CornerTalk } from './cornerMan';
import { reviewLog } from './review/moments';
import './session.css';

export { metricsDelta };

export interface SessionCtx {
  metrics: MetricsCollector;
  coach: Coach;
  /** 1 = normal; drops to 0.8 (and lower) after "I'm gassed" for the rest of the session */
  intensity: number;
  setIntensity: (v: number) => void;
  level: number;
  record: boolean;
  /** last block: the session's own closing line follows, so don't add another */
  last?: boolean;
}

export interface BlockResult { gassed: boolean; aborted?: boolean }

export function useInterval(fn: (dtMs: number) => void, ms: number, on = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!on) return;
    let last = performance.now();
    const id = setInterval(() => { const now = performance.now(); ref.current(now - last); last = now; }, ms);
    return () => clearInterval(id);
  }, [ms, on]);
}

/** Session clock tick. A long gap (phone locked, app in the background) counts as a pause:
 * otherwise coming back after a minute would fire a minute's worth of bells at once. */
export function useTick(fn: (dtMs: number) => void, ms = 100, on = true) {
  useInterval((dt) => fn(dt > 1500 ? 0 : dt), ms, on);
}

/** setTimeout that can't outlive the screen. */
export function useTimers() {
  const ids = useRef(new Set<number>()).current;
  useEffect(() => () => { for (const id of ids) clearTimeout(id); ids.clear(); }, [ids]);
  return useRef((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => { ids.delete(id); fn(); }, ms);
    ids.add(id);
    return id;
  }).current;
}

/** Text that changes often (clock, punch count): updates its own node, without re-rendering the session. */
export function Live({ get, cls, className = '' }: { get: () => string | number; cls?: () => string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const draw = () => {
    const n = el.current;
    if (!n) return;
    const t = String(get()), c = cls ? `${className} ${cls()}` : className;
    if (n.textContent !== t) n.textContent = t;
    if (n.className !== c) n.className = c;
  };
  useLayoutEffect(draw);
  useInterval(draw, 100);
  return <span ref={el} />;
}

// ---------- getting into place ----------

/** Is the person where they should be: in the picture from head to hips (or feet), not at the phone? */
export function inPlace(out: TrackerOutput, fullBody: boolean, waitedMs = 0): boolean {
  const q = out.quality, im = out.frame?.image;
  if (!im || !q.upperBodyOk) return false;
  if (waitedMs > 30000) return true; // a small room: make do with what we can see
  if (!(fullBody && waitedMs < 18000 ? q.fullBodyOk : q.torsoOk)) return false;
  return waitedMs > 14000 || (Math.abs(im[LM.leftShoulder].x - im[LM.rightShoulder].x) < 0.36 && !tooTight(im, out.frame?.aspect));
}

function placePrompt(out: TrackerOutput, fullBody: boolean): string {
  const q = out.quality;
  if (q.issue === 'lowLight') return 'I need more light to see you.';
  if (q.issue === 'noPerson') return vary('place', ['Step into the picture.', 'I can’t see you yet. Step in front of the phone.']);
  if (q.issue === 'partlyOut') return 'Move to the middle of the picture.';
  if (q.torsoOk && !fullBody) return STEP_BACK;
  return fullBody ? vary('place', ['Step back until I can see your feet.', 'A bit further back, feet in the picture.'])
    : vary('place', ['Step back until I can see your hips.', 'A bit further back.']);
}

export interface Ready { ok: () => boolean; feed: (out: TrackerOutput) => 'found' | 'lost' | null; hold: () => void; force: () => void; waiting: boolean; resumed: boolean }

/** Holds the session until the person is in place (see ReadyGate) and talks them into position. */
export function useReady(coach: Coach, o: { fullBody?: boolean; minMs?: number; found?: string | null } = {}): Ready {
  const gate = useRef<ReadyGate>(null as unknown as ReadyGate);
  gate.current ??= new ReadyGate({ minMs: o.minMs ?? 3500, holdMs: 1000 });
  const [waiting, setWaiting] = useState(true);
  const [resumed, setResumed] = useState(false);
  const g = gate.current;
  return {
    waiting, resumed,
    ok: () => g.ok,
    force: () => { g.force(); setWaiting(false); },
    /** after a pause: wait for the guard to be back in the picture before anything counts */
    hold: () => { g.restart({ minMs: 400, holdMs: 700 }); setWaiting(true); setResumed(true); },
    feed: (out) => {
      const ev = g.update(out.t, inPlace(out, !!o.fullBody, g.waitedMs(out.t)), coach.freeInMs() > 250);
      if (ev === 'prompt') { coach.say(placePrompt(out, !!o.fullBody)); return null; }
      if (ev === 'found') {
        setWaiting(false);
        if (resumed) coach.sfx.go(); else if (o.found !== null) coach.say(o.found ?? 'Got you. Hands up.');
      }
      if (ev === 'lost') setWaiting(true);
      return ev;
    },
  };
}

/** Walking off pauses the round, but never the rest, the recovery or the walk back into place. */
export function allowAutoPause(api: StageApi, on: boolean) {
  const g = api.tracker.gestures;
  if (g.paused) { g.enabled.autoPause = true; return; } // resuming by holding your guard needs it
  if (on && !g.enabled.autoPause) g.setPaused(false); // forget how long you were away during the rest
  g.enabled.autoPause = on;
}

/** Phone locked or app switched mid-session: pause, and stop talking. */
export function usePauseWhenHidden(apiRef: RefObject<StageApi | null>, coach: Coach, active: () => boolean) {
  const f = useRef(active); f.current = active;
  useEffect(() => {
    const on = () => { if (document.visibilityState !== 'hidden') return; coach.stop(); if (f.current() && !apiRef.current?.tracker.gestures.paused) apiRef.current?.setPaused(true); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [apiRef, coach]);
}

/** Full-screen "step back / hands up / 5-4-3" while the session is getting going. */
export function GetReady({ ready, sec, note, fullBody }: { ready: Ready; sec?: () => number; note?: ReactNode; fullBody?: boolean }) {
  if (ready.waiting) return (
    <div className="s-ready">
      <div className="s-big">{ready.resumed ? 'Hands up' : 'Step back'}</div>
      <div className="s-sub">{ready.resumed ? 'Carrying on when I see you' : fullBody ? 'Head to feet in the picture' : 'Head to hips in the picture'}</div>
      {note && <div className="s-note">{note}</div>}
      <button className="btn s-force" onClick={ready.force}>Start anyway</button>
    </div>
  );
  if (!sec) return null;
  return <div className="s-ready"><Live className="s-count" get={() => Math.max(1, Math.ceil(sec()))} />{note && <div className="s-note">{note}</div>}</div>;
}

// ---------- HUD ----------

/** Top row: the clock (always biggest) and one number, readable from across the room. */
export function TopBar({ label, time, warn, stat, statLabel, statClass }: {
  label: ReactNode; time: () => number; warn?: () => boolean; stat?: () => string | number; statLabel?: ReactNode; statClass?: () => string;
}) {
  return (
    <div className="s-top">
      <div><div className="s-lbl">{label}</div><Live className="s-clock" get={() => fmtTime(time())} cls={() => (warn?.() ? 'warn' : '')} /></div>
      {stat && <div className="r"><div className="s-lbl">{statLabel}</div><Live className="s-clock" get={stat} cls={statClass} /></div>}
    </div>
  );
}

const tokenWidth = (t: ComboToken, label: string) => (t.kind === 'defense' ? 2.05 : 0.5 + label.length * 0.5);
/** The called combo, as big as it fits. `state` per token: '', 'cur', 'clean', 'miss', 'unclear'. */
export function CallChips({ combo, states, stance }: { combo: ComboToken[]; states: string[]; stance: 'orthodox' | 'southpaw' }) {
  const labels = comboLabels(combo, stance), w = combo.reduce((a, t, i) => a + tokenWidth(t, labels[i]) + 0.16, 0);
  return (
    <div className="s-call" style={{ '--w': w, '--w2': w > 5.4 ? w / 2 + 0.9 : w } as React.CSSProperties}>
      {combo.map((t, i) => <span key={i} className={`c ${t.kind === 'defense' ? 'def' : ''} ${states[i] ?? ''}`}>{labels[i]}</span>)}
    </div>
  );
}

export interface Fb { text: string; kind: 'good' | 'bad' | 'accent'; n: number }
/** One short line of feedback at a time; each new one pops in. */
export function useFeedback() {
  const [fb, setFb] = useState<Fb | null>(null);
  const n = useRef(0), timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (text: string, kind: Fb['kind'], ms = 1500) => {
    setFb({ text, kind, n: ++n.current });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setFb(null), ms);
  };
  return [fb, show] as const;
}
export const Feedback = ({ fb }: { fb: Fb | null }) => (fb ? <div key={fb.n} className={`s-fb ${fb.kind}`}>{fb.text}</div> : null);

/** Recovery period after "I'm gassed": big countdown + breathing cues. */
export function Recovery({ seconds, note, coach, onDone }: { seconds: number; note: string; coach: Coach; onDone: () => void }) {
  const left = useRef(seconds);
  const done = useRef(false);
  useEffect(() => {
    coach.urgent(`Okay, good call. Take ${seconds} seconds. Long breath in through the nose, longer breath out.`);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const end = () => { if (done.current) return; done.current = true; onDone(); };
  useTick((dt) => {
    if (done.current) return;
    const was = Math.ceil(left.current);
    left.current -= dt / 1000;
    const s = Math.ceil(left.current);
    if (s !== was) {
      if (s === Math.round(seconds / 2)) coach.say('Halfway. Keep breathing, shake your arms out.', 'normal');
      if (s === 10) coach.say('Ten seconds.', 'essential');
      if (s <= 3 && s >= 1) coach.count(s);
    }
    if (left.current <= 0) end();
  });
  return (
    <div className="overlay-screen solid s-recover">
      <div className="s-breath"><i /><Live className="s-count" get={() => Math.max(0, Math.ceil(left.current))} /></div>
      <div className="s-big" style={{ color: 'var(--good)' }}>Breathe</div>
      <div className="s-sub">{note}</div>
      <div className="muted" style={{ maxWidth: 420 }}>Your streak is safe, and the rest of this session is eased.</div>
      <button className="btn" onClick={end}>I’m good, carry on</button>
    </div>
  );
}

/** The session's corner man: the same person in every part of it. */
export function cornerOf(metrics: SessionMetrics, stance: Stance): CornerMan {
  const x = reviewLog(metrics).extra;
  return (x.corner ??= new CornerMan(stance)) as CornerMan;
}

/** The one thing to work on, readable from across the room. */
export const CornerCard = ({ talk }: { talk: CornerTalk }) => (
  <div className="s-corner">
    <div className="s-lbl">{talk.show ? 'Work on' : 'Your corner'}</div>
    <div className="big">{talk.show ?? 'Same again'}</div>
    {talk.status && <div className="st">{talk.status}</div>}
  </div>
);

export function PunchReport({ m, title, footer, pads, brief }: { m: SessionMetrics; title: string; /** three numbers only */ brief?: boolean; footer?: ReactNode; pads?: boolean }) {
  const rate = punchRate(m), ret = avgGuardReturn(m);
  const types = (Object.keys(m.punches) as PunchBase[]).filter((k) => m.punches[k].total > 0).sort((a, b) => m.punches[b].total - m.punches[a].total);
  return (
    <div className="s-report">
      {!brief && <div className="s-sub">{title}</div>}
      <div className="grid">
        <Stat v={pads ? `${m.combos.clean}/${m.combos.total}` : totalPunches(m)} k={pads ? 'combos clean' : 'punches'} />
        <Stat v={pct(overallCleanPct(m))} k={pads ? 'punches clean' : 'clean'} />
        <Stat v={m.guardDrops} k="guard drops" />
      </div>
      {!brief && <div className="more">
        {types.slice(0, 4).map((k) => <span key={k} className="chip">{PUNCH_NAME[k]} {m.punches[k].total} · {pct(cleanPct(m.punches[k]))}</span>)}
        {ret !== null && <span className="chip">back in {(ret / 1000).toFixed(2)} s</span>}
        {rate !== null && <span className="chip">{Math.round(rate)} a minute</span>}
        {m.head.called > 0 && <span className="chip">dodged {m.head.success}/{m.head.called}</span>}
        {m.unclearPunches > 0 && <span className="chip">unclear {m.unclearPunches}</span>}
      </div>}
      {footer}
    </div>
  );
}

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

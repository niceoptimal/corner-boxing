// Standalone round timer (no camera): configurable rounds/rest/warning with a bell.
import { useEffect, useRef, useState } from 'react';
import { Bell, Pause, Play, RotateCcw, SkipForward, X } from 'lucide-react';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import { getKV, setKV } from '../data/db';
import { clearDraft, holdSession, saveDraft } from '../data/draft';
import { emptyMetrics, finishSession } from '../data/progress';
import { useInterval } from '../session/common';
import { StartGate } from '../session/StartGate';
import { Page, Ring, Row, Seg, Toggle, fmtDur, fmtTime, plural } from '../ui/components';
import { askSheet, toast } from '../ui/sheet';
import { sfx } from '../lib/sfx';
import { voice } from '../lib/speech';
import { Live } from './Live';

export interface Cfg { rounds: number; roundSec: number; restSec: number; warn: boolean }
const DEFAULT: Cfg = { rounds: 6, roundSec: 180, restSec: 60, warn: true };
const ROUNDS = [1, 3, 4, 6, 8, 10, 12], LENGTHS = [60, 120, 180, 240, 300], RESTS = [30, 45, 60, 90];
const PRESETS: { l: string; c: Omit<Cfg, 'warn'> }[] = [
  { l: 'Amateur · 3 × 3', c: { rounds: 3, roundSec: 180, restSec: 60 } },
  { l: 'Pro · 12 × 3', c: { rounds: 12, roundSec: 180, restSec: 60 } },
  { l: 'Bag work · 6 × 2', c: { rounds: 6, roundSec: 120, restSec: 30 } },
];
const clean = (c: unknown): Cfg => {
  const o = (c ?? {}) as Partial<Cfg>;
  return { rounds: ROUNDS.includes(o.rounds!) ? o.rounds! : DEFAULT.rounds, roundSec: LENGTHS.includes(o.roundSec!) ? o.roundSec! : DEFAULT.roundSec, restSec: RESTS.includes(o.restSec!) ? o.restSec! : DEFAULT.restSec, warn: o.warn !== false };
};

export function Timer() {
  const [cfg, setCfg] = useState<Cfg>(DEFAULT);
  const [running, setRunning] = useState(false);
  useEffect(() => { let on = true; getKV<unknown>('timerCfg', null).then((c) => { if (on && c) setCfg(clean(c)); }); return () => { on = false; }; }, []);
  const set = (p: Partial<Cfg>) => { const n = { ...cfg, ...p }; setCfg(n); setKV('timerCfg', n).catch(() => {}); };
  const stop = () => setRunning(false);
  if (running) return <Live what="timer" onLeave={stop}><StartGate title="Round timer" sub="Sound on. The bell starts and ends each round." onCancel={stop}><Running cfg={cfg} onExit={stop} /></StartGate></Live>;
  const total = cfg.rounds * cfg.roundSec + (cfg.rounds - 1) * cfg.restSec;
  return (
    <Page title="Round timer" footer={<button className="btn primary big block" onClick={() => setRunning(true)}><Bell size={20} /> Start</button>}>
      <div className="card timer-preview">
        <div className="small muted">Total time</div>
        <div className="big num">{fmtTime(total)}</div>
        <div className="pips" aria-hidden="true">
          {Array.from({ length: cfg.rounds }, (_, i) => (
            <span key={i} className="pip-group"><i className="tpip work" style={{ flexGrow: cfg.roundSec }} />{i < cfg.rounds - 1 && <i className="tpip rest" style={{ flexGrow: cfg.restSec }} />}</span>
          ))}
        </div>
        <div className="small muted">{plural(cfg.rounds, 'round')} of {cfg.roundSec / 60} min{cfg.rounds > 1 ? `, ${cfg.restSec} s rest` : ''}</div>
      </div>
      <div className="chip-row">
        {PRESETS.map((p) => { const on = p.c.rounds === cfg.rounds && p.c.roundSec === cfg.roundSec && p.c.restSec === cfg.restSec; return <button key={p.l} aria-pressed={on} className={`chip tap ${on ? 'on' : ''}`} onClick={() => set(p.c)}>{p.l}</button>; })}
      </div>
      <div className="card">
        <Row stack label="Rounds"><Seg label="Rounds" value={cfg.rounds} options={ROUNDS.map((n) => ({ v: n, l: String(n) }))} onChange={(v) => set({ rounds: v })} /></Row>
        <Row stack label="Round length, minutes"><Seg label="Round length in minutes" value={cfg.roundSec} options={LENGTHS.map((n) => ({ v: n, l: String(n / 60) }))} onChange={(v) => set({ roundSec: v })} /></Row>
        <Row stack label="Rest, seconds"><Seg label="Rest in seconds" value={cfg.restSec} options={RESTS.map((n) => ({ v: n, l: String(n) }))} onChange={(v) => set({ restSec: v })} /></Row>
        <Row label="10-second warning" hint="Wooden clapper before the bell"><Toggle label="10-second warning" on={cfg.warn} onChange={(v) => set({ warn: v })} /></Row>
      </div>
      <p className="small muted">Finished rounds are saved to your history and count towards your streak.</p>
    </Page>
  );
}

const newClock = (cfg: Cfg) => new RoundClock({ rounds: cfg.rounds, roundSec: cfg.roundSec, restSec: cfg.restSec, warnSec: cfg.warn ? 10 : 0, readySec: 5 });

function Running({ cfg, onExit }: { cfg: Cfg; onExit: () => void }) {
  const clock = useRef<RoundClock>(null!);
  clock.current ??= newClock(cfg);
  const [, force] = useState(0);
  const [paused, setPaused] = useState(false);
  const started = useRef(Date.now()), trained = useRef(0), rounds = useRef(0), saved = useRef(false);
  const [win, setWin] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => { const f = () => setWin({ w: innerWidth, h: innerHeight }); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);

  const record = () => {
    const m = emptyMetrics();
    m.rounds = rounds.current;
    return { date: started.current, type: 'timer' as const, title: 'Round timer', durationSec: Math.round(trained.current / 1000), metrics: m, notes: [`${plural(rounds.current, 'round')} of ${cfg.roundSec / 60} min`] };
  };
  /** At least one full round makes it a session. */
  const save = async () => {
    if (saved.current || rounds.current < 1) return;
    saved.current = true;
    try {
      await finishSession(record(), { adapt: false });
      await clearDraft();
      toast(`${plural(rounds.current, 'round')} saved to your history`, 'good');
    } catch { toast('Couldn’t save this session', 'bad'); }
  };
  // Left with the back gesture: finished rounds still count.
  const saveRef = useRef(save); saveRef.current = save;
  useEffect(() => { const release = holdSession(); return () => { release(); saveRef.current(); }; }, []);
  const handle = (events: ClockEvent[]) => {
    // After a spell in the background several events arrive at once: only the newest is worth hearing.
    const loud = [...events].reverse().find((e) => e.type !== 'countdown');
    for (const e of events) {
      if (e.type === 'roundEnd') { rounds.current = e.round; if (!saved.current) saveDraft(record(), false); } // in case the app gets closed
      if (e.type === 'countdown') sfx.tick();
      if (e !== loud) continue;
      if (e.type === 'roundStart') { sfx.bell(1); voice.say(`Round ${e.round}`); }
      if (e.type === 'warning') sfx.clapper();
      if (e.type === 'roundEnd') sfx.bell(3);
      if (e.type === 'done') { sfx.bell(3); voice.say('Time. Good work.'); }
    }
    if (events.some((e) => e.type === 'done')) save();
  };
  useInterval((dt) => {
    const c = clock.current;
    if (c.phase === 'round' || c.phase === 'rest') trained.current += dt;
    handle(c.tick(dt));
    force((n) => (n + 1) % 1000);
  }, 100, !paused && clock.current.phase !== 'done');

  const c = clock.current, done = c.phase === 'done';
  const phase = c.phase === 'round' ? (c.remainingSec <= 10 && cfg.warn ? 'warn' : 'round') : c.phase;
  const color = { round: 'var(--accent)', warn: 'var(--warn)', rest: 'var(--good)', ready: 'var(--info)', done: 'var(--good)' }[phase] ?? 'var(--accent)';
  const label = done ? 'Done' : paused ? 'Paused' : c.phase === 'rest' ? 'Rest' : c.phase === 'ready' ? 'Get ready' : phase === 'warn' ? 'Last 10' : 'Fight';
  const wide = win.w > win.h;
  const size = Math.min(wide ? win.w * 0.42 : win.w * 0.84, win.h * (wide ? 0.72 : 0.5));
  const end = async () => {
    if (done || (c.phase === 'ready' && c.round === 0)) { onExit(); return; }
    setPaused(true);
    const n = rounds.current;
    const a = await askSheet({ title: 'End the timer?', body: <p>{n ? `${plural(n, 'finished round')} will be saved.` : 'You haven’t finished a round yet, so nothing will be saved.'}</p>, actions: [{ value: 'end', label: 'End timer', tone: 'danger' }], cancel: 'Keep going' });
    if (!a) { setPaused(false); return; }
    await save();
    onExit();
  };
  const skip = () => { c.remainingMs = 0; handle(c.tick(0)); force((n) => n + 1); };
  const again = () => { clock.current = newClock(cfg); started.current = Date.now(); trained.current = 0; rounds.current = 0; saved.current = false; setPaused(false); force((n) => n + 1); };
  return (
    <div className={`stage timer-stage ${phase} ${wide ? 'wide' : ''}`}>
      <div className="timer-top">
        <div className="pill"><div className="lbl">Round</div><div className="big num">{Math.max(1, c.round)}<span className="muted">/{c.cfg.rounds}</span></div></div>
        <button className="icon-btn" aria-label={done ? 'Close' : 'End timer'} onClick={end}><X size={22} /></button>
      </div>
      <button className="timer-face" disabled={done} aria-label={paused ? 'Resume' : 'Pause'} onClick={() => setPaused((p) => !p)}>
        <Ring progress={done ? 1 : c.remainingSec / c.phaseTotalSec} size={size} stroke={18} color={color} />
        <span className="timer-read">
          <span className="eyebrow" style={{ color }}>{label}</span>
          <span className="huge num" style={{ fontSize: size * 0.3 }}>{done ? fmtDur(trained.current / 1000) : fmtTime(c.remainingSec)}</span>
        </span>
      </button>
      <div className="timer-foot">
        <div className="round-dots" aria-hidden="true">
          {Array.from({ length: c.cfg.rounds }, (_, i) => <i key={i} className={i + 1 < c.round || done || (i + 1 === c.round && c.phase === 'rest') ? 'done' : i + 1 === c.round ? 'cur' : ''} />)}
        </div>
        {done ? <div className="row"><button className="btn big" onClick={again}><RotateCcw size={20} /> Again</button><button className="btn primary big grow" onClick={onExit}>Finish</button></div>
          : <div className="row"><button className="btn big grow" onClick={() => setPaused((p) => !p)}>{paused ? <><Play size={20} /> Resume</> : <><Pause size={20} /> Pause</>}</button>{c.phase === 'rest' && !paused && <button className="btn big" onClick={skip}><SkipForward size={20} /> Skip rest</button>}</div>}
      </div>
      <span className="sr-only" role="status">{paused ? 'Paused' : label}</span>
    </div>
  );
}

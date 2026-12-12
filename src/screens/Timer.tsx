// Standalone round timer (no camera): configurable rounds/rest/warning with a bell.
import { useEffect, useRef, useState } from 'react';
import { Bell, Pause, Play, X } from 'lucide-react';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import { getKV, setKV } from '../data/db';
import { useInterval } from '../session/common';
import { StartGate } from '../session/StartGate';
import { Page, Ring, Seg, Toggle, fmtTime } from '../ui/components';
import { sfx } from '../lib/sfx';
import { voice } from '../lib/speech';
import { keepAwake } from '../lib/wakeLock';
import { useStore } from '../app/store';

interface Cfg { rounds: number; roundSec: number; restSec: number; warn: boolean }

export function Timer() {
  const { back } = useStore();
  const [cfg, setCfg] = useState<Cfg>({ rounds: 6, roundSec: 180, restSec: 60, warn: true });
  const [running, setRunning] = useState(false);
  useEffect(() => { getKV<Cfg>('timerCfg', cfg).then(setCfg); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Partial<Cfg>) => { const n = { ...cfg, ...p }; setCfg(n); setKV('timerCfg', n); };
  if (running) return <StartGate title="Round timer" sub="Sound on. The bell starts and ends each round." onCancel={() => setRunning(false)}><Running cfg={cfg} onExit={() => { setRunning(false); keepAwake(false); }} /></StartGate>;
  const total = cfg.rounds * cfg.roundSec + (cfg.rounds - 1) * cfg.restSec;
  return (
    <Page title="Round timer" onBack={back}>
      <div className="card timer-preview">
        <div className="eyebrow">Total time</div>
        <div className="big num">{fmtTime(total)}</div>
        <div className="pips">
          {Array.from({ length: cfg.rounds }, (_, i) => (
            <span key={i} className="pip-group"><i className="tpip work" style={{ flexGrow: cfg.roundSec }} />{i < cfg.rounds - 1 && <i className="tpip rest" style={{ flexGrow: cfg.restSec }} />}</span>
          ))}
        </div>
        <div className="small muted">{cfg.rounds} × {cfg.roundSec / 60} min rounds · {cfg.restSec} s rest</div>
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <div className="field"><div className="eyebrow">Rounds</div><Seg value={cfg.rounds} options={[3, 4, 6, 8, 10, 12].map((n) => ({ v: n, l: String(n) }))} onChange={(v) => set({ rounds: v })} /></div>
        <div className="field"><div className="eyebrow">Round length · minutes</div><Seg value={cfg.roundSec} options={[60, 120, 180, 240, 300].map((n) => ({ v: n, l: String(n / 60) }))} onChange={(v) => set({ roundSec: v })} /></div>
        <div className="field"><div className="eyebrow">Rest</div><Seg value={cfg.restSec} options={[30, 45, 60, 90].map((n) => ({ v: n, l: `${n} s` }))} onChange={(v) => set({ restSec: v })} /></div>
        <div className="setting" style={{ paddingBottom: 0 }}><div className="label"><b>10-second warning</b><span>Clapper before the bell</span></div><Toggle on={cfg.warn} onChange={(v) => set({ warn: v })} /></div>
      </div>
      <div className="sticky-cta"><button className="btn primary big block" onClick={() => setRunning(true)}><Bell size={20} /> Start</button></div>
    </Page>
  );
}

function Running({ cfg, onExit }: { cfg: Cfg; onExit: () => void }) {
  const clock = useRef(new RoundClock({ rounds: cfg.rounds, roundSec: cfg.roundSec, restSec: cfg.restSec, warnSec: cfg.warn ? 10 : 0, readySec: 5 }));
  const [, force] = useState(0);
  const [paused, setPaused] = useState(false);
  useInterval((dt) => {
    if (paused) return;
    for (const e of clock.current.tick(dt) as ClockEvent[]) {
      if (e.type === 'countdown') sfx.tick();
      if (e.type === 'roundStart') { sfx.bell(1); voice.say(`Round ${e.round}`); }
      if (e.type === 'warning') sfx.clapper();
      if (e.type === 'roundEnd') sfx.bell(3);
      if (e.type === 'done') voice.say('Workout complete.');
    }
    force((n) => (n + 1) % 1000);
  }, 100);
  const c = clock.current;
  const phase = c.phase === 'round' ? (c.remainingSec <= 10 && cfg.warn ? 'warn' : 'round') : c.phase;
  const color = { round: 'var(--accent)', warn: 'var(--warn)', rest: 'var(--good)', ready: 'var(--info)', done: 'var(--good)' }[phase] ?? 'var(--accent)';
  const label = c.phase === 'done' ? 'Done' : c.phase === 'rest' ? 'Rest' : c.phase === 'ready' ? 'Get ready' : 'Round';
  const size = Math.min(innerWidth * 0.84, innerHeight * 0.56);
  return (
    <div className={`stage timer-stage ${phase}`} onClick={() => setPaused((p) => !p)}>
      <div className="hud">
        <div className="hud-top">
          <div className="pill"><div className="lbl">{label}</div><div className="big num">{Math.max(1, c.round)}<span className="muted">/{c.cfg.rounds}</span></div></div>
          <button className="icon-btn" aria-label="End timer" onClick={(e) => { e.stopPropagation(); onExit(); }}><X size={22} /></button>
        </div>
        <div className="hud-mid">
          <div style={{ position: 'relative', display: 'grid', placeItems: 'center' }}>
            <Ring progress={c.phase === 'done' ? 1 : c.remainingSec / c.phaseTotalSec} size={size} stroke={18} color={color} />
            <div style={{ position: 'absolute', textAlign: 'center' }}>
              <div className="eyebrow" style={{ color, fontSize: 'min(2.4vh, 3.4vw)' }}>{label}</div>
              <div className="huge" style={{ fontSize: size * 0.3, color: '#fff' }}>{c.phase === 'done' ? 'DONE' : fmtTime(c.remainingSec)}</div>
            </div>
          </div>
          <div className="round-dots">
            {Array.from({ length: c.cfg.rounds }, (_, i) => <i key={i} className={i + 1 < c.round || c.phase === 'done' ? 'done' : i + 1 === c.round && c.phase !== 'ready' ? 'cur' : ''} />)}
          </div>
        </div>
        <div className="hud-bot" style={{ justifyContent: 'center' }}>
          <span className="pill row" style={{ gap: 8, fontWeight: 600 }}>{paused ? <><Play size={16} /> Paused · tap to resume</> : <><Pause size={16} /> Tap anywhere to pause</>}</span>
        </div>
      </div>
    </div>
  );
}

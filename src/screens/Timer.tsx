// Standalone round timer (no camera): configurable rounds/rest/warning with a bell.
import { useEffect, useRef, useState } from 'react';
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
  if (running) return <StartGate title="Round timer" onCancel={() => setRunning(false)}><Running cfg={cfg} onExit={() => { setRunning(false); keepAwake(false); }} /></StartGate>;
  return (
    <Page title="Round timer" onBack={back}>
      <div className="card">
        <div className="setting"><div className="label"><b>Rounds</b></div><Seg value={cfg.rounds} options={[3, 4, 6, 8, 10, 12].map((n) => ({ v: n, l: String(n) }))} onChange={(v) => set({ rounds: v })} /></div>
        <div className="setting"><div className="label"><b>Round</b></div><Seg value={cfg.roundSec} options={[60, 120, 180, 240, 300].map((n) => ({ v: n, l: `${n / 60}′` }))} onChange={(v) => set({ roundSec: v })} /></div>
        <div className="setting"><div className="label"><b>Rest</b></div><Seg value={cfg.restSec} options={[30, 45, 60, 90].map((n) => ({ v: n, l: `${n}s` }))} onChange={(v) => set({ restSec: v })} /></div>
        <div className="setting"><div className="label"><b>10-second warning</b><span>Clapper before the bell</span></div><Toggle on={cfg.warn} onChange={(v) => set({ warn: v })} /></div>
      </div>
      <p className="muted small">Total {fmtTime(cfg.rounds * cfg.roundSec + (cfg.rounds - 1) * cfg.restSec)}</p>
      <button className="btn primary big block" onClick={() => setRunning(true)}>Start</button>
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
  const color = c.phase === 'round' ? (c.remainingSec <= 10 ? 'var(--warn)' : 'var(--accent)') : 'var(--good)';
  return (
    <div className="stage" style={{ background: c.phase === 'round' ? '#0b0b0d' : '#061a0e' }} onClick={() => setPaused((p) => !p)}>
      <div className="hud">
        <div className="hud-top"><div className="pill"><div className="lbl">{c.phase === 'done' ? 'Done' : c.phase === 'rest' ? 'Rest' : c.phase === 'ready' ? 'Get ready' : 'Round'}</div><div className="big">{Math.max(1, c.round)}/{c.cfg.rounds}</div></div>
          <button className="btn" onClick={(e) => { e.stopPropagation(); onExit(); }}>End</button></div>
        <div className="hud-mid">
          <Ring progress={c.phase === 'done' ? 1 : c.remainingSec / c.phaseTotalSec} size={Math.min(innerWidth, innerHeight) * 0.8} stroke={22} color={color} />
          <div className="huge" style={{ position: 'absolute', fontSize: 'min(26vh, 24vw)', color }}>{c.phase === 'done' ? 'DONE' : fmtTime(c.remainingSec)}</div>
        </div>
        <div className="hud-bot"><span className="muted">{paused ? 'Paused — tap to resume' : 'Tap anywhere to pause'}</span></div>
      </div>
    </div>
  );
}

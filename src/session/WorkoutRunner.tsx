import { X } from 'lucide-react';
// Runs a sequence of blocks (Today's Workout, or a single-mode session) with a shared
// metrics collector and session-wide intensity (eased after "I'm gassed").
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { blockMinutes, type Block } from '../engine/adaptive';
import { MetricsCollector } from '../engine/metrics';
import type { WeakPoint } from '../engine/skillModel';
import { finishSession, loadDifficulty } from '../data/progress';
import type { SessionType } from '../data/db';
import { Coach } from './coach';
import { StartGate } from './StartGate';
import { PadsRunner } from './PadsRunner';
import { ShadowRunner } from './ShadowRunner';
import { DrillRunner } from './DrillRunner';
import { ExerciseRunner } from './ExerciseRunner';
import { RopeRunner } from './RopeRunner';
import { CooldownRunner } from './CooldownRunner';
import { Summary } from './Summary';
import { useInterval, type SessionCtx } from './common';
import { keepAwake } from '../lib/wakeLock';

export function WorkoutRunner({ blocks, level, title, type, weakPoints = [], record = false, onExit }: {
  blocks: Block[]; level: number; title: string; type: SessionType; weakPoints?: WeakPoint[]; record?: boolean; onExit: () => void;
}) {
  const { settings } = useStore();
  const [idx, setIdx] = useState(0);
  const [between, setBetween] = useState(false);
  const [betweenLeft, setBetweenLeft] = useState(10);
  const [summary, setSummary] = useState<null | { notes: string[]; dur: number; before: number; after: number }>(null);
  const [intensity, setIntensity] = useState(1);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const metrics = useRef(new MetricsCollector()).current;
  const coach = useRef(new Coach(settings.verbosity)).current;
  const startedAt = useRef(Date.now());
  const ctx: SessionCtx = useMemo(() => ({ metrics, coach, intensity, setIntensity, level, record }), [metrics, coach, intensity, level, record]);

  useEffect(() => () => { coach.stop(); keepAwake(false); }, [coach]);

  const end = async () => {
    const dur = Math.round((Date.now() - startedAt.current) / 1000);
    const notes = metrics.m.gassed.map((g) => `Gassed at ${g.at} (${g.block}) — recovery given, intensity eased.`);
    const before = (await loadDifficulty()).level;
    await finishSession({ date: startedAt.current, type, title, durationSec: dur, metrics: metrics.m, notes, level }, { adapt: type !== 'timer' });
    const after = (await loadDifficulty()).level;
    setSummary({ notes, dur, before, after });
  };

  const nextBlock = () => {
    if (idx + 1 >= blocks.length) { end(); return; }
    if (blocks.length > 1) { setBetween(true); setBetweenLeft(10); const b = blocks[idx + 1]; coach.say(`Next: ${b.title}.`, 'essential'); }
    else setIdx(idx + 1);
  };

  useInterval((dt) => {
    setBetweenLeft((l) => { const n = l - dt / 1000; if (Math.ceil(n) !== Math.ceil(l) && n <= 3 && n > 0) coach.sfx.tick(); if (n <= 0) { setBetween(false); setIdx((i) => i + 1); } return n; });
  }, 200, between);

  if (summary) return <Summary title={title} metrics={metrics.m} durationSec={summary.dur} notes={summary.notes} levelBefore={summary.before} levelAfter={summary.after} onClose={onExit} />;

  const b = blocks[idx];
  let body;
  if (between) {
    const nb = blocks[idx + 1];
    body = (
      <div className="stage" style={{ background: 'var(--bg)' }}>
        <div className="overlay-screen solid">
          <div className="muted" style={{ textTransform: 'uppercase', letterSpacing: '.15em', fontWeight: 800 }}>Up next · {idx + 2}/{blocks.length}</div>
          <div className="callout accent">{nb.title}</div>
          <div className="muted">~{Math.round(blockMinutes(nb))} min{intensity < 1 ? ' · eased intensity' : ''}</div>
          <div className="huge xl">{Math.ceil(betweenLeft)}</div>
          <div className="row"><button className="btn primary" onClick={() => { setBetween(false); setIdx(idx + 1); }}>Start now</button><button className="btn" onClick={() => setBetweenLeft((l) => l + 30)}>+30 s</button></div>
        </div>
      </div>
    );
  }

  const done = () => nextBlock();
  const key = `${idx}`;
  if (!between) switch (b.kind) {
    case 'rope': body = <RopeRunner key={key} ctx={ctx} cfg={b} onDone={done} />; break;
    case 'drill': body = <DrillRunner key={key} ctx={ctx} drill={b.drill} onDone={done} />; break;
    case 'pads': body = <PadsRunner key={key} ctx={ctx} cfg={{ ...b, title: b.title }} onDone={done} />; break;
    case 'shadow': body = <ShadowRunner key={key} ctx={ctx} cfg={b} weakPoints={weakPoints} onDone={done} />; break;
    case 'conditioning': body = <ExerciseRunner key={key} ctx={ctx} items={b.items} onDone={done} />; break;
    case 'cooldown': body = <CooldownRunner key={key} ctx={ctx} stretches={b.stretches} onDone={done} />; break;
  }
  return (
    <StartGate title={title} onCancel={onExit}>
      {body}
      <button className={confirmEnd ? 'btn danger' : 'icon-btn'} aria-label="End session"
        style={{ position: 'absolute', zIndex: 15, top: 'calc(var(--sat) + 10px)', left: '50%', transform: 'translateX(-50%)', background: confirmEnd ? 'rgba(40,0,0,.9)' : undefined }}
        onClick={() => { if (confirmEnd) end(); else { setConfirmEnd(true); setTimeout(() => setConfirmEnd(false), 3000); } }}>{confirmEnd ? 'Tap again to end' : <X size={22} />}</button>
    </StartGate>
  );
}

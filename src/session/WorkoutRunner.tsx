// Runs a sequence of blocks (Today's Workout, or a single-mode session) with a shared
// metrics collector and session-wide intensity (eased after "I'm gassed").
import { X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { blockMinutes, type Block } from '../engine/adaptive';
import { MetricsCollector } from '../engine/metrics';
import { nextFocus, type WeakPoint } from '../engine/skillModel';
import { finishSession, hasContent, loadDifficulty } from '../data/progress';
import { clearDraft, holdSession, saveDraft } from '../data/draft';
import type { SessionType } from '../data/db';
import { describe } from './blockText';
import { Coach } from './coach';
import { finalLine } from './coachLines';
import { StartGate } from './StartGate';
import { PadsRunner } from './PadsRunner';
import { ShadowRunner } from './ShadowRunner';
import { DrillRunner } from './DrillRunner';
import { ExerciseRunner } from './ExerciseRunner';
import { RopeRunner } from './RopeRunner';
import { CooldownRunner } from './CooldownRunner';
import { Summary } from './Summary';
import { holdPersonal } from './personal';
import { capital, cornerOf, Live, useTick, type SessionCtx } from './common';
import { trainingClock } from './trainingClock';
import { keepAwake } from '../lib/wakeLock';

const BETWEEN_SEC = 12;
/** How often a running session is written down. */
const DRAFT_MS = 15_000;

export function WorkoutRunner({ blocks, level, title, type, weakPoints = [], record, onExit }: {
  blocks: Block[]; level: number; title: string; type: SessionType; weakPoints?: WeakPoint[]; record?: boolean; onExit: () => void;
}) {
  const { settings } = useStore();
  const [idx, setIdx] = useState(0);
  const [between, setBetween] = useState(false);
  const betweenLeft = useRef(BETWEEN_SEC);
  const [summary, setSummary] = useState<null | { notes: string[]; dur: number; before: number; after: number; early: boolean; saved: boolean }>(null);
  const [intensity, setIntensity] = useState(1);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const metricsRef = useRef<MetricsCollector>(null as unknown as MetricsCollector);
  metricsRef.current ??= new MetricsCollector();
  const metrics = metricsRef.current;
  const coachRef = useRef<Coach>(null as unknown as Coach);
  coachRef.current ??= new Coach(settings.verbosity);
  const coach = coachRef.current;
  const startedAt = useRef(0);
  const ended = useRef(false);
  const ctx: SessionCtx = useMemo(() => ({ metrics, coach, intensity, setIntensity, level, record: record ?? settings.recordDrills, last: idx === blocks.length - 1 }), [metrics, coach, intensity, level, record, settings.recordDrills, idx, blocks.length]);
  // One session for the learning too, from the first part to the end of the review.
  useEffect(() => holdPersonal(settings.stance, settings.learnStyle).release, [settings.stance, settings.learnStyle]);
  const onStart = useCallback(() => { startedAt.current ||= Date.now(); }, []);
  useEffect(() => holdSession(), []);

  /** time spent training: not while paused, and not while the phone is locked */
  const trainedMs = useRef(0), draftIn = useRef(DRAFT_MS);
  useTick((dt) => {
    if (!startedAt.current || ended.current || document.hidden) return;
    if (!trainingClock.paused) trainedMs.current += dt;
    if ((draftIn.current -= dt) <= 0) writeDraft();
  }, 250);

  const current = () => {
    const dur = Math.round(trainedMs.current / 1000);
    const notes = metrics.m.gassed.map((g) => `${capital(g.block)}: stopped at ${g.at}, recovered, and the rest was eased.`);
    const corner = cornerOf(metrics.m, settings.stance).notes;
    return { date: startedAt.current || Date.now(), type, title, durationSec: dur, metrics: metrics.m, notes, level, ...(corner.length ? { corner: corner.slice() } : {}) };
  };
  const writeDraft = () => { draftIn.current = DRAFT_MS; if (startedAt.current && !ended.current) saveDraft(current(), type !== 'timer'); };
  const save = async () => {
    const rec = current();
    const id = await finishSession(rec, { adapt: type !== 'timer' });
    await clearDraft();
    return { dur: rec.durationSec, notes: rec.notes, saved: id !== null };
  };
  const draftRef = useRef(writeDraft); draftRef.current = writeDraft;
  useEffect(() => {
    // iOS may never bring the app back, so going to the background counts as a possible end.
    const hide = () => { if (document.hidden) draftRef.current(); }, leave = () => draftRef.current();
    document.addEventListener('visibilitychange', hide); addEventListener('pagehide', leave);
    return () => { document.removeEventListener('visibilitychange', hide); removeEventListener('pagehide', leave); };
  }, []);
  const saveRef = useRef(save); saveRef.current = save;

  useEffect(() => () => {
    coach.stop(); keepAwake(false);
    // Left with the back gesture: what you did still counts.
    if (!ended.current && startedAt.current && hasContent(metrics.m)) { ended.current = true; saveRef.current().catch(() => {}); }
  }, [coach, metrics]);

  const end = async (early: boolean) => {
    if (ended.current) return; // a double tap must not save the session twice
    ended.current = true;
    coach.say(finalLine(metrics.m, nextFocus(metrics.m).title, early), 'essential', early ? 'urgent' : 'normal');
    const before = (await loadDifficulty()).level;
    let r = { dur: 0, notes: [] as string[], saved: false };
    try { r = await save(); } catch (e) { console.error(e); r.notes = ['This session could not be saved. The phone may be out of storage.']; }
    const after = (await loadDifficulty()).level;
    setSummary({ ...r, before, after, early });
  };

  const startNext = () => { setBetween(false); setIdx(idx + 1); };
  const nextBlock = () => {
    if (ended.current) return;
    writeDraft();
    if (idx + 1 >= blocks.length) { end(false); return; }
    betweenLeft.current = BETWEEN_SEC;
    setBetween(true);
    coach.say(`Next: ${blocks[idx + 1].title}.`, 'essential');
  };

  useTick((dt) => {
    const was = Math.ceil(betweenLeft.current);
    betweenLeft.current -= dt / 1000;
    const n = Math.ceil(betweenLeft.current);
    if (n !== was && n <= 3 && n > 0) coach.count(n);
    if (betweenLeft.current <= 0) startNext();
  }, 100, between);

  if (summary) return <Summary startedAt={startedAt.current} title={title} metrics={metrics.m} durationSec={summary.dur} notes={summary.notes} levelBefore={summary.before} levelAfter={summary.after} early={summary.early} saved={summary.saved} onClose={onExit} />;

  const b = blocks[idx];
  let body;
  if (between) {
    const nb = blocks[idx + 1];
    body = (
      <div className="stage" style={{ background: 'var(--bg)' }}>
        <div className="overlay-screen solid between">
          <div className="between-road" aria-hidden="true">{blocks.map((_, i) => <i key={i} className={i <= idx ? 'done' : i === idx + 1 ? 'on' : ''} />)}</div>
          <div className="s-lbl">Up next · {idx + 2} of {blocks.length}</div>
          <div className="s-big" style={{ color: 'var(--accent)', fontSize: 'min(16vw, 18vh)' }}>{nb.title}</div>
          <Live className="s-count" get={() => Math.max(1, Math.ceil(betweenLeft.current))} />
          <p className="s-note">{describe(nb)}</p>
          <div className="muted">About {Math.max(1, Math.round(blockMinutes(nb)))} min{intensity < 1 ? ' · eased' : ''}</div>
          <div className="row"><button className="btn primary" onClick={startNext}>Start now</button><button className="btn" onClick={() => { betweenLeft.current += 30; }}>+30 s</button></div>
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
    case 'conditioning': body = <ExerciseRunner key={key} ctx={ctx} items={b.items} title={b.title} onDone={done} />; break;
    case 'cooldown': body = <CooldownRunner key={key} ctx={ctx} stretches={b.stretches} onDone={done} />; break;
  }
  return (
    <StartGate title={title} onCancel={onExit} onStart={onStart}>
      {body}
      <EndButton sure={confirmEnd} onTap={() => { if (confirmEnd) end(true); else setConfirmEnd(true); }} onCalm={() => setConfirmEnd(false)}
        onSkip={!between && idx + 1 < blocks.length ? () => { setConfirmEnd(false); coach.stop(); done(); } : undefined} />
    </StartGate>
  );
}

function EndButton({ sure, onTap, onCalm, onSkip }: { sure: boolean; onTap: () => void; onCalm: () => void; onSkip?: () => void }) {
  const calm = useRef(onCalm); calm.current = onCalm;
  useEffect(() => { if (!sure) return; const t = setTimeout(() => calm.current(), 3000); return () => clearTimeout(t); }, [sure]);
  return (<>
    {sure && onSkip && <button className="s-end s-skip btn" onClick={onSkip}>Skip this part</button>}
    <button className={`s-end ${sure ? 'btn sure' : 'icon-btn'}`} aria-label="End session" onClick={onTap}>{sure ? 'Tap again to end' : <X size={22} />}</button>
  </>);
}

// Lesson player: explanation → demo → guided practice with tracking → pass criteria.
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { findLesson, lessonDrill } from '../content/lessons';
import { getKV, setKV } from '../data/db';
import { finishSession } from '../data/progress';
import { MetricsCollector, overallCleanPct } from '../engine/metrics';
import { parseCombo } from '../engine/combos';
import { Coach } from '../session/coach';
import type { SessionCtx } from '../session/common';
import { DrillRunner } from '../session/DrillRunner';
import { GuardHoldRunner } from '../session/GuardHoldRunner';
import { PadsRunner } from '../session/PadsRunner';
import { ShadowRunner } from '../session/ShadowRunner';
import { ReadRunner } from '../session/ReadRunner';
import { Quiz } from '../ui/Quiz';
import { StartGate } from '../session/StartGate';
import { StickFigure } from '../ui/StickFigure';
import { Page } from '../ui/components';
import { useCoachData } from './useCoachData';
import type { LessonProgress } from './Lessons';

export function Lesson({ id }: { id: string }) {
  const { settings, back } = useStore();
  const found = findLesson(id);
  const data = useCoachData();
  const [stage, setStage] = useState<'learn' | 'practice' | 'quiz' | 'result'>('learn');
  const [result, setResult] = useState<{ passed: boolean; detail: string } | null>(null);
  const metrics = useRef(new MetricsCollector()).current;
  const coach = useRef(new Coach(settings.verbosity)).current;
  const [intensity, setIntensity] = useState(1);
  const startedAt = useRef(0);
  const ctx: SessionCtx = useMemo(() => ({ metrics, coach, intensity, setIntensity, level: data.difficulty.level, record: false }), [metrics, coach, intensity, data.difficulty.level]);
  if (!found) return <Page title="Lesson"><p>Lesson not found.</p></Page>;
  const { lesson, track } = found;

  const complete = async (passed: boolean, detail: string) => {
    if (passed) {
      const prog = await getKV<LessonProgress>('lessons', {});
      prog[lesson.id] = { passed: true, date: Date.now() };
      await setKV('lessons', prog);
    }
    if (startedAt.current) await finishSession({ date: startedAt.current, type: 'lesson', title: lesson.title, durationSec: Math.round((Date.now() - startedAt.current) / 1000), metrics: metrics.m, notes: metrics.m.gassed.map((g) => `Gassed at ${g.at}`) }, { adapt: false });
    coach.say(passed ? 'Lesson passed.' : 'Not yet. Go again when you’re ready.', 'essential');
    setResult({ passed, detail });
    setStage('result');
  };

  if (stage === 'practice') {
    const p = lesson.practice;
    let body = null;
    if (p.type === 'drill') body = <DrillRunner ctx={ctx} drill={lessonDrill(lesson, data.difficulty.level)!} onDone={(r) => complete(r.passed, r.passed ? lesson.pass : r.gassed ? 'Gassed — logged honestly.' : 'Drill not finished.')} />;
    if (p.type === 'guard') body = <GuardHoldRunner ctx={ctx} seconds={p.seconds} label={p.label} onDone={(f) => complete(f >= 0.8, `${Math.round(f * 100)}% of the time in good position (need 80%).`)} />;
    if (p.type === 'shadow') body = <ShadowRunner ctx={ctx} cfg={{ rounds: p.rounds, roundSec: p.roundSec, restSec: 30 }} onDone={() => {
      const c = overallCleanPct(metrics.m) ?? 0;
      complete(c >= p.passClean && metrics.m.guardDrops <= p.maxGuardDrops, `${Math.round(c * 100)}% clean, ${metrics.m.guardDrops} guard drops.`);
    }} />;
    if (p.type === 'read') body = <ReadRunner ctx={ctx} cfg={p} onDone={(r) => {
      const ok = r.dodged + r.held, rate = r.total ? ok / r.total : 0;
      const weak = Object.entries(r.byTell).filter(([, v]) => v.n >= 2 && v.ok / v.n < 0.5).map(([k]) => k);
      complete(rate >= p.pass, `Read ${ok} of ${r.total} right (need ${Math.round(p.pass * 100)}%). ${r.tagged} tagged${r.bit ? `, bit on ${r.bit} feint${r.bit > 1 ? 's' : ''}` : ''}.${weak.length ? ` Missed most often: ${weak.join(', ')} tells.` : ''}`);
    }} />;
    if (p.type === 'pads') body = <PadsRunner ctx={ctx} cfg={{ rounds: 1, roundSec: 600, restSec: 0, fixedCombos: p.combos, title: lesson.title, combos: p.list, weights: Object.fromEntries(parseCombo(p.list?.[0] ?? '1-2').flatMap((t) => (t.kind === 'punch' ? [[t.base, 2]] : []))) }} onDone={() => {
      const m = metrics.m.combos; const c = m.total ? m.clean / m.total : 0;
      complete(c >= p.passClean, `${m.clean}/${m.total} combos clean.`);
    }} />;
    return <StartGate title={lesson.title} onCancel={() => setStage('learn')}>{body}</StartGate>;
  }

  if (stage === 'quiz' && lesson.practice.type === 'quiz') {
    const p = lesson.practice;
    return (
      <Page title={lesson.title}>
        <Quiz questions={p.questions} onDone={(n) => complete(n / p.questions.length >= p.pass, `${n} of ${p.questions.length} right (need ${Math.ceil(p.pass * p.questions.length)}).`)} />
      </Page>
    );
  }

  return (
    <Page title={track.title}>
      <h1 style={{ fontFamily: 'var(--display)', fontStyle: 'italic', textTransform: 'uppercase', fontSize: 34, margin: '0 0 10px', letterSpacing: '-0.02em' }}>{lesson.title}</h1>
      {stage === 'result' && result && (
        <div className="card" style={{ borderColor: result.passed ? 'var(--good)' : 'var(--bad)', marginBottom: 14 }}>
          <div className={`callout ${result.passed ? 'good' : 'bad'}`} style={{ fontSize: 34 }}>{result.passed ? 'Passed' : 'Not yet'}</div>
          <div>{result.detail}</div>
        </div>
      )}
      <div className="card" style={{ marginBottom: 14 }}>
        {lesson.explain.map((e, i) => <p key={i} style={{ margin: '6px 0' }}>{e}</p>)}
      </div>
      {lesson.sections?.map((s) => (
        <div key={s.h} className="card" style={{ marginBottom: 14 }}>
          <div className="small" style={{ textTransform: 'uppercase', fontWeight: 900, letterSpacing: '.08em', color: 'var(--accent)', marginBottom: 6 }}>{s.h}</div>
          <ul style={{ margin: 0, paddingLeft: 20 }}>{s.items.map((it, i) => <li key={i} style={{ margin: '5px 0' }}>{it}</li>)}</ul>
        </div>
      ))}
      <div className="card" style={{ marginBottom: 14, background: '#101014' }}>
        <div className="small muted" style={{ textTransform: 'uppercase', fontWeight: 800, letterSpacing: '.08em' }}>What good looks like</div>
        <StickFigure moves={lesson.demo} southpaw={settings.stance === 'southpaw'} size={240} />
      </div>
      <div className="card tight" style={{ marginBottom: 14 }}><b>Pass:</b> {lesson.pass}</div>
      {lesson.honesty && <div className="card tight small muted" style={{ marginBottom: 14 }}>📷 {lesson.honesty}</div>}
      {lesson.practice.type === 'none'
        ? <button className="btn primary big block" onClick={() => complete(true, 'Marked as done.')}>Mark as done</button>
        : lesson.practice.type === 'quiz'
          ? <button className="btn primary big block" onClick={() => setStage('quiz')}>{stage === 'result' ? 'Quiz again' : 'Take the quiz'}</button>
          : <button className="btn primary big block" onClick={() => { startedAt.current = Date.now(); setStage('practice'); }}>{stage === 'result' ? 'Practice again' : 'Start practice'}</button>}
      <button className="btn ghost block" style={{ marginTop: 8 }} onClick={back}>Back to lessons</button>
    </Page>
  );
}

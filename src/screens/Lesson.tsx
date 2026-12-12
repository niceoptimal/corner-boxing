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
import { Demo3D } from '../ui/Demo3D';
import { Camera, CheckCircle2, ExternalLink, FlaskConical, Lightbulb, ListChecks, RotateCcw, Target, TriangleAlert, XCircle, type LucideIcon } from 'lucide-react';
import { SOURCES } from '../content/sources';
import { Page } from '../ui/components';
import { useCoachData } from './useCoachData';
import type { LessonProgress } from './Lessons';

export function Lesson({ id }: { id: string }) {
  const { settings } = useStore();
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

  const secStyle = (h: string): [string, LucideIcon] =>
    /error/i.test(h) ? ['errors', TriangleAlert] : /fix/i.test(h) ? ['fix', CheckCircle2] : /research/i.test(h) ? ['research', FlaskConical] : ['plain', Lightbulb];
  const practiceLabel = { drill: 'Tracked drill', guard: 'Tracked hold', shadow: 'Tracked round', pads: 'Pad work', read: 'Reading test', quiz: 'Quiz', none: 'Reading' }[lesson.practice.type];
  const cta = lesson.practice.type === 'none'
    ? <button className="btn primary big block" onClick={() => complete(true, 'Marked as done.')}><CheckCircle2 size={20} /> Mark as done</button>
    : lesson.practice.type === 'quiz'
      ? <button className="btn primary big block" onClick={() => setStage('quiz')}>{stage === 'result' ? <><RotateCcw size={20} /> Quiz again</> : <><ListChecks size={20} /> Take the quiz</>}</button>
      : <button className="btn primary big block" onClick={() => { startedAt.current = Date.now(); setStage('practice'); }}>{stage === 'result' ? <><RotateCcw size={20} /> Practise again</> : <><Target size={20} /> Start practice</>}</button>;

  return (
    <Page title={track.title}>
      <div className="lesson-title">{lesson.title}</div>
      <div className="lesson-meta">
        <span className="chip accent">{practiceLabel}</span>
        {lesson.sources?.length ? <span className="chip"><FlaskConical size={12} /> {lesson.sources.length} source{lesson.sources.length > 1 ? 's' : ''}</span> : null}
      </div>
      {stage === 'result' && result && (
        <div className={`card result-card ${result.passed ? 'good' : 'bad'}`}>
          <span className="ic">{result.passed ? <CheckCircle2 size={26} /> : <XCircle size={26} />}</span>
          <div className="grow"><div className="big">{result.passed ? 'Passed' : 'Not yet'}</div><div className="small" style={{ marginTop: 4, color: 'var(--text-2)' }}>{result.detail}</div></div>
        </div>
      )}
      <div className="card prose" style={{ marginBottom: 14 }}>
        {lesson.explain.map((e, i) => <p key={i}>{e}</p>)}
      </div>
      {lesson.sections?.map((sec) => {
        const [cls, Icon] = secStyle(sec.h);
        return (
          <div key={sec.h} className={`card sec ${cls}`}>
            <div className="sec-h"><Icon size={15} /> {sec.h}</div>
            <ul>{sec.items.map((it, i) => <li key={i}>{it}</li>)}</ul>
          </div>
        );
      })}
      <div className="card" style={{ marginBottom: 14, padding: 14 }}>
        <div className="eyebrow" style={{ margin: '2px 4px 10px' }}>What good looks like</div>
        <Demo3D moves={lesson.demo} southpaw={settings.stance === 'southpaw'} />
      </div>
      <div className="card tight pass-card" style={{ marginBottom: 14 }}>
        <span className="ic"><Target size={18} /></span>
        <div><div className="eyebrow">To pass</div><div style={{ marginTop: 2, fontWeight: 600 }}>{lesson.pass}</div></div>
      </div>
      {lesson.honesty && <div className="card tight note-card" style={{ marginBottom: 14 }}><Camera size={18} className="ic" /><div>{lesson.honesty}</div></div>}
      {lesson.sources?.length ? (
        <div className="card sources" style={{ marginBottom: 14 }}>
          <div className="eyebrow" style={{ marginBottom: 12 }}>Sources</div>
          <ol>
            {lesson.sources.map((ci, i) => {
              const src = SOURCES[ci.s];
              return (
                <li key={i}>
                  <a href={src.url} target="_blank" rel="noopener noreferrer">{src.title}<ExternalLink size={13} /></a>
                  <div className="by">{src.by} · {src.year} · {src.kind}{ci.at ? <> · <span className="at">{ci.at}</span></> : null}</div>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
      <div className="sticky-cta">{cta}</div>
    </Page>
  );
}

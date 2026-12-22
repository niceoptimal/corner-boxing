// Lesson player: explanation → demo → guided practice with tracking → pass criteria.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Camera, Check, CheckCircle2, ExternalLink, FlaskConical, Lightbulb, ListChecks, RotateCcw, Target, TriangleAlert, XCircle, type LucideIcon } from 'lucide-react';
import { useStore } from '../app/store';
import { findLesson, lessonDrill } from '../content/lessons';
import { SOURCES } from '../content/sources';
import { getKV, setKV } from '../data/db';
import { useCoachData, type LessonProgress } from '../data/coachData';
import { finishSession } from '../data/progress';
import { MetricsCollector, overallCleanPct } from '../engine/metrics';
import { parseCombo } from '../engine/combos';
import { Coach } from '../session/coach';
import type { SessionCtx } from '../session/common';
import { StartGate } from '../session/StartGate';
import { Quiz } from '../ui/Quiz';
import { Page, fmtAgo } from '../ui/components';
import { toast } from '../ui/sheet';
import { Live } from './Live';
import { Demo3D, DrillRunner, GuardHoldRunner, PadsRunner, ReadRunner, ShadowRunner } from './lazy';
import { lessonAfter } from './nextStep';
import { MistakeReview, ReviewButton, useMistakes } from '../session/review/entry';

const KIND_LABEL = { drill: 'Tracked drill', guard: 'Tracked hold', shadow: 'Tracked round', pads: 'Pad work', read: 'Reading test', quiz: 'Quiz', none: 'Reading' };
const secStyle = (h: string): [string, LucideIcon] =>
  /error/i.test(h) ? ['errors', TriangleAlert] : /fix/i.test(h) ? ['fix', CheckCircle2] : /research/i.test(h) ? ['research', FlaskConical] : ['plain', Lightbulb];

export function Lesson({ id }: { id: string }) {
  const { settings, replace, back } = useStore();
  const found = findLesson(id);
  const data = useCoachData();
  const [stage, setStage] = useState<'learn' | 'practice' | 'quiz' | 'result'>('learn');
  const [result, setResult] = useState<{ passed: boolean; detail: string } | null>(null);
  // A new collector for every attempt: a failed try must not drag the next one down.
  const [metrics, setMetrics] = useState(() => new MetricsCollector());
  const coach = useRef(new Coach(settings.verbosity)).current;
  const [intensity, setIntensity] = useState(1);
  const startedAt = useRef(0), finished = useRef(false);
  const [level, setLevel] = useState(data.difficulty.level);
  const ctx: SessionCtx = useMemo(() => ({ metrics, coach, intensity, setIntensity, level, record: settings.recordDrills }), [metrics, coach, intensity, level, settings.recordDrills]);
  const source = useMemo(() => (stage === 'result' ? { metrics: metrics.m } : null), [stage, metrics]);
  const mistakes = useMistakes(source);
  const [review, setReview] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (stage === 'result') top.current?.closest('.page')?.scrollTo({ top: 0 }); }, [stage]);
  if (!found) return <Page title="Lesson"><p>This lesson isn’t in the app any more.</p><button className="btn" onClick={back}>Back to lessons</button></Page>;
  const { lesson, track } = found;
  const li = track.lessons.findIndex((l) => l.id === lesson.id);
  const passedAt = data.lessons[lesson.id]?.passed ? data.lessons[lesson.id].date : null;

  const start = () => {
    setMetrics(new MetricsCollector()); setIntensity(1); setLevel(data.difficulty.level);
    startedAt.current = Date.now(); finished.current = false;
    setStage('practice');
  };
  const complete = async (passed: boolean, detail: string) => {
    if (finished.current) return;
    finished.current = true;
    setResult({ passed, detail });
    setStage('result');
    coach.say(passed ? 'Lesson passed.' : 'Not yet. Go again when you’re ready.', 'essential');
    try {
      if (passed) {
        const prog = await getKV<LessonProgress>('lessons', {});
        await setKV('lessons', { ...prog, [lesson.id]: { passed: true, date: Date.now() } });
      }
      if (startedAt.current) await finishSession({ date: startedAt.current, type: 'lesson', title: lesson.title, durationSec: Math.round((Date.now() - startedAt.current) / 1000), metrics: metrics.m, notes: metrics.m.gassed.map((g) => `Gassed at ${g.at}`) }, { adapt: false });
    } catch { toast('Couldn’t save this result. Your phone’s storage may be full.', 'bad'); }
    startedAt.current = 0;
  };

  if (stage === 'practice') {
    const p = lesson.practice;
    let body = null;
    if (p.type === 'drill') body = <DrillRunner ctx={ctx} drill={lessonDrill(lesson, level, settings.stance)!} onDone={(r) => complete(r.passed, r.passed ? lesson.pass : r.gassed ? 'You ran out of gas. Logged honestly: rest, then go again.' : 'You left the drill before the last clean rep.')} />;
    if (p.type === 'guard') body = <GuardHoldRunner ctx={ctx} seconds={p.seconds} label={p.label} onDone={(f) => complete(f >= 0.8, `In a good position ${Math.round(f * 100)}% of the time. You need 80%.`)} />;
    if (p.type === 'shadow') body = <ShadowRunner ctx={ctx} cfg={{ rounds: p.rounds, roundSec: p.roundSec, restSec: 30 }} onDone={() => {
      const c = overallCleanPct(metrics.m), drops = metrics.m.guardDrops;
      if (c === null) { complete(false, 'No punches were tracked. Check the camera can see you from head to hips.'); return; }
      complete(c >= p.passClean && drops <= p.maxGuardDrops, `${Math.round(c * 100)}% clean (need ${Math.round(p.passClean * 100)}%), ${drops} guard drop${drops === 1 ? '' : 's'} (${p.maxGuardDrops} allowed).`);
    }} />;
    if (p.type === 'read') body = <ReadRunner ctx={ctx} cfg={p} onDone={(r) => {
      const ok = r.dodged + r.held, rate = r.total ? ok / r.total : 0;
      const weak = Object.entries(r.byTell).filter(([, v]) => v.n >= 2 && v.ok / v.n < 0.5).map(([k]) => k);
      complete(rate >= p.pass, `You read ${ok} of ${r.total} right (need ${Math.round(p.pass * 100)}%). Hit ${r.tagged} time${r.tagged === 1 ? '' : 's'}${r.bit ? `, fooled by ${r.bit} feint${r.bit > 1 ? 's' : ''}` : ''}.${weak.length ? ` Missed most often: ${weak.join(', ')} tells.` : ''}`);
    }} />;
    if (p.type === 'pads') body = <PadsRunner ctx={ctx} cfg={{ rounds: 1, roundSec: 600, restSec: 0, fixedCombos: p.combos, title: lesson.title, combos: p.list, weights: Object.fromEntries(parseCombo(p.list?.[0] ?? '1-2').flatMap((t) => (t.kind === 'punch' ? [[t.base, 2]] : []))) }} onDone={() => {
      const m = metrics.m.combos, c = m.total ? m.clean / m.total : 0;
      // Leaving after two good combos isn't the test.
      const enough = m.total >= Math.ceil(p.combos * 0.8);
      complete(enough && c >= p.passClean, enough ? `${m.clean} of ${m.total} combos clean (need ${Math.round(p.passClean * 100)}%).` : `You did ${m.total} of ${p.combos} combos. Finish the set to pass.`);
    }} />;
    return <Live what="practice" onLeave={() => setStage('learn')}><StartGate title={lesson.title} onCancel={() => setStage('learn')}>{body}</StartGate></Live>;
  }

  if (stage === 'quiz' && lesson.practice.type === 'quiz') {
    const p = lesson.practice;
    return (
      <Page title={lesson.title} onBack={() => setStage('learn')}>
        <Quiz questions={p.questions} onDone={(n) => complete(n / p.questions.length >= p.pass, `${n} of ${p.questions.length} right. You need ${Math.ceil(p.pass * p.questions.length)}.`)} />
      </Page>
    );
  }

  if (review && mistakes) return <MistakeReview moments={mistakes} inSession onClose={() => setReview(false)} />;

  const next = lessonAfter(lesson.id, data.lessons, data.placement, data.openedTracks);
  const done = result ? result.passed : !!passedAt;
  const type = lesson.practice.type;
  const goNext = next && <button className="btn primary big block" onClick={() => replace({ name: 'lesson', id: next.id })}><span className="clip">Next: {next.title}</span> <ArrowRight size={20} /></button>;
  const act = type === 'none'
    ? (done ? null : <button className="btn primary big block" onClick={() => { finished.current = false; complete(true, 'Marked as read.'); }}><CheckCircle2 size={20} /> Mark as read</button>)
    : <button className={`btn big ${done && next ? '' : 'primary block'}`} aria-label={done ? 'Practise again' : undefined} onClick={() => { if (type === 'quiz') { finished.current = false; setStage('quiz'); } else start(); }}>
      {done ? <><RotateCcw size={20} />{next ? '' : ' Practise again'}</> : result ? <><RotateCcw size={20} /> Try again</> : type === 'quiz' ? <><ListChecks size={20} /> Take the quiz</> : <><Target size={20} /> Start practice</>}</button>;

  return (
    <Page title={`Lesson ${li + 1} of ${track.lessons.length}`} footer={<div className="row">{act}{done && goNext && <div className="grow">{goNext}</div>}</div>}>
      <div ref={top} />
      <h2 className="lesson-title">{lesson.title}</h2>
      <div className="lesson-meta">
        <span className="chip accent">{track.title}</span>
        {passedAt && !result && <span className="chip good"><Check size={12} strokeWidth={3} /> Passed {fmtAgo(passedAt).toLowerCase()}</span>}
        <span className="chip">{KIND_LABEL[type]}</span>
        {lesson.sources?.length ? <span className="chip"><FlaskConical size={12} /> {lesson.sources.length} source{lesson.sources.length > 1 ? 's' : ''}</span> : null}
      </div>
      {stage === 'result' && result && (
        <div className={`card result-card ${result.passed ? 'good' : 'bad'}`} role="status">
          <span className="ic">{result.passed ? <CheckCircle2 size={26} /> : <XCircle size={26} />}</span>
          <div className="grow"><div className="big">{result.passed ? 'Passed' : 'Not yet'}</div><div className="small">{result.detail}</div></div>
        </div>
      )}
      {stage === 'result' && mistakes && <div style={{ marginBottom: 12 }}><ReviewButton quiet moments={mistakes} onOpen={() => setReview(true)} /></div>}
      <div className="card lesson-demo"><Demo3D moves={lesson.demo} southpaw={settings.stance === 'southpaw'} height={330} /></div>
      <div className="prose">{lesson.explain.map((e, i) => <p key={i}>{e}</p>)}</div>
      {lesson.sections?.map((sec) => {
        const [cls, Icon] = secStyle(sec.h);
        return <section key={sec.h} className={`card sec ${cls}`}><h3 className="sec-h"><Icon size={16} /> {sec.h}</h3><ul>{sec.items.map((it, i) => <li key={i}>{it}</li>)}</ul></section>;
      })}
      <div className="card tight pass-card"><span className="icon-tile"><Target size={18} /></span><div><div className="small muted">{type === 'none' ? 'To finish' : 'To pass'}</div><b>{lesson.pass}</b></div></div>
      {lesson.honesty && <div className="card tight note-card"><Camera size={18} className="ic" /><div>{lesson.honesty}</div></div>}
      {lesson.sources?.length ? (
        <section className="card sources">
          <h3 className="sec-h">Where this comes from</h3>
          <ol>
            {lesson.sources.map((ci, i) => {
              const src = SOURCES[ci.s];
              return (
                <li key={i}>
                  <a href={src.url} target="_blank" rel="noopener noreferrer">{src.title}<ExternalLink size={13} aria-label="(opens in your browser)" /></a>
                  <div className="by">{src.by} · {src.year} · {src.kind}{ci.at ? <> · <span className="at">{ci.at}</span></> : null}</div>
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
    </Page>
  );
}

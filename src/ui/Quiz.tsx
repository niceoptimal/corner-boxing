// Tap-through quiz for knowledge lessons (reading tells etc.).
import { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { QuizQ } from '../content/lessons';
import { haptic } from '../lib/native';

/** The same questions with their options in random order, so the right answer can't be learned by position. */
export function shuffleOptions(qs: QuizQ[], rand: () => number = Math.random): QuizQ[] {
  return qs.map((q) => {
    const order = q.options.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
  });
}

export function Quiz({ questions, onDone }: { questions: QuizQ[]; onDone: (correct: number) => void }) {
  const [qs] = useState(() => shuffleOptions(questions));
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [results, setResults] = useState<boolean[]>([]);
  const head = useRef<HTMLHeadingElement>(null), why = useRef<HTMLDivElement>(null);
  useEffect(() => { if (i > 0) { head.current?.focus({ preventScroll: true }); head.current?.closest('.page')?.scrollTo({ top: 0 }); } }, [i]);
  useEffect(() => { if (picked !== null) why.current?.scrollIntoView({ block: 'nearest' }); }, [picked]);
  const q = qs[i], last = i + 1 >= qs.length, right = results.filter(Boolean).length;
  const pick = (k: number) => {
    if (picked !== null) return;
    setPicked(k);
    setResults((r) => [...r, k === q.answer]);
    if (k === q.answer) haptic.success(); else haptic.warn();
  };
  const next = () => { if (last) { onDone(right); return; } setI(i + 1); setPicked(null); };
  return (
    <div className="quiz">
      <div className="quiz-steps" role="img" aria-label={`Question ${i + 1} of ${qs.length}, ${right} right so far`}>
        {qs.map((_, k) => <i key={k} className={k < results.length ? (results[k] ? 'ok' : 'no') : k === i ? 'cur' : ''} />)}
      </div>
      <div className="small muted">Question {i + 1} of {qs.length}</div>
      <h2 ref={head} tabIndex={-1} className="quiz-q">{q.q}</h2>
      <div className="stack">
        {q.options.map((o, k) => {
          const st = picked === null ? '' : k === q.answer ? 'good' : k === picked ? 'bad' : 'dim';
          return (
            <button key={k} className={`quiz-opt ${st}`} aria-disabled={picked !== null} onClick={() => pick(k)}>
              <span className="grow">{o}</span>
              {st === 'good' && <Check size={18} strokeWidth={3} aria-label="Correct answer" />}{st === 'bad' && <X size={18} strokeWidth={3} aria-label="Your answer, wrong" />}
            </button>
          );
        })}
      </div>
      {picked !== null && (
        <div className="quiz-why" ref={why} role="status">
          <p><b className={picked === q.answer ? 'good-text' : 'bad-text'}>{picked === q.answer ? 'Right.' : 'Not quite.'}</b> {q.why}</p>
          <button className="btn primary big block" onClick={next}>{last ? 'See result' : 'Next question'}</button>
        </div>
      )}
    </div>
  );
}

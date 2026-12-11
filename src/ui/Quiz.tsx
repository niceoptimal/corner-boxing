// Tap-through quiz for knowledge lessons (reading tells etc.).
import { useState } from 'react';
import type { QuizQ } from '../content/lessons';

export function Quiz({ questions, onDone }: { questions: QuizQ[]; onDone: (correct: number) => void }) {
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [correct, setCorrect] = useState(0);
  const q = questions[i];
  const pick = (k: number) => { if (picked !== null) return; setPicked(k); if (k === q.answer) setCorrect((c) => c + 1); };
  const next = () => {
    if (i + 1 >= questions.length) { onDone(correct); return; }
    setI(i + 1); setPicked(null);
  };
  return (
    <div className="card">
      <div className="small muted" style={{ textTransform: 'uppercase', fontWeight: 800, letterSpacing: '.08em' }}>Question {i + 1} of {questions.length} · {correct} right</div>
      <h3 style={{ fontSize: 22, margin: '10px 0 14px' }}>{q.q}</h3>
      <div style={{ display: 'grid', gap: 8 }}>
        {q.options.map((o, k) => {
          const state = picked === null ? '' : k === q.answer ? 'good' : k === picked ? 'bad' : '';
          return (
            <button key={k} className="btn block" onClick={() => pick(k)}
              style={{ textAlign: 'left', borderColor: state === 'good' ? 'var(--good)' : state === 'bad' ? 'var(--bad)' : undefined, background: state === 'good' ? 'rgba(34,224,122,.15)' : state === 'bad' ? 'rgba(255,59,59,.15)' : undefined }}>
              {o}
            </button>
          );
        })}
      </div>
      {picked !== null && (
        <>
          <p style={{ marginTop: 14 }}><b style={{ color: picked === q.answer ? 'var(--good)' : 'var(--bad)' }}>{picked === q.answer ? 'Right.' : 'Not quite.'}</b> {q.why}</p>
          <button className="btn primary block" onClick={next}>{i + 1 >= questions.length ? 'Finish' : 'Next'}</button>
        </>
      )}
    </div>
  );
}

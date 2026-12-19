import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Lock, Play } from 'lucide-react';
import { useStore } from '../app/store';
import { TRACKS, type Lesson } from '../content/lessons';
import { setKV } from '../data/db';
import { useCoachData } from '../data/coachData';
import { MiniRing, Page } from '../ui/components';
import { askSheet } from '../ui/sheet';
import { halfOf, isUnlocked, nextLesson, trackState } from './nextStep';

export const PRACTICE: Record<Lesson['practice']['type'], string> = { drill: 'Drill', guard: 'Hold', shadow: 'Round', pads: 'Pads', read: 'Reading test', quiz: 'Quiz', none: 'Read' };

export function Lessons() {
  const { go } = useStore();
  const { lessons: prog, placement, openedTracks } = useCoachData();
  const next = nextLesson(prog, placement, openedTracks);
  const [open, setOpen] = useState<string | null>(next?.track.id ?? TRACKS[0].id);
  const total = TRACKS.reduce((n, t) => n + t.lessons.length, 0);
  const done = TRACKS.reduce((n, t) => n + trackState(t, prog, placement).passed, 0);
  const unlock = async (id: string, title: string, need: string) => {
    const a = await askSheet({ title: `Open “${title}” now?`, body: <p>It builds on “{need}”. If you already know that, go ahead.</p>, actions: [{ value: 'open', label: 'Open it' }], cancel: 'Not yet' });
    if (a) { await setKV('openedTracks', [...openedTracks, id]); setOpen(id); }
  };
  return (
    <Page title="Lessons" right={<button className="btn small-btn" onClick={() => go({ name: 'numbers' })}>Punch numbers</button>}>
      {next ? (
        <button className="continue-card" onClick={() => go({ name: 'lesson', id: next.lesson.id })}>
          <span className="grow">
            <span className="kicker">{done ? 'Continue' : 'Start here'}</span>
            <span className="t">{next.lesson.title}</span>
            <span className="d">{next.track.title} · {PRACTICE[next.lesson.practice.type]}</span>
          </span>
          <span className="go"><Play size={20} fill="currentColor" /></span>
        </button>
      ) : <div className="card"><b>Every lesson passed.</b><div className="muted small" style={{ marginTop: 4 }}>Repeat any of them whenever something slips.</div></div>}
      <div className="lesson-total">
        <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Lessons passed"><i style={{ width: `${(done / total) * 100}%` }} /></div>
        <span className="small muted num">{done} of {total} passed</span>
      </div>
      {!placement && done === 0 && (
        <div className="card list"><button className="list-row" onClick={() => go({ name: 'onboarding' })}>
          <span className="grow"><b>Already box?</b><span className="small muted">Take the 5-minute placement test and skip what you know.</span></span><ChevronRight size={18} className="chev" />
        </button></div>
      )}
      {TRACKS.map((t) => {
        const s = trackState(t, prog, placement), unlocked = isUnlocked(t, prog, placement, openedTracks), req = TRACKS.find((x) => x.id === t.requires);
        const isOpen = open === t.id;
        return (
          <section key={t.id} className={`card track ${unlocked ? '' : 'locked'} ${isOpen ? 'open' : ''}`}>
            <h2 className="track-h">
              <button className="track-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.id)}>
                {unlocked ? <MiniRing done={s.passed} total={t.lessons.length} /> : <span className="icon-tile plain"><Lock size={18} /></span>}
                <span className="grow"><span className="t">{t.title}</span><span className="small muted">{s.skipped && !s.complete ? 'You tested out of this. Still worth a look.' : t.blurb}</span></span>
                <ChevronDown size={20} className="chev turn" />
              </button>
            </h2>
            {isOpen && (unlocked ? (
              <div className="track-body">
                {t.lessons.map((l) => {
                  const ok = !!prog[l.id]?.passed;
                  return (
                    <button key={l.id} className={`lesson-row ${ok ? 'done' : ''} ${next?.lesson.id === l.id ? 'next' : ''}`} onClick={() => go({ name: 'lesson', id: l.id })}>
                      <span className="dot" role="img" aria-label={ok ? 'Passed' : 'Not passed yet'}>{ok && <Check size={14} strokeWidth={3} />}</span>
                      <span className="grow">{l.title}</span>
                      <span className="small muted">{PRACTICE[l.practice.type]}</span>
                      <ChevronRight size={18} className="chev" />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="track-body locked-note">
                <span>Opens after {halfOf(req!)} lessons of “{req!.title}” ({trackState(req!, prog, placement).passed} done).</span>
                <button className="btn" onClick={() => unlock(t.id, t.title, req!.title)}>Open it anyway</button>
              </div>
            ))}
          </section>
        );
      })}
    </Page>
  );
}

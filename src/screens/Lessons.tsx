import { useEffect, useState } from 'react';
import { useStore } from '../app/store';
import { TRACKS, type Track } from '../content/lessons';
import { getKV } from '../data/db';
import { Check, ChevronRight, Lock } from 'lucide-react';
import { Page } from '../ui/components';

function ProgressRing({ done, total }: { done: number; total: number }) {
  const r = 19, c = 2 * Math.PI * r, k = total ? done / total : 0;
  return (
    <div className="progress-ring" aria-label={`${done} of ${total} done`}>
      <svg width={44} height={44} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={22} cy={22} r={r} stroke="var(--line-2)" strokeWidth={4} fill="none" />
        <circle cx={22} cy={22} r={r} stroke={k >= 1 ? 'var(--good)' : 'var(--accent)'} strokeWidth={4} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - k)} />
      </svg>
      <span>{done}/{total}</span>
    </div>
  );
}

export type LessonProgress = Record<string, { passed: boolean; date: number }>;
export interface PlacementInfo { level: number; skipTracks: string[]; date: number; summary: string }

export function trackState(t: Track, prog: LessonProgress, placement: PlacementInfo | null) {
  const passed = t.lessons.filter((l) => prog[l.id]?.passed).length;
  const skipped = !!placement?.skipTracks.includes(t.id);
  const complete = passed === t.lessons.length;
  return { passed, skipped, complete };
}

export function isUnlocked(t: Track, prog: LessonProgress, placement: PlacementInfo | null) {
  if (!t.requires) return true;
  const req = TRACKS.find((x) => x.id === t.requires)!;
  const s = trackState(req, prog, placement);
  return s.complete || s.skipped || s.passed >= Math.ceil(req.lessons.length / 2);
}

export function Lessons() {
  const { go } = useStore();
  const [prog, setProg] = useState<LessonProgress>({});
  const [placement, setPlacement] = useState<PlacementInfo | null>(null);
  useEffect(() => { getKV<LessonProgress>('lessons', {}).then(setProg); getKV<PlacementInfo | null>('placement', null).then(setPlacement); }, []);
  return (
    <Page title="Lessons" right={<button className="btn" style={{ padding: '8px 12px', fontSize: 14 }} onClick={() => go({ name: 'numbers' })}>Punch numbers</button>}>
      {!placement && (
        <button className="notice" style={{ background: 'var(--accent-soft)' }} onClick={() => go({ name: 'settings' })}>
          <span className="grow"><b>Already experienced?</b><span className="small muted">Take the placement test in Settings to skip what you know.</span></span>
          <ChevronRight size={18} className="muted" />
        </button>
      )}
      {TRACKS.map((t) => {
        const s = trackState(t, prog, placement);
        const open = isUnlocked(t, prog, placement);
        return (
          <div key={t.id} className={`card track ${open ? '' : 'locked'}`}>
            <div className="track-head">
              <div className="grow">
                <h3>{t.title}</h3>
                <div className="small muted">{t.blurb}</div>
                {(s.skipped && !s.complete) && <span className="chip accent" style={{ marginTop: 10 }}>Tested out</span>}
              </div>
              {open ? <ProgressRing done={s.passed} total={t.lessons.length} /> : <span className="icon-tile" style={{ background: 'var(--card-2)', color: 'var(--muted)' }}><Lock size={18} /></span>}
            </div>
            {open ? t.lessons.map((l) => {
              const done = !!prog[l.id]?.passed;
              return (
                <button key={l.id} className={`lesson-row ${done ? 'done' : ''}`} onClick={() => go({ name: 'lesson', id: l.id })}>
                  <span className="dot"><Check size={14} strokeWidth={3} /></span>
                  <span className="grow">{l.title}</span>
                  <ChevronRight size={18} className="chev" />
                </button>
              );
            }) : <div className="locked-note"><Lock size={14} /> Unlocks after half of “{TRACKS.find((x) => x.id === t.requires)?.title}”.</div>}
          </div>
        );
      })}
    </Page>
  );
}

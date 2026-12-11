import { useEffect, useState } from 'react';
import { useStore } from '../app/store';
import { TRACKS, type Track } from '../content/lessons';
import { getKV } from '../data/db';
import { Page } from '../ui/components';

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
    <Page title="Lessons" right={<button className="btn ghost" onClick={() => go({ name: 'numbers' })}>1-6 ?</button>}>
      {!placement && <div className="card tight small" style={{ marginBottom: 12 }}>Take the placement assessment (Settings → Placement) to skip what you already own.</div>}
      {TRACKS.map((t) => {
        const s = trackState(t, prog, placement);
        const open = isUnlocked(t, prog, placement);
        return (
          <div key={t.id} className={`card ${open ? '' : 'lock'}`} style={{ marginBottom: 12 }}>
            <div className="row">
              <div className="grow"><h3 style={{ fontFamily: 'var(--display)', fontStyle: 'italic', textTransform: 'uppercase' }}>{t.title}</h3><div className="small muted">{t.blurb}</div></div>
              {s.skipped && !s.complete && <span className="chip accent">Tested out</span>}
              {s.complete && <span className="chip good">Complete</span>}
              {!open && <span className="chip">🔒</span>}
            </div>
            <div className="bar" style={{ margin: '10px 0' }}><i style={{ width: `${(s.passed / t.lessons.length) * 100}%` }} /></div>
            {open ? t.lessons.map((l) => (
              <button key={l.id} className="list-item" style={{ width: '100%', background: 'none', border: 0, borderBottom: '1px solid var(--line)', textAlign: 'left', cursor: 'pointer' }} onClick={() => go({ name: 'lesson', id: l.id })}>
                <span style={{ color: prog[l.id]?.passed ? 'var(--good)' : 'var(--muted)', fontWeight: 900 }}>{prog[l.id]?.passed ? '✓' : '○'}</span>
                <span className="grow">{l.title}</span><span className="muted">›</span>
              </button>
            )) : <div className="small muted">Unlocks after half of “{TRACKS.find((x) => x.id === t.requires)?.title}”.</div>}
          </div>
        );
      })}
    </Page>
  );
}

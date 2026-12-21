// The way into the mistake review. Small on purpose: the review itself (with the 3D) is only loaded when it's opened.
import { useEffect, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { db } from '../../data/db';
import type { SessionMetrics } from '../../engine/metrics';
import { lazyView } from '../../ui/lazyView';
import { groupMoments } from './analyse';
import { existingLog, type Moment } from './moments';
import '../session.css';

export const MistakeReview = lazyView(() => import('./MistakeReview').then((m) => m.MistakeReview));

export const ThenNow = lazyView(() => import('./ThenNow').then((m) => m.ThenNow));

/** Mistakes of a session that has just ended (they're still in memory), or of a stored one. */
export async function loadMoments(from: { metrics: SessionMetrics } | { sessionId: number } | { recKey: string }): Promise<Moment[]> {
  if ('metrics' in from) { const l = existingLog(from.metrics); if (!l) return []; l.flush(); return l.list(); }
  const r = await ('sessionId' in from ? db.moments.where('sessionId').equals(from.sessionId) : db.moments.where('recKey').equals(from.recKey)).toArray();
  return r.sort((a, b) => a.at - b.at);
}

type Source = Parameters<typeof loadMoments>[0];
/** How many there are, without loading the review itself. null while it's still looking. */
export function useMistakes(from: Source | null): Moment[] | null {
  const [list, setList] = useState<Moment[] | null>(null);
  const key = !from ? '' : 'metrics' in from ? 'live' : JSON.stringify(from);
  useEffect(() => {
    let on = true;
    if (from) loadMoments(from).then((l) => { if (on) setList(l); }, () => { if (on) setList([]); });
    return () => { on = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return list;
}

/** The way in: prominent when there's something to see, a kind word when there isn't. */
export function ReviewButton({ moments, onOpen, quiet = false }: { moments: Moment[] | null; onOpen: () => void; quiet?: boolean }) {
  const groups = moments ? groupMoments(moments) : [], n = groups.reduce((a, g) => a + g.count, 0);
  if (!moments) return null;
  if (!n) return quiet ? null : <div className="card tight note-card good-note"><ClipboardCheck size={18} className="ic" /><div><b>No mistakes caught.</b> Nothing to review from this one.</div></div>;
  return <button className="btn primary big block mr-open" onClick={onOpen}><ClipboardCheck size={20} /> {groups.every((g) => g.unsure) ? `Check ${n} unclear ${n === 1 ? 'moment' : 'moments'}` : `Review your mistakes (${n})`}</button>;
}

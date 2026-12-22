// The session that is running, written down every few seconds. If the phone dies, or iOS closes the
// app during a call, the next start turns it into a normal session instead of losing it.
import { existingLog, reviewLog, type Moment } from '../session/review/moments';
import { dataChanged, db, setKV, type SessionRecord } from './db';
import { isObj, normalizeSession } from './normalize';
import { finishSession, hasContent } from './progress';

const KEY = 'draft', MOMENTS = 'draftMoments';
interface Draft { rec: Omit<SessionRecord, 'id'>; adapt: boolean }

// One after the other, so a late write can't bring back a draft that was just cleared.
let io: Promise<unknown> = Promise.resolve();
const queue = <T,>(f: () => Promise<T>): Promise<T> => { const p = io.then(f, f); io = p.catch(() => {}); return p; };

let written = -1;
/** Write down what there is so far. Mistakes carry their movement, so they're only written when there are new ones. */
export function saveDraft(rec: Omit<SessionRecord, 'id'>, adapt: boolean): Promise<void> {
  if (!hasContent(rec.metrics) && !(rec.type === 'timer' && rec.metrics.rounds > 0)) return Promise.resolve();
  return queue(async () => {
    const log = existingLog(rec.metrics), n = log?.happened ?? 0;
    await setKV<Draft>(KEY, { rec, adapt });
    if (n !== written) { await setKV<Moment[]>(MOMENTS, log?.list() ?? []); written = n; }
  }).catch((e) => console.warn('draft not saved', e));
}

export function clearDraft(): Promise<void> {
  written = -1;
  return queue(async () => { await db.kv.bulkDelete([KEY, MOMENTS]); }).catch(() => {});
}

// Two windows of the website: the second one must not take the first one's running session for a lost one.
const LOCK = 'corner-session';
/** Held for as long as a session runs. */
export function holdSession(): () => void {
  let done = () => {};
  if (typeof navigator !== 'undefined') navigator.locks?.request(LOCK, () => new Promise<void>((r) => { done = r; })).catch(() => {});
  return () => done();
}

/** At start-up: keep what a cut-off session left behind. Returns its title, or null. */
export async function recoverDraft(): Promise<string | null> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request(LOCK, { ifAvailable: true }, (l) => (l ? recover() : null)) : recover();
}

function recover(): Promise<string | null> {
  return queue(async () => {
    const d = (await db.kv.get(KEY))?.value;
    if (!isObj(d)) return null;
    const rec = normalizeSession(d.rec), list = (await db.kv.get(MOMENTS))?.value;
    // Saved properly after all, just not tidied up? Then there's nothing to do.
    const known = rec && (await db.sessions.where('date').equals(rec.date).count()) > 0;
    let title: string | null = null;
    if (rec && !known) {
      if (Array.isArray(list) && list.length) reviewLog(rec.metrics).restore(list as Moment[]);
      rec.notes = [...rec.notes, 'The app was closed during this session. This is what was done until then.'];
      if ((await finishSession(rec, { adapt: d.adapt !== false })) !== null) title = rec.title;
    }
    await db.kv.bulkDelete([KEY, MOMENTS]);
    if (title) dataChanged();
    return title;
  });
}

// IndexedDB via Dexie. Everything stays on the device.
import Dexie, { type Table } from 'dexie';
import type { SessionMetrics } from '../engine/metrics';
import type { Flag, PoseSample } from '../lib/recorder';
import { existingLog, type Moment, type ReviewLog } from '../session/review/moments';
import { toDrop, type PunchSample } from '../session/review/samples';
import type { CornerNote } from '../session/cornerMan';

export type SessionType = 'workout' | 'pads' | 'shadow' | 'drill' | 'conditioning' | 'lesson' | 'timer' | 'placement' | 'calibration';

export interface SessionRecord {
  id?: number;
  date: number; // start time ms
  type: SessionType;
  title: string;
  durationSec: number;
  metrics: SessionMetrics;
  notes: string[]; // e.g. "Gassed at 6/10 push-ups"
  /** what the corner man had you work on, round by round */
  corner?: CornerNote[];
  level?: number;
}

export interface RecordingRecord {
  id?: number;
  date: number;
  title: string;
  mime: string;
  blob: Blob;
  size: number;
  durationMs: number;
  poses: PoseSample[];
  flags: Flag[];
  /** what mistakes refer to (Moment.recKey); recordings from older versions have none */
  key?: string;
  /** how much later the video starts than its clock says; poses and flags are already corrected */
  offsetMs?: number;
  /** 1 = never removed automatically */
  keep?: 1;
}

export interface KV { key: string; value: unknown }

class CornerDB extends Dexie {
  kv!: Table<KV, string>;
  sessions!: Table<SessionRecord, number>;
  recordings!: Table<RecordingRecord, number>;
  moments!: Table<Moment, number>;
  samples!: Table<PunchSample, number>;
  constructor() {
    super('corner');
    this.version(1).stores({ kv: 'key', sessions: '++id, date, type', recordings: '++id, date' });
    // [date+size]: the list of sizes can be read without opening the videos themselves
    this.version(2).stores({ recordings: '++id, date, key, keep, [date+size]', moments: '++id, sessionId, recKey, at' });

    this.version(3).stores({ samples: '++id, sessionId, at' });

    // Mistakes belong to a session: saved with it, deleted with it, wherever that is done from.
    const table = () => this.moments, samples = () => this.samples;
    this.sessions.hook('creating', function (_key, s, trans) {
      const log = s.metrics && existingLog(s.metrics);
      if (!log || log.saved) return;
      let done: (ok: boolean) => void = () => {};
      log.saved = new Promise((r) => { done = r; });
      let id = 0;
      this.onsuccess = (k: number) => { id = k; };
      trans.on('complete', () => { saveSamples(samples(), id, log); saveMoments(table(), id, log).then(done, (e) => { console.warn('mistakes not saved', e); done(false); }); });
      const lost = () => { log.saved = null; done(false); };
      trans.on('error', lost); trans.on('abort', lost);
    });
    this.sessions.hook('deleting', (key, _s, trans) => { trans.on('complete', () => { for (const t of [table(), samples()]) t.where('sessionId').equals(key).delete().catch(() => {}); }); });
  }
}

/** How many mistakes keep their movement (about 20 KB each). Older ones keep their text. */
const CLIPS_KEPT = 600;

async function saveMoments(table: Table<Moment, number>, sessionId: number, log: ReviewLog): Promise<boolean> {
  log.flush();
  const list = log.list();
  if (!list.length) return true;
  for (const m of list) m.sessionId = sessionId;
  const ids = await table.bulkAdd(list, { allKeys: true });
  list.forEach((m, i) => { m.id = ids[i]; });
  const n = await table.count();
  if (n > CLIPS_KEPT) {
    const old = await table.orderBy('at').limit(n - CLIPS_KEPT).primaryKeys();
    // the first ones have been emptied before
    for (const id of old.slice(-200)) await table.update(id, { clip: null });
  }
  return true;
}

/** Never in the way of the session: without these there's only no "then and now". */
async function saveSamples(table: Table<PunchSample, number>, sessionId: number, log: ReviewLog) {
  try {
    const list = log.samples.picks();
    if (!list.length) return;
    await table.bulkAdd(list.map((x) => ({ ...x, sessionId })));
    await table.bulkDelete(toDrop(await table.toArray()));
  } catch (e) { console.warn('punches for then and now not saved', e); }
}

export const db = new CornerDB();

// ---------- Change notifications ----------
// Screens stay mounted while others are on top of them, so they need to know when data moved on.
let version = 0;
const listeners = new Set<() => void>();
export const dataVersion = () => version;
export const onDataChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** Call after writing sessions or coach data directly to a table. */
export function dataChanged() { version++; for (const fn of listeners) fn(); }
/** Keys that only their own screen reads: no need to refresh anything else. */
const QUIET = new Set(['draft', 'draftMoments', 'settings', 'timerCfg', 'conditioningCfg', 'calibration']);

export async function getKV<T>(key: string, fallback: T): Promise<T> {
  try { return await readKV(key, fallback); } catch { /* once more: right after start-up storage can refuse */ }
  try { return await readKV(key, fallback); } catch { return fallback; }
}
/** Like getKV, but a storage error stays an error: for anything that is changed and written back. */
export async function readKV<T>(key: string, fallback: T): Promise<T> {
  const r = await db.kv.get(key);
  return r ? (r.value as T) : fallback;
}
export async function setKV<T>(key: string, value: T) {
  await db.kv.put({ key, value });
  if (!QUIET.has(key)) dataChanged();
}

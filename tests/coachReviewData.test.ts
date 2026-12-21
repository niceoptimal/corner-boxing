// Mistakes and videos in the database: saved with their session, deleted with it, in and out of a backup.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { exportAll, parseBackup, resetAll, restoreBackup } from '../src/data/backup';
import type { RecordingRecord, SessionRecord } from '../src/data/db';
import { emptyMetrics } from '../src/engine/metrics';
import { reviewLog } from '../src/session/review/moments';
import { saveVideo, videoList } from '../src/session/review/store';
import { makeMoment } from './reviewHelpers';

let db: typeof import('../src/data/db').db;
const old = { date: 5, title: 'Old', mime: 'video/mp4', blob: new Blob(['abc']), size: 3, durationMs: 1000, poses: [], flags: [] };

beforeAll(async () => {
  // a phone that still has the first version of the database
  const v1 = new Dexie('corner');
  v1.version(1).stores({ kv: 'key', sessions: '++id, date, type', recordings: '++id, date' });
  await v1.table('sessions').add({ date: 1, type: 'pads', title: 'Before', durationSec: 60, metrics: emptyMetrics(), notes: [] });
  await v1.table('recordings').add({ ...old });
  v1.close();
  ({ db } = await import('../src/data/db'));
});

const session = (n = 0): SessionRecord => {
  const metrics = emptyMetrics();
  if (n) { const l = reviewLog(metrics); for (let i = 0; i < n; i++) l.add({ kind: 'slowReturn', hand: 'rear', t: i * 9000 }, () => makeMoment('slowReturn', { hand: 'rear', at: 1000 + i }), 0); }
  return { date: 1000 + n, type: 'pads', title: 'Pads', durationSec: 300, metrics, notes: [] };
};
const video = (date: number, size: number, o: Partial<RecordingRecord> = {}): Omit<RecordingRecord, 'id'> => ({ ...old, date, size, ...o });

it('old sessions and recordings are still there after the update', async () => {
  expect(await db.sessions.count()).toBe(1);
  expect(await videoList()).toEqual([{ id: 1, date: 5, size: 3, keep: false }]);
});

describe('with the database', () => {
  beforeEach(resetAll);

  it('saves mistakes with the session and deletes them with it', async () => {
    const s = session(3), id = await db.sessions.add(s);
    expect(await reviewLog(s.metrics).saved).toBe(true);
    const m = await db.moments.where('sessionId').equals(id).toArray();
    expect(m).toHaveLength(3);
    expect(m[0].clip).toBeInstanceOf(Int16Array);
    expect(reviewLog(s.metrics).list().every((x) => x.id !== undefined)).toBe(true);
    const other = session(2), id2 = await db.sessions.add(other);
    await reviewLog(other.metrics).saved;
    await db.sessions.delete(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(await db.moments.toCollection().primaryKeys()).toHaveLength(2);
    expect(await db.moments.where('sessionId').equals(id2).count()).toBe(2);
  });

  it('a session without mistakes is saved as before', async () => {
    await db.sessions.add(session());
    expect(await db.moments.count()).toBe(0);
  });

  it('a backup brings the mistakes back to the right session', async () => {
    const a = session(2), b = session(1);
    for (const s of [a, b]) { await db.sessions.add(s); await reviewLog(s.metrics).saved; }
    await db.recordings.add(video(9, 3, { key: 'k1', keep: 1, offsetMs: 120 }) as RecordingRecord);
    const text = await (await exportAll(true)).text();
    for (const mode of ['replace', 'merge'] as const) {
      const r = await restoreBackup(parseBackup(text), mode);
      expect(r).toEqual(mode === 'replace' ? { sessions: 2, recordings: 1 } : { sessions: 0, recordings: 0 });
      await new Promise((ok) => setTimeout(ok, 20));
      expect(await db.moments.count()).toBe(3);
    }
    for (const s of await db.sessions.toArray()) expect(await db.moments.where('sessionId').equals(s.id!).count()).toBe(s.date - 1000);
    expect(await db.recordings.toCollection().first()).toMatchObject({ key: 'k1', keep: 1, offsetMs: 120 });
  });

  it('deleting everything includes the mistakes', async () => {
    const s = session(2); await db.sessions.add(s); await reviewLog(s.metrics).saved;
    await resetAll();
    expect(await db.moments.count()).toBe(0);
  });

  it('makes room for a new video and spares the kept one', async () => {
    const keep = await db.recordings.add(video(10, 400, { keep: 1 }) as RecordingRecord);
    await db.recordings.add(video(20, 400) as RecordingRecord);
    const r = await saveVideo(video(Date.now(), 400), 1000);
    expect(r).toMatchObject({ ok: true, removed: 1 });
    expect((await videoList()).map((v) => v.id)).toContain(keep);
    expect(await videoList()).toHaveLength(2);
  });

  it('phone full: removes an old video, tries again, and gives up without an error', async () => {
    const add = db.recordings.add.bind(db.recordings);
    await add(video(10, 400) as RecordingRecord);
    let fails = 1;
    const full = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    (db.recordings as unknown as { add: unknown }).add = (r: RecordingRecord) => (fails-- > 0 ? Promise.reject(full) : add(r));
    expect(await saveVideo(video(Date.now(), 300), 1e9)).toMatchObject({ ok: true, removed: 1 });
    fails = 5;
    expect(await saveVideo(video(Date.now(), 300), 1e9)).toMatchObject({ ok: false, full: true });
    (db.recordings as unknown as { add: unknown }).add = add;
  });
});

it('keeps a very short session when it has a mistake in it, and the corner man’s notes', async () => {
  await resetAll();
  const { finishSession } = await import('../src/data/progress');
  expect(await finishSession({ ...session(), durationSec: 20 })).toBeNull();
  const note = { block: 'Pads', round: 1, title: 'Chin down', n: 3, verdict: 'first' as const };
  const id = await finishSession({ ...session(2), durationSec: 20, corner: [note] });
  expect(id).not.toBeNull();
  const { normalizeSession } = await import('../src/data/normalize');
  const saved = (await db.sessions.get(id!))!;
  expect(normalizeSession(JSON.parse(JSON.stringify(saved)))!.corner).toEqual([note]);
  expect(normalizeSession({ ...saved, corner: [{ title: 4 }, 'x'] })!.corner).toBeUndefined();
});

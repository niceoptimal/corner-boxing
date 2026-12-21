// Saving videos within the storage limit, and mistakes going into and out of a backup file.
import { db, type RecordingRecord } from '../../data/db';
import { Clip } from './clip';
import type { MistakeKind, Moment } from './moments';
import type { PunchSample } from './samples';

export interface VideoInfo { id: number; date: number; size: number; keep: boolean }

/** Videos from the session that's running are never removed to make room for its next part. */
const FRESH_MS = 3 * 3600_000;

/** Which videos to remove so that `incoming` more bytes fit: oldest first, never a kept one. */
export function toPrune(list: VideoInfo[], limit: number, incoming: number, now: number, freshMs = FRESH_MS): number[] {
  let total = list.reduce((n, v) => n + v.size, incoming);
  const out: number[] = [];
  for (const v of [...list].sort((a, b) => a.date - b.date)) {
    if (total <= limit) break;
    if (v.keep || now - v.date < freshMs) continue;
    out.push(v.id); total -= v.size;
  }
  return out;
}

/** Sizes of all videos, read from the index alone. */
export async function videoList(): Promise<VideoInfo[]> {
  const all = db.recordings.orderBy('[date+size]');
  const [keys, ids, kept] = await Promise.all([all.keys(), all.primaryKeys(), db.recordings.where('keep').equals(1).primaryKeys()]);
  const k = new Set(kept);
  return (keys as unknown as [number, number][]).map(([date, size], i) => ({ id: ids[i], date, size, keep: k.has(ids[i]) }));
}

const isFull = (e: unknown) => { const x = e as { name?: string; inner?: { name?: string } } | null; return x?.name === 'QuotaExceededError' || x?.inner?.name === 'QuotaExceededError' || /quota/i.test(String(e)); };

export type SaveVideo = { ok: true; id: number; removed: number } | { ok: false; full: boolean; removed: number };

/** Adds a video, removing old ones above the limit. Never throws: a lost video mustn't take the session with it. */
export async function saveVideo(r: Omit<RecordingRecord, 'id'>, limit: number): Promise<SaveVideo> {
  let removed = 0;
  const prune = async (lim: number, fresh?: number) => {
    try { const ids = toPrune(await videoList(), lim, r.size, Date.now(), fresh); await db.recordings.bulkDelete(ids); removed += ids.length; } catch (e) { console.warn(e); }
  };
  await prune(limit);
  try { return { ok: true, id: await db.recordings.add(r as RecordingRecord), removed }; } catch (e) {
    if (!isFull(e)) { console.error(e); return { ok: false, full: false, removed }; }
  }
  // The phone itself is full: make room for exactly this one, then try once more.
  const total = (await videoList().catch(() => [])).reduce((n, v) => n + v.size, 0);
  await prune(Math.min(limit, total));
  try { return { ok: true, id: await db.recordings.add(r as RecordingRecord), removed }; } catch (e) { console.warn(e); return { ok: false, full: isFull(e), removed }; }
}

// ---------- Backup ----------
const KINDS: Record<MistakeKind, 1> = {
  otherHandDropped: 1, slowReturn: 1, noReturn: 1, noRotation: 1, chinUp: 1, wrongPunch: 1, wrongLevel: 1, wrongHand: 1, missed: 1, tagged: 1, wrongDodge: 1, feint: 1,
  guardDrop: 1, stanceNarrow: 1, stanceWide: 1, leadFoot: 1, headDown: 1, shallow: 1, hipsSag: 1, hipsHigh: 1, leanForward: 1, kneesIn: 1, armsNotOverhead: 1, feetNotWide: 1, noJump: 1,
};
const PUNCHES = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];

export function momentToBackup(m: Moment): Record<string, unknown> {
  const { clip, id: _id, sessionId: _s, ...rest } = m;
  let s = '';
  if (clip) { const b = new Uint8Array(clip.buffer, clip.byteOffset, clip.byteLength); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); }
  return { ...rest, clip: clip ? btoa(s) : null };
}

const packed = (clip: Int16Array) => { let s = ''; const b = new Uint8Array(clip.buffer, clip.byteOffset, clip.byteLength); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
export const sampleToBackup = ({ clip, id: _i, sessionId: _s, ...rest }: PunchSample): Record<string, unknown> => ({ ...rest, clip: packed(clip) });
export function sampleFromBackup(x: unknown): PunchSample | null {
  if (typeof x !== 'object' || !x) return null;
  const o = x as Record<string, unknown>, n = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!n(o.at) || !n(o.hit) || !PUNCHES.includes(o.base as string) || typeof o.clip !== 'string') return null;
  let clip: Int16Array;
  try { const b = atob(o.clip), u = new Uint8Array(b.length & ~1); for (let i = 0; i < u.length; i++) u[i] = b.charCodeAt(i); clip = new Int16Array(u.buffer); } catch { return null; }
  if (!Clip.read(clip)) return null;
  return { at: o.at, base: o.base as PunchSample['base'], stance: o.stance === 'southpaw' ? 'southpaw' : 'orthodox', clip, hit: o.hit, clean: o.clean === true, of: n(o.of) ? o.of : 0, ...(n(o.returnMs) ? { returnMs: o.returnMs } : {}), ...(n(o.turnDeg) ? { turnDeg: o.turnDeg } : {}) };
}

/** null for anything that isn't a mistake this version can show. */
export function momentFromBackup(x: unknown): Moment | null {
  if (typeof x !== 'object' || !x) return null;
  const { session: _x, id: _i, sessionId: _s, ...o } = x as Record<string, unknown>;
  const n = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (typeof o.kind !== 'string' || !(o.kind in KINDS) || !n(o.at) || !n(o.badFrom) || !n(o.badTo)) return null;
  if (o.base !== undefined && !PUNCHES.includes(o.base as string)) return null;
  if (o.hand !== undefined && o.hand !== 'lead' && o.hand !== 'rear') return null;
  if (o.exercise !== undefined && typeof o.exercise !== 'string') return null;
  let clip: Int16Array | null = null;
  if (typeof o.clip === 'string') {
    try { const b = atob(o.clip), u = new Uint8Array(b.length & ~1); for (let i = 0; i < u.length; i++) u[i] = b.charCodeAt(i); clip = new Int16Array(u.buffer); } catch { /* damaged: keep the text */ }
    if (!Clip.read(clip)) clip = null;
  }
  const m: Record<string, number> = {};
  if (typeof o.m === 'object' && o.m) for (const [k, v] of Object.entries(o.m)) if (n(v)) m[k] = v as number;
  return { ...(o as unknown as Moment), block: String(o.block ?? ''), stance: o.stance === 'southpaw' ? 'southpaw' : 'orthodox', confidence: n(o.confidence) ? (o.confidence as number) : 0.5, m, clip };
}

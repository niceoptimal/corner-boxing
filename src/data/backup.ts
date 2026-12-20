// JSON export/import of all data (videos optional: they are large). Import checks the whole file
// first and writes it in one transaction, so a damaged file can never leave half-replaced data.
import { dataChanged, db, type KV, type RecordingRecord, type SessionRecord } from './db';
import { isObj, normalizeSession, normalizeSettings } from './normalize';

const CHUNK = 3 * 64 * 1024; // divisible by 3, so base64 pieces can be joined

export async function blobToBase64(b: Blob): Promise<string> {
  const parts: string[] = [];
  for (let i = 0; i < b.size; i += CHUNK) {
    const bytes = new Uint8Array(await b.slice(i, i + CHUNK).arrayBuffer());
    let s = '';
    for (let j = 0; j < bytes.length; j += 8192) s += String.fromCharCode(...bytes.subarray(j, j + 8192));
    parts.push(btoa(s));
  }
  return parts.join('');
}

function dataUrlToBlob(s: string, mime: string): Blob | null {
  const m = /^data:([^,]*?)(?:;base64)?,(.*)$/s.exec(s);
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: m[1] || mime });
  } catch { return null; }
}

export async function exportAll(includeVideos: boolean): Promise<Blob> {
  const kv = await db.kv.toArray();
  const sessions = await db.sessions.toArray();
  // Built in pieces: one giant string would hit the browser's string limit with many videos.
  const parts: BlobPart[] = [`{"app":"corner","version":1,"exportedAt":${JSON.stringify(new Date().toISOString())},"kv":${JSON.stringify(kv)},"sessions":${JSON.stringify(sessions)},"recordings":[`];
  if (includeVideos) {
    const ids = await db.recordings.toCollection().primaryKeys();
    let first = true;
    for (const id of ids) {
      const r = await db.recordings.get(id);
      if (!r) continue;
      const { blob, ...rest } = r;
      parts.push(new Blob([first ? '' : ',', JSON.stringify(rest).slice(0, -1), `,"blob":"data:${blob.type || r.mime};base64,`, await blobToBase64(blob), '"}']));
      first = false;
    }
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

export interface Backup { exportedAt: number | null; kv: KV[]; sessions: SessionRecord[]; recordings: Omit<RecordingRecord, 'id'>[]; skipped: number }

/** Read and check a backup. Throws an Error whose message can be shown to the user. */
export function parseBackup(text: string): Backup {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('This file is damaged or isn’t a Corner backup.'); }
  if (!isObj(data)) throw new Error('This file isn’t a Corner backup.');
  if (data.app === 'corner-fixture') throw new Error('That’s a tracking check recording, not a backup.');
  if (data.app !== 'corner') throw new Error('This file isn’t a Corner backup.');
  if (typeof data.version === 'number' && data.version > 1) throw new Error('This backup is from a newer version of Corner. Update the app first.');
  let skipped = 0;
  const kv: KV[] = [];
  for (const r of Array.isArray(data.kv) ? data.kv : []) {
    if (!isObj(r) || typeof r.key !== 'string' || r.value === undefined) { skipped++; continue; }
    kv.push({ key: r.key, value: r.key === 'settings' ? normalizeSettings(r.value) : r.value });
  }
  const sessions: SessionRecord[] = [];
  for (const r of Array.isArray(data.sessions) ? data.sessions : []) {
    const s = normalizeSession(r);
    if (!s) { skipped++; continue; }
    delete s.id;
    sessions.push(s);
  }
  const recordings: Backup['recordings'] = [];
  for (const r of Array.isArray(data.recordings) ? data.recordings : []) {
    if (!isObj(r) || !r.blob) continue; // exported without videos
    const blob = typeof r.blob === 'string' ? dataUrlToBlob(r.blob, String(r.mime ?? 'video/mp4')) : null;
    if (!blob || typeof r.date !== 'number') { skipped++; continue; }
    recordings.push({
      date: r.date, title: String(r.title ?? 'Recording'), mime: String(r.mime ?? blob.type), blob, size: blob.size,
      durationMs: typeof r.durationMs === 'number' ? r.durationMs : 0,
      poses: Array.isArray(r.poses) ? r.poses : [], flags: Array.isArray(r.flags) ? r.flags : [],
    });
  }
  if (!kv.length && !sessions.length && !recordings.length) throw new Error('This backup is empty.');
  const at = typeof data.exportedAt === 'string' ? Date.parse(data.exportedAt) : NaN;
  return { exportedAt: Number.isFinite(at) ? at : null, kv, sessions, recordings, skipped };
}

/**
 * replace: the backup becomes everything. merge: adds sessions and recordings that aren't here yet
 * and passed lessons; your current settings, calibration and level stay.
 */
export async function restoreBackup(b: Backup, mode: 'replace' | 'merge'): Promise<{ sessions: number; recordings: number }> {
  let ns = 0, nr = 0;
  await db.transaction('rw', db.kv, db.sessions, db.recordings, async () => {
    if (mode === 'replace') { await db.kv.clear(); await db.sessions.clear(); await db.recordings.clear(); }
    const have = new Map((await db.kv.toArray()).map((r) => [r.key, r.value]));
    for (const r of b.kv) {
      if (!have.has(r.key)) { await db.kv.put(r); continue; }
      if (r.key === 'lessons' && isObj(r.value)) await db.kv.put({ key: 'lessons', value: { ...r.value, ...(have.get('lessons') as object) } });
    }
    const seenS = new Set<string>(), seenR = new Set<string>();
    await db.sessions.each((s) => { seenS.add(`${s.date}|${s.type}`); });
    await db.recordings.each((r) => { seenR.add(`${r.date}|${r.size}`); });
    for (const s of b.sessions) { const k = `${s.date}|${s.type}`; if (mode === 'merge' && seenS.has(k)) continue; seenS.add(k); await db.sessions.add(s); ns++; }
    for (const r of b.recordings) { const k = `${r.date}|${r.size}`; if (mode === 'merge' && seenR.has(k)) continue; seenR.add(k); await db.recordings.add(r as RecordingRecord); nr++; }
  });
  dataChanged();
  return { sessions: ns, recordings: nr };
}

export async function resetAll() {
  await db.transaction('rw', db.kv, db.sessions, db.recordings, async () => { await db.kv.clear(); await db.sessions.clear(); await db.recordings.clear(); });
  try { localStorage.removeItem('corner.plan'); } catch { /* storage blocked */ }
}

export type SaveResult = 'shared' | 'saved' | 'cancelled';

/** Browser: the share sheet where it can take files (iPhone), otherwise a normal download. */
export async function download(blob: Blob, name: string): Promise<SaveResult> {
  const file = new File([blob], name, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return 'shared'; }
    catch (e) { if ((e as Error).name === 'AbortError') return 'cancelled'; /* e.g. the tap was too long ago: download instead */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return 'saved';
}

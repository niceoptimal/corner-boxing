// Manual JSON export/import of all data (recordings optional: videos are large).
import { db, type RecordingRecord } from './db';

const blobToB64 = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b); });
const b64ToBlob = async (s: string) => (await fetch(s)).blob();

export async function exportAll(includeVideos: boolean): Promise<Blob> {
  const kv = await db.kv.toArray();
  const sessions = await db.sessions.toArray();
  const recs = await db.recordings.toArray();
  const recordings = await Promise.all(recs.map(async (r) => ({ ...r, blob: includeVideos ? await blobToB64(r.blob) : null })));
  const data = { app: 'corner', version: 1, exportedAt: new Date().toISOString(), kv, sessions, recordings };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

export async function importAll(file: File, mode: 'replace' | 'merge'): Promise<{ sessions: number; recordings: number }> {
  const data = JSON.parse(await file.text());
  if (data?.app !== 'corner') throw new Error('That file is not a Corner backup.');
  await db.transaction('rw', db.kv, db.sessions, db.recordings, async () => {
    if (mode === 'replace') { await db.kv.clear(); await db.sessions.clear(); await db.recordings.clear(); }
    await db.kv.bulkPut(data.kv ?? []);
    for (const s of data.sessions ?? []) { const { id, ...rest } = s; void id; await db.sessions.add(rest); }
  });
  let n = 0;
  for (const r of data.recordings ?? []) {
    if (!r.blob) continue;
    const { id, ...rest } = r; void id;
    await db.recordings.add({ ...rest, blob: await b64ToBlob(r.blob) } as RecordingRecord);
    n++;
  }
  return { sessions: (data.sessions ?? []).length, recordings: n };
}

export async function resetAll() {
  await db.delete();
  await db.open();
}

export function download(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  // iOS: the share sheet is the reliable way to save a file ("Save to Files").
  if (nav.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: name }).catch(() => {});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

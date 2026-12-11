// IndexedDB via Dexie. Everything stays on the device.
import Dexie, { type Table } from 'dexie';
import type { SessionMetrics } from '../engine/metrics';
import type { Flag, PoseSample } from '../lib/recorder';

export type SessionType = 'workout' | 'pads' | 'shadow' | 'drill' | 'conditioning' | 'lesson' | 'timer' | 'placement' | 'calibration';

export interface SessionRecord {
  id?: number;
  date: number; // start time ms
  type: SessionType;
  title: string;
  durationSec: number;
  metrics: SessionMetrics;
  notes: string[]; // e.g. "Gassed at 6/10 push-ups"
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
}

export interface KV { key: string; value: unknown }

class CornerDB extends Dexie {
  kv!: Table<KV, string>;
  sessions!: Table<SessionRecord, number>;
  recordings!: Table<RecordingRecord, number>;
  constructor() {
    super('corner');
    this.version(1).stores({ kv: 'key', sessions: '++id, date, type', recordings: '++id, date' });
  }
}

export const db = new CornerDB();

export async function getKV<T>(key: string, fallback: T): Promise<T> {
  try {
    const r = await db.kv.get(key);
    return r ? (r.value as T) : fallback;
  } catch { return fallback; }
}
export async function setKV<T>(key: string, value: T) { await db.kv.put({ key, value }); }

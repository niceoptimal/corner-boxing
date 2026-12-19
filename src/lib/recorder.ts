// MediaRecorder wrapper: records the camera stream plus a compact landmark track and flags.
import type { Landmark } from '../engine/types';

export interface PoseSample { t: number; p: number[] } // flattened x,y,v * 33 (image coords)
export interface Flag { t: number; label: string }

export function pickMime(): string {
  const cands = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  if (typeof MediaRecorder === 'undefined') return '';
  return cands.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
}

export class SessionRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private t0 = 0;
  private endedAt = 0;
  private lastPose = -1e9;
  poses: PoseSample[] = [];
  flags: Flag[] = [];
  mime = '';

  get active() { return !!this.rec && this.rec.state === 'recording'; }

  start(stream: MediaStream) {
    if (typeof MediaRecorder === 'undefined') throw new Error('Recording is not supported in this browser.');
    this.mime = pickMime();
    this.rec = new MediaRecorder(stream, this.mime ? { mimeType: this.mime, videoBitsPerSecond: 1_200_000 } : undefined);
    this.mime = this.rec.mimeType || this.mime || 'video/mp4';
    this.chunks = []; this.poses = []; this.flags = [];
    this.endedAt = 0; this.lastPose = -1e9;
    // iOS ends the camera track on an interruption (call, app switch): what was filmed so far still counts.
    this.rec.onstop = () => { this.endedAt = performance.now(); };
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start(1000);
    this.t0 = performance.now();
  }

  addPose(image: Landmark[] | null, now: number) {
    if (!this.active) return;
    if (now - this.lastPose < 24) return; // ~30 a second is plenty for playback, even if tracking runs at 60
    this.lastPose = now;
    const t = Math.round(now - this.t0);
    if (!image) { this.poses.push({ t, p: [] }); return; }
    const p: number[] = [];
    for (const l of image) p.push(Math.round(l.x * 1000) / 1000, Math.round(l.y * 1000) / 1000, Math.round((l.visibility ?? 1) * 100) / 100);
    this.poses.push({ t, p });
  }

  flag(label: string, now = performance.now()) {
    if (!this.active) return;
    const t = Math.round(now - this.t0);
    const last = this.flags[this.flags.length - 1];
    if (last && last.label === label && t - last.t < 2000) return;
    this.flags.push({ t, label });
  }

  stop(): Promise<{ blob: Blob; durationMs: number; poses: PoseSample[]; flags: Flag[]; mime: string } | null> {
    const rec = this.rec;
    if (!rec) return Promise.resolve(null);
    const durationMs = (this.endedAt || performance.now()) - this.t0;
    return new Promise((resolve) => {
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mime });
        this.rec = null;
        resolve({ blob, durationMs, poses: this.poses, flags: this.flags, mime: this.mime });
      };
      if (rec.state !== 'inactive') rec.stop(); else rec.onstop?.(new Event('stop'));
    });
  }
}

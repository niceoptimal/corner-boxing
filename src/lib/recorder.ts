// MediaRecorder wrapper: records the camera stream plus a compact landmark track and flags.
import type { Landmark } from '../engine/types';

export interface PoseSample { t: number; p: number[] } // flattened x,y,v * 33 (image coords)
export interface Flag { t: number; label: string }

export function pickMime(): string {
  const cands = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  if (typeof MediaRecorder === 'undefined') return '';
  return cands.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
}

/**
 * The encoder can need a moment before its first picture. Then the video is that much shorter than
 * the clock says, and everything drawn on it would come too late. Differences below 60 ms are
 * within one or two frames; above 1.5 s something else went wrong, so it's left alone.
 */
export function startOffset(clockMs: number, videoMs: number | null): number {
  if (videoMs === null) return 0;
  const d = Math.round(clockMs - videoMs);
  return d > 60 && d < 1500 ? d : 0;
}

/** How long the finished video really is, asked from the browser's own player. null = it won't say. */
function realDuration(blob: Blob): Promise<number | null> {
  if (typeof document === 'undefined' || !blob.size) return Promise.resolve(null);
  return new Promise((resolve) => {
    const v = document.createElement('video'), url = URL.createObjectURL(blob);
    const end = (ms: number | null) => { clearTimeout(timer); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(ms); };
    const timer = setTimeout(() => end(null), 4000);
    v.preload = 'metadata'; v.muted = true;
    v.onerror = () => end(null);
    const known = () => Number.isFinite(v.duration) && v.duration > 0;
    // WebM from a recorder has no length until it has been played to the end once.
    v.onloadedmetadata = () => { if (known()) end(v.duration * 1000); else v.currentTime = 1e7; };
    v.ondurationchange = v.onseeked = () => { if (v.readyState >= 1 && known()) end(v.duration * 1000); };
    v.src = url;
  });
}

export interface Recorded { blob: Blob; durationMs: number; poses: PoseSample[]; flags: Flag[]; mime: string; key: string; offsetMs: number }

export class SessionRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private t0 = 0;
  private endedAt = 0;
  private lastPose = -1e9;
  poses: PoseSample[] = [];
  flags: Flag[] = [];
  mime = '';
  /** the same in the stored video and in the mistakes that point to it */
  readonly key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  /** the camera stopped, or the encoder gave up. What was filmed until then is kept. */
  onEnded: (() => void) | null = null;

  get active() { return !!this.rec && this.rec.state === 'recording'; }

  /** Where a moment is in this video (ms), or null if it wasn't filming then. */
  at(now: number): number | null {
    return this.t0 && now >= this.t0 - 50 && (!this.endedAt || now <= this.endedAt) ? Math.max(0, Math.round(now - this.t0)) : null;
  }

  start(stream: MediaStream) {
    if (typeof MediaRecorder === 'undefined') throw new Error('Recording is not supported in this browser.');
    this.mime = pickMime();
    this.rec = new MediaRecorder(stream, this.mime ? { mimeType: this.mime, videoBitsPerSecond: 1_200_000 } : undefined);
    this.mime = this.rec.mimeType || this.mime || 'video/mp4';
    this.chunks = []; this.poses = []; this.flags = [];
    this.endedAt = 0; this.lastPose = -1e9;
    // iOS ends the camera track on an interruption (call, app switch): what was filmed so far still counts.
    this.rec.onstop = () => { this.endedAt ||= performance.now(); this.onEnded?.(); };
    this.rec.onerror = () => { this.endedAt ||= performance.now(); try { if (this.rec?.state !== 'inactive') this.rec?.stop(); } catch { /* already stopped */ } };
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.t0 = performance.now();
    this.rec.onstart = () => { if (!this.poses.length && !this.flags.length) this.t0 = performance.now(); };
    this.rec.start(1000);
  }

  addPose(image: Landmark[] | null, now: number) {
    if (!this.active) return;
    if (now - this.lastPose < 24) return; // ~30 a second is plenty for playback, even if tracking runs at 60
    this.lastPose = now;
    const t = Math.round(now - this.t0);
    if (t < 0) return;
    if (!image) { this.poses.push({ t, p: [] }); return; }
    const p: number[] = [];
    for (const l of image) p.push(Math.round(l.x * 1000) / 1000, Math.round(l.y * 1000) / 1000, Math.round((l.visibility ?? 1) * 100) / 100);
    this.poses.push({ t, p });
  }

  flag(label: string, now = performance.now()) {
    if (!this.active) return;
    const t = Math.max(0, Math.round(now - this.t0));
    if (this.flags.slice(-4).some((f) => f.label === label && Math.abs(t - f.t) < 2000)) return;
    this.flags.push({ t, label });
  }

  /** Ends the video. Poses and flags come back on the video's own clock. */
  async stop(): Promise<Recorded | null> {
    const rec = this.rec;
    if (!rec) return null;
    this.onEnded = null;
    this.endedAt ||= performance.now();
    const clock = this.endedAt - this.t0;
    await new Promise<void>((resolve) => {
      if (rec.state === 'inactive') { resolve(); return; }
      rec.onstop = () => resolve();
      setTimeout(resolve, 5000); // an encoder that has died never answers
      try { rec.stop(); } catch { resolve(); }
    });
    this.rec = null;
    this.flags.sort((a, b) => a.t - b.t); // mistakes are marked a moment after they happen
    const blob = new Blob(this.chunks, { type: this.mime });
    this.chunks = [];
    const real = await realDuration(blob);
    const offsetMs = startOffset(clock, real);
    if (offsetMs) {
      this.poses = this.poses.filter((p) => p.t >= offsetMs);
      for (const p of this.poses) p.t -= offsetMs;
      for (const f of this.flags) f.t = Math.max(0, f.t - offsetMs);
    }
    return { blob, durationMs: real ?? clock, poses: this.poses, flags: this.flags, mime: this.mime, key: this.key, offsetMs };
  }
}

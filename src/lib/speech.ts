// Spoken coaching. A tiny queue that never stacks up: one line talking, at most one waiting,
// urgent lines cut in, and a waiting line that has gone stale is dropped instead of said late.
// In the iPhone app the voice is iOS's own speech engine (AVSpeechSynthesizer, see patches/): it
// plays through the main speaker even on silent, loud enough to hear from 2-3 m, and ducks your
// music. On the web it's speechSynthesis.
import { isNative } from './native';
export type Priority = 'urgent' | 'normal' | 'low';

type Tts = typeof import('@capacitor-community/text-to-speech').TextToSpeech;

export interface VoiceInfo { name: string; lang: string; voiceURI?: string; localService?: boolean }

// Joke and robot voices that iOS/macOS lists next to the real ones.
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|deranged|hysterical|junior|ralph|kathy|fred|eloquence|\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/** How good a voice is for a coach: downloaded premium/enhanced/Siri-grade English voices first. */
export function voiceScore(v: VoiceInfo): number {
  const lang = v.lang?.toLowerCase().replace('_', '-') ?? '';
  if (!lang.startsWith('en')) return -1;
  const id = `${v.name} ${v.voiceURI ?? ''}`;
  if (NOVELTY.test(id)) return 0;
  let s = 10;
  if (/premium/i.test(id)) s += 60;
  else if (/enhanced/i.test(id)) s += 45;
  else if (/natural|neural|siri/i.test(id)) s += 40;
  else if (/google/i.test(id)) s += 12;
  if (/\b(evan|nathan|tom|aaron|daniel|guy|davis|andrew|brian|ryan)\b/i.test(id)) s += 6; // clear, firm voices
  else if (/\b(samantha|ava|zoe|allison|alex|aria|jenny|karen|moira)\b/i.test(id)) s += 4;
  if (lang === 'en-us') s += 4; else if (lang === 'en-gb') s += 3;
  if (v.localService !== false) s += 3; // network voices lag and need a connection
  return s;
}

export function bestVoice<T extends VoiceInfo>(vs: readonly T[]): number {
  let best = -1, top = 0;
  vs.forEach((v, i) => { const s = voiceScore(v); if (s > top) { top = s; best = i; } });
  return best;
}

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** Screen text -> what should be pronounced: "2/3" is "2 of 3", "1-2" is "one, two", "0.5 s" is "half a second". */
export function sayable(text: string): string {
  return text
    .replace(/\b([1-6]b?)((?:-[1-6]b?)+)(s)?\b/g, (_, a: string, rest: string, s?: string) =>
      [a, ...rest.slice(1).split('-')].map((t) => DIGITS[+t[0]] + (t.endsWith('b') ? ' body' : '')).join(', ') + (s ?? ''))
    .replace(/(\d+)\s*\/\s*(\d+)/g, '$1 of $2')
    .replace(/(\d)\s*[–-]\s*(\d)/g, '$1 to $2')
    .replace(/\b0\.5 ?s(ec)?\b/g, 'half a second')
    .replace(/\b1 ?s(ec)?\b/g, '1 second')
    .replace(/(\d) ?s(ec)?\b/g, '$1 seconds')
    .replace(/\b1 m\b/g, '1 metre').replace(/(\d) m\b/g, '$1 metres').replace(/(\d) ft\b/g, '$1 feet').replace(/(\d) min\b/g, '$1 minutes')
    .replace(/(\d) ?%/g, '$1 percent')
    .replace(/≤ ?/g, 'at most ').replace(/≥ ?/g, 'at least ').replace(/\s*&\s*/g, ' and ')
    .replace(/\s*[—–]\s*/g, ', ').replace(/…/g, '.').replace(/[“”"()]/g, '')
    .replace(/\b(\d|10)\b(?![.:\d])/g, (m: string, d: string, at: number, all: string) => (/[\d.]$/.test(all.slice(0, at)) ? m : DIGITS[+d]))
    .replace(/([.!?])[.,]+/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

/** Rough speaking time at normal speed; the Voice corrects it with what it measures. */
export function baseDurationMs(said: string): number {
  const letters = said.replace(/[^\p{L}\p{N}]/gu, '').length;
  const commas = (said.match(/[,;:]/g) ?? []).length;
  const stops = (said.match(/[.!?](?=\s|$)/g) ?? []).length;
  return 180 + letters * 66 + commas * 130 + Math.max(0, stops - 1) * 330;
}

const FRESH_MS: Record<Priority, number> = { urgent: 8000, normal: 3500, low: 800 };

class Voice {
  enabled = true;
  rate = 1.1;
  private voice: SpeechSynthesisVoice | null = null;
  private nativeVoice = -1;
  private tts: Tts | null = null;
  private speaking = false;
  private startedAt = 0;
  private endsAt = 0;
  private pending: { text: string; pr: Priority; until: number } | null = null;
  private watchdog: number | undefined;
  private lastText = '';
  private lastAt = 0;
  private seq = 0;
  /** measured / estimated duration of this voice */
  private pace = 1;
  /** another app is playing music (iPhone app only; null = unknown) */
  otherAudio: boolean | null = null;

  constructor() {
    if (isNative) {
      import('@capacitor-community/text-to-speech').then((m) => { this.tts = m.TextToSpeech; return this.refreshNative(); }).catch(() => {});
      // A better voice may have been downloaded in Settings while we were in the background.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.refreshNative(); });
      return;
    }
    if (typeof speechSynthesis === 'undefined') { this.enabled = false; return; }
    const pick = () => { const vs = speechSynthesis.getVoices(); this.voice = vs[bestVoice(vs)] ?? null; };
    pick();
    speechSynthesis.addEventListener?.('voiceschanged', pick);
  }

  /** Re-read the installed voices and whether the user's own music is playing. */
  async refreshNative() {
    try {
      const r = (await this.tts?.getSupportedVoices()) as { voices: VoiceInfo[]; otherAudioPlaying?: boolean } | undefined;
      if (!r) return;
      this.nativeVoice = bestVoice(r.voices);
      this.otherAudio = r.otherAudioPlaying ?? null;
    } catch { /* keep the system default voice */ }
  }

  get available() { return isNative || typeof speechSynthesis !== 'undefined'; }
  get on() { return this.enabled && this.available; }
  get busy() { return this.speaking; }

  /** Must be called from a user gesture on iOS. */
  private unlocked = false;
  unlock() {
    if (isNative || !this.available || this.unlocked) return;
    this.unlocked = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }

  private speed() {
    // The iPhone engine compresses the setting (1.5 is about 20% faster, not 50%).
    return isNative && this.rate > 1 ? 1 + (this.rate - 1) * 0.4 : this.rate;
  }
  /** Expected speaking time in ms (0 when the voice is off). */
  estimateMs(text: string) { return this.on && text ? Math.round((baseDurationMs(sayable(text)) * this.pace) / this.speed() + (isNative ? 120 : 60)) : 0; }
  /** ms until everything said so far is out. */
  freeInMs() {
    if (!this.on || !this.speaking) return 0;
    return Math.max(100, this.endsAt - performance.now()) + (this.pending ? this.estimateMs(this.pending.text) : 0);
  }

  say(text: string, pr: Priority = 'normal', freshMs = FRESH_MS[pr]) {
    if (!this.on || !text) return;
    const now = performance.now();
    if (text === this.lastText && now - this.lastAt < 1500) return; // de-dupe repeats
    if (pr === 'urgent') {
      this.pending = null;
      this.speakNow(text);
      return;
    }
    if (!this.speaking) { this.speakNow(text); return; }
    if (pr === 'low') return; // small talk never queues
    this.pending = { text, pr, until: now + freshMs }; // replaces anything older
  }

  cancel() {
    this.pending = null;
    this.seq++; // whatever was talking may no longer report back
    clearTimeout(this.watchdog);
    if (isNative) this.tts?.stop().catch(() => {});
    else if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    this.speaking = false;
  }

  private speakNow(text: string) {
    const now = performance.now();
    const cutting = this.speaking;
    const id = ++this.seq;
    const said = sayable(text);
    const est = this.estimateMs(text);
    this.lastText = text; this.lastAt = now;
    this.speaking = true; this.startedAt = now; this.endsAt = now + est;
    const done = (real: boolean) => {
      if (id !== this.seq || !this.speaking) return; // an older line, already replaced
      clearTimeout(this.watchdog);
      this.speaking = false;
      const took = performance.now() - this.startedAt;
      if (real && took > 150) this.pace = Math.min(2.2, Math.max(0.5, this.pace * (1 + 0.25 * (Math.min(3, Math.max(0.3, took / est)) - 1))));
      const next = this.pending; this.pending = null;
      if (next && performance.now() <= next.until) this.speakNow(next.text);
    };
    // Engines sometimes never report the end (iOS): don't go silent for the rest of the session.
    clearTimeout(this.watchdog);
    this.watchdog = window.setTimeout(() => done(false), 1200 + est * 1.6);
    if (isNative) {
      if (!this.tts) { setTimeout(() => done(false), 50); return; }
      // queueStrategy 0 = flush: it stops whatever is talking first.
      this.tts.speak({ text: said, lang: 'en-US', rate: this.rate, pitch: 1, volume: 1, category: 'playback', queueStrategy: 0, ...(this.nativeVoice >= 0 ? { voice: this.nativeVoice } : {}) })
        .then(() => done(true), () => done(false));
      return;
    }
    const u = new SpeechSynthesisUtterance(said);
    if (this.voice) u.voice = this.voice;
    u.lang = this.voice?.lang ?? 'en-US';
    u.rate = this.rate;
    u.onend = () => done(true); u.onerror = () => done(false);
    // Only cancel when something is talking: an idle cancel() can swallow the next line on iOS.
    if (cutting || speechSynthesis.pending) speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
}

export const voice = new Voice();

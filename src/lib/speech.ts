// Voice callouts via speechSynthesis. A tiny queue that never stacks up:
// at most one utterance waiting; urgent lines cut in.
// In the iPhone app the voice is iOS's own speech engine (AVSpeechSynthesizer): it plays through
// the main speaker even on silent, loud enough to hear from 2-3 m, and ducks your music.
import { isNative } from './native';
export type Priority = 'urgent' | 'normal' | 'low';

type Tts = typeof import('@capacitor-community/text-to-speech').TextToSpeech;
let tts: Tts | null = null;
if (isNative) import('@capacitor-community/text-to-speech').then((m) => { tts = m.TextToSpeech; }).catch(() => {});

class Voice {
  enabled = true;
  rate = 1.1;
  private voice: SpeechSynthesisVoice | null = null;
  private speaking = false;
  private pending: { text: string; pr: Priority } | null = null;
  private watchdog: number | undefined;
  private lastText = '';
  private lastAt = 0;
  private seq = 0;

  constructor() {
    if (isNative) return;
    if (typeof speechSynthesis === 'undefined') { this.enabled = false; return; }
    const pick = () => {
      const vs = speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('en'));
      const pref = ['Samantha', 'Daniel', 'Alex', 'Karen', 'Moira', 'Google US English', 'Microsoft Aria', 'Microsoft Guy'];
      this.voice = vs.find((v) => pref.some((p) => v.name.includes(p)) && v.localService) ?? vs.find((v) => v.lang === 'en-US') ?? vs[0] ?? null;
    };
    pick();
    speechSynthesis.addEventListener?.('voiceschanged', pick);
  }

  get available() { return isNative || typeof speechSynthesis !== 'undefined'; }

  /** Must be called from a user gesture on iOS. */
  private unlocked = false;
  unlock() {
    if (isNative || !this.available || this.unlocked) return;
    this.unlocked = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }

  say(text: string, pr: Priority = 'normal') {
    if (!this.enabled || !this.available || !text) return;
    const now = performance.now();
    if (text === this.lastText && now - this.lastAt < 1500) return; // de-dupe repeats
    if (pr === 'urgent') {
      this.hush();
      this.speaking = false;
      this.pending = null;
      this.speakNow(text);
      return;
    }
    if (!this.speaking) { this.speakNow(text); return; }
    if (pr === 'low' && this.pending) return;
    this.pending = { text, pr }; // replaces anything older
  }

  cancel() { this.hush(); this.pending = null; this.speaking = false; }

  private hush() {
    if (isNative) tts?.stop().catch(() => {});
    else if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }

  private speakNow(text: string) {
    this.lastText = text; this.lastAt = performance.now();
    if (isNative) {
      this.speaking = true;
      const id = ++this.seq;
      const done = () => { if (id !== this.seq) return; clearTimeout(this.watchdog); if (!this.speaking) return; this.speaking = false; const next = this.pending; this.pending = null; if (next) this.speakNow(next.text); };
      clearTimeout(this.watchdog);
      this.watchdog = window.setTimeout(done, 1500 + text.length * 110);
      if (!tts) { setTimeout(done, 50); return; }
      tts.speak({ text, lang: 'en-US', rate: Math.min(1.15, this.rate), pitch: 1, volume: 1, category: 'playback', queueStrategy: 0 }).then(done, done);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) u.voice = this.voice;
    u.lang = this.voice?.lang ?? 'en-US';
    u.rate = this.rate;
    u.pitch = 1;
    this.speaking = true;
    const done = () => {
      clearTimeout(this.watchdog);
      if (!this.speaking) return;
      this.speaking = false;
      const next = this.pending; this.pending = null;
      if (next) this.speakNow(next.text);
    };
    u.onend = done; u.onerror = done;
    // iOS sometimes never fires onend.
    clearTimeout(this.watchdog);
    this.watchdog = window.setTimeout(done, 900 + text.length * 85 / this.rate);
    speechSynthesis.speak(u);
  }
}

export const voice = new Voice();

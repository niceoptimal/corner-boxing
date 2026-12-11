// Voice callouts via speechSynthesis. A tiny queue that never stacks up:
// at most one utterance waiting; urgent lines cut in.
export type Priority = 'urgent' | 'normal' | 'low';

class Voice {
  enabled = true;
  rate = 1.1;
  private voice: SpeechSynthesisVoice | null = null;
  private speaking = false;
  private pending: { text: string; pr: Priority } | null = null;
  private watchdog: number | undefined;
  private lastText = '';
  private lastAt = 0;

  constructor() {
    if (typeof speechSynthesis === 'undefined') { this.enabled = false; return; }
    const pick = () => {
      const vs = speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('en'));
      const pref = ['Samantha', 'Daniel', 'Alex', 'Karen', 'Moira', 'Google US English', 'Microsoft Aria', 'Microsoft Guy'];
      this.voice = vs.find((v) => pref.some((p) => v.name.includes(p)) && v.localService) ?? vs.find((v) => v.lang === 'en-US') ?? vs[0] ?? null;
    };
    pick();
    speechSynthesis.addEventListener?.('voiceschanged', pick);
  }

  get available() { return typeof speechSynthesis !== 'undefined'; }

  /** Must be called from a user gesture on iOS. */
  unlock() {
    if (!this.available) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }

  say(text: string, pr: Priority = 'normal') {
    if (!this.enabled || !this.available || !text) return;
    const now = performance.now();
    if (text === this.lastText && now - this.lastAt < 1500) return; // de-dupe repeats
    if (pr === 'urgent') {
      speechSynthesis.cancel();
      this.speaking = false;
      this.pending = null;
      this.speakNow(text);
      return;
    }
    if (!this.speaking) { this.speakNow(text); return; }
    if (pr === 'low' && this.pending) return;
    this.pending = { text, pr }; // replaces anything older
  }

  cancel() { if (this.available) speechSynthesis.cancel(); this.pending = null; this.speaking = false; }

  private speakNow(text: string) {
    this.lastText = text; this.lastAt = performance.now();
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

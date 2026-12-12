import { haptic } from './native';
// Web Audio sound effects: ticks, beeps, bell, pad pops. Speech is too laggy for timing cues.
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
export const sfxSettings = { enabled: true, volume: 0.8 };

function ac(): AudioContext | null {
  if (!ctx) {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  if (master) master.gain.value = sfxSettings.volume;
  return ctx;
}

/** Call inside a user gesture (iOS). */
export async function unlockAudio() {
  const c = ac();
  if (!c) return;
  if (c.state !== 'running') await c.resume().catch(() => {});
  const b = c.createBuffer(1, 1, 22050);
  const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.5, when = 0, glide?: number) {
  const c = ac();
  if (!c || !master || !sfxSettings.enabled) return;
  const t = c.currentTime + when;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
}

export const sfx = {
  tick: () => tone(1800, 0.04, 'square', 0.25),
  beep: () => tone(880, 0.12, 'sine', 0.5),
  longBeep: () => tone(880, 0.5, 'sine', 0.5),
  go: () => { tone(660, 0.1, 'sine', 0.5); tone(990, 0.25, 'sine', 0.5, 0.1); },
  pop: () => tone(220, 0.09, 'triangle', 0.8, 0, 90),
  good: () => { tone(740, 0.07, 'sine', 0.4); tone(1110, 0.12, 'sine', 0.4, 0.06); },
  bad: () => tone(160, 0.22, 'sawtooth', 0.25),
  warn: () => { tone(1200, 0.08, 'square', 0.3); tone(1200, 0.08, 'square', 0.3, 0.14); },
  incoming: () => tone(400, 0.25, 'sawtooth', 0.35, 0, 1400),
  whoosh: () => { tone(900, 0.22, 'sawtooth', 0.12, 0, 180); tone(1400, 0.18, 'triangle', 0.1, 0.02, 300); },
  thud: () => { tone(90, 0.25, 'sine', 0.9, 0, 45); tone(160, 0.12, 'square', 0.25); },
  /** soft metronome click for the bot's rhythm */
  beat: (accent = false) => tone(accent ? 1500 : 1000, 0.03, 'sine', accent ? 0.22 : 0.12),
  /** Boxing bell: inharmonic partials with a long decay, struck `times` times. */
  bell: (times = 1) => {
    haptic.thump();
    for (let i = 0; i < times; i++) for (const [f, g] of [[620, 0.5], [1240, 0.25], [1680, 0.18], [2470, 0.1], [3130, 0.06]] as const)
      tone(f, 1.6, 'sine', g, i * 0.35);
  },
  clapper: () => { for (let i = 0; i < 3; i++) tone(2400, 0.03, 'square', 0.4, i * 0.12); },
};

// Sound effects, all synthesised. Every sound is rendered once into a buffer (no oscillators per hit),
// so playing one is a single node start: that keeps pad hits in step with the punch.
// Speech is too laggy for timing cues, so ticks, bells and hits are always these.
import { haptic, isNative } from './native';
import { voice } from './speech';
import type { PunchBase, Target } from '../engine/types';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
export const sfxSettings = { enabled: true, volume: 0.8 };

// ---------- synthesis (pure, 44.1 kHz mono) ----------

export const SAMPLE_RATE = 44100;
const sec = (s: number) => Math.round(s * SAMPLE_RATE);
const TAU = Math.PI * 2;

/** Small seeded noise source, so renders are repeatable. */
function noise(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 2147483648 - 1; }; }

/** Two-pole band-pass (state-variable); `f` may be swept per sample. */
function bandpass() {
  let lo = 0, bp = 0;
  return (x: number, f: number, q: number) => {
    const k = 2 * Math.sin((Math.PI * Math.min(f, SAMPLE_RATE / 6.5)) / SAMPLE_RATE);
    lo += k * bp;
    const hi = x - lo - bp / q;
    bp += k * hi;
    return bp;
  };
}

/** Decaying sine partial (phase accumulation, so it can glide). */
function partial(out: Float32Array, at: number, f0: number, f1: number, dur: number, gain: number, attack = 0.001) {
  const n = Math.min(out.length - at, sec(dur)), a = Math.max(1, sec(attack)), k = Math.exp(-6.9 / sec(dur));
  let ph = 0, env = gain;
  for (let i = 0; i < n; i++) {
    out[at + i] += Math.sin(ph) * env * (i < a ? i / a : 1);
    ph += (TAU * (f0 + (f1 - f0) * (i / n))) / SAMPLE_RATE;
    env *= k;
  }
}

function burst(out: Float32Array, at: number, seed: number, f0: number, f1: number, q: number, dur: number, gain: number, attack = 0.0004) {
  const n = Math.min(out.length - at, sec(dur)), a = Math.max(1, sec(attack)), k = Math.exp(-6.9 / sec(dur));
  const r = noise(seed), bp = bandpass();
  let env = gain;
  for (let i = 0; i < n; i++) { out[at + i] += bp(r(), f0 + (f1 - f0) * (i / n), q) * env * (i < a ? i / a : 1); env *= k; }
}

function finish(out: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (const x of out) m = Math.max(m, Math.abs(x));
  const g = m ? peak / m : 0, fade = Math.min(out.length, sec(0.004));
  for (let i = 0; i < out.length; i++) out[i] *= g * Math.min(1, (out.length - 1 - i) / fade);
  return out;
}

type PopKind = 'straight' | 'hook' | 'upper' | 'body';
/** Glove on leather: a sharp slap, a short leather "crack" body and a little room. A phone speaker
 * plays next to nothing under 300 Hz, so the weight is carried by 350-900 Hz, not by sub-bass. */
function pop(kind: PopKind, v: number): Float32Array {
  const P = {
    straight: { slap: 2600, body: 620, low: 190, len: 0.07, tail: 0.5 },
    hook: { slap: 2050, body: 500, low: 165, len: 0.09, tail: 0.7 },
    upper: { slap: 1750, body: 560, low: 175, len: 0.08, tail: 0.5 },
    body: { slap: 1150, body: 360, low: 130, len: 0.12, tail: 0.35 },
  }[kind];
  const o = new Float32Array(sec(0.3));
  const d = 1 + (v - 1) * 0.06; // three variants, slightly detuned
  burst(o, 0, 11 + v * 7, P.slap * d, P.slap * 0.55, 0.9, P.len * 0.55, 1.5);
  burst(o, sec(0.0035 + v * 0.0008), 91 + v * 5, P.body * 1.5 * d, P.body, 1.6, P.len, 1.1);
  partial(o, 0, P.body * 1.35 * d, P.body * 0.7, P.len, 0.55);
  partial(o, 0, P.low * 1.6, P.low * 0.6, P.len * 1.4, 0.8);
  burst(o, sec(0.012), 333 + v, 1500, 700, 0.7, 0.24, 0.1 * P.tail, 0.004);
  for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i] * 1.6); // glue and punch
  return finish(o, 0.95);
}

function bellStrike(): Float32Array {
  const o = new Float32Array(sec(2.2));
  // Ring bell: inharmonic partials, the higher ones dying first, two of them doubled so it shimmers.
  for (const [f, g, d] of [[587, 0.55, 2.2], [590.5, 0.3, 2.1], [1174, 0.5, 1.6], [1180, 0.22, 1.5], [1620, 0.34, 1.1], [2310, 0.24, 0.8], [3170, 0.16, 0.5], [4330, 0.1, 0.3]] as const) partial(o, 0, f, f, d, g, 0.0008);
  burst(o, 0, 5, 3600, 2400, 1.2, 0.02, 0.9); // hammer
  return finish(o, 0.8);
}

function clap(): Float32Array {
  const o = new Float32Array(sec(0.62));
  for (let i = 0; i < 3; i++) { // three wood-on-wood knocks
    const at = sec(i * 0.17);
    burst(o, at, 40 + i, 2300, 1700, 2.2, 0.035, 1.4);
    partial(o, at, 1180, 1120, 0.05, 0.8);
    partial(o, at, 2050, 1980, 0.03, 0.4);
  }
  return finish(o, 0.75);
}

function swish(): Float32Array {
  const n = sec(0.26), o = new Float32Array(n), r = noise(77), bp = bandpass();
  for (let i = 0; i < n; i++) { const x = i / n; o[i] = bp(r(), 500 + 2100 * Math.sin(Math.PI * Math.min(1, x * 1.25)), 1.5) * Math.sin(Math.PI * Math.pow(x, 0.7)) ** 2; }
  return finish(o, 0.5);
}

function tones(len: number, peak: number, ...t: [f0: number, f1: number, at: number, dur: number, gain: number][]): Float32Array {
  const o = new Float32Array(sec(len));
  // A touch of 2nd harmonic so small speakers carry it, soft attack so it doesn't click.
  for (const [f0, f1, at, dur, g] of t) { partial(o, sec(at), f0, f1, dur, g, 0.004); partial(o, sec(at), f0 * 2, f1 * 2, dur * 0.6, g * 0.22, 0.004); }
  return finish(o, peak);
}

const RENDER = {
  tick: () => tones(0.09, 0.55, [988, 988, 0, 0.08, 1]),
  go: () => tones(0.5, 0.7, [988, 988, 0, 0.1, 0.8], [1480, 1480, 0.09, 0.4, 1]),
  beep: () => tones(0.18, 0.55, [880, 880, 0, 0.17, 1]),
  longBeep: () => tones(0.6, 0.6, [880, 880, 0, 0.6, 1], [1320, 1320, 0, 0.5, 0.3]),
  good: () => tones(0.24, 0.42, [784, 784, 0, 0.1, 0.8], [1175, 1175, 0.06, 0.18, 1]),
  bad: () => tones(0.26, 0.5, [392, 330, 0, 0.12, 1], [294, 262, 0.1, 0.15, 0.9]), // low "uh-uh", no buzz
  warn: () => tones(0.34, 0.6, [1175, 1175, 0, 0.1, 1], [1175, 1175, 0.15, 0.14, 1]),
  incoming: () => tones(0.24, 0.45, [420, 900, 0, 0.24, 1]),
  beat: () => tones(0.05, 0.16, [740, 740, 0, 0.045, 1]),
  beatUp: () => tones(0.06, 0.28, [1109, 1109, 0, 0.055, 1]),
  whoosh: swish,
  thud: () => { const o = new Float32Array(sec(0.3)); burst(o, 0, 21, 700, 260, 1, 0.12, 1.2); partial(o, 0, 240, 90, 0.2, 1); partial(o, 0, 420, 200, 0.07, 0.6); for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i] * 1.5); return finish(o, 0.9); },
  bell: bellStrike,
  clapper: clap,
  straight0: () => pop('straight', 0), straight1: () => pop('straight', 1), straight2: () => pop('straight', 2),
  hook0: () => pop('hook', 0), hook1: () => pop('hook', 1), hook2: () => pop('hook', 2),
  upper0: () => pop('upper', 0), upper1: () => pop('upper', 1), upper2: () => pop('upper', 2),
  body0: () => pop('body', 0), body1: () => pop('body', 1), body2: () => pop('body', 2),
};
export type SoundId = keyof typeof RENDER;
export const SOUND_IDS = Object.keys(RENDER) as SoundId[];
export const renderSound = (id: SoundId): Float32Array => RENDER[id]();

// ---------- playback ----------

const bank = new Map<SoundId, AudioBuffer>();
function buffer(c: AudioContext, id: SoundId): AudioBuffer {
  let b = bank.get(id);
  if (!b) {
    const d = renderSound(id);
    b = c.createBuffer(1, d.length, SAMPLE_RATE);
    b.getChannelData(0).set(d);
    bank.set(id, b);
  }
  return b;
}

let building = false;
/** Render everything in the background, one sound per task, so the first hit isn't late. */
function prebuild() {
  if (building || bank.size === SOUND_IDS.length) return;
  building = true;
  const next = () => {
    const id = SOUND_IDS.find((k) => !bank.has(k));
    if (!id || !ctx) { building = false; return; }
    buffer(ctx, id);
    setTimeout(next, 12);
  };
  next();
}

type AudioSessionNav = Navigator & { audioSession?: { type: string } };
/** iOS plays web audio on the "ambient" session: silent when the ring switch is off. When the user
 * isn't playing music we can ask for "playback" (heard on silent); with music on we leave it alone,
 * because "playback" would stop their music. */
function preferSpeaker(on: boolean) {
  if (!isNative) return;
  try { const s = (navigator as AudioSessionNav).audioSession; if (s) s.type = on ? 'playback' : 'auto'; } catch { /* older iOS */ }
}

let watching = false;
function ac(): AudioContext | null {
  if (!ctx || ctx.state === 'closed') {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ctx = new C({ latencyHint: 'interactive' });
    master = ctx.createGain();
    // Safety limiter: overlapping hits and bells never clip.
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 12; lim.attack.value = 0.002; lim.release.value = 0.12;
    master.connect(lim); lim.connect(ctx.destination);
    const c = ctx;
    c.onstatechange = () => { if ((c.state as string) === 'interrupted') preferSpeaker(false); }; // a call or the user's music took over: don't fight it
  }
  if (!watching) {
    watching = true;
    // iOS suspends audio in the background; pick it up again on return.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); });
  }
  if (master) master.gain.value = sfxSettings.volume;
  return ctx;
}

let stuck = 0;
function play(id: SoundId, gain = 1, rate = 1, when = 0) {
  if (!sfxSettings.enabled) return;
  const c = ac();
  if (!c || !master) return;
  if (c.state !== 'running') {
    // Don't queue sounds on a stopped context: they would all fire at once when it comes back.
    c.resume().then(() => { stuck = 0; }).catch(() => {});
    if (++stuck > 12) { stuck = 0; c.close().catch(() => {}); ctx = null; } // dead after an interruption: start fresh
    return;
  }
  stuck = 0;
  const s = c.createBufferSource();
  s.buffer = buffer(c, id);
  s.playbackRate.value = rate;
  if (gain === 1) s.connect(master);
  else { const g = c.createGain(); g.gain.value = gain; s.connect(g); g.connect(master); }
  s.start(when ? c.currentTime + when : 0);
}
/** Cues step back a little while the coach is talking; hits and bells don't. */
const cue = (id: SoundId, gain = 1) => play(id, voice.busy ? gain * 0.6 : gain);

/** Call inside a user gesture (iOS). */
export async function unlockAudio() {
  const c = ac();
  if (!c) return;
  prebuild();
  if (c.state === 'running') return;
  await c.resume().catch(() => {});
  const b = c.createBuffer(1, 1, 22050);
  const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
}

/** A session is starting: choose how our sounds share the phone with the user's music. */
export function sessionAudio() {
  if (!isNative) return;
  voice.refreshNative().then(() => preferSpeaker(voice.otherAudio === false));
}

let popN = 0;
export interface HitInfo { base?: PunchBase | 'unclear'; target?: Target; /** 0 = soft and slow, 1 = full speed */ speed?: number }

export const sfx = {
  tick: () => cue('tick'),
  beep: () => cue('beep'),
  longBeep: () => play('longBeep'),
  go: () => play('go'),
  /** Glove on the pad. Sounds like the punch that landed: crisp straights, heavier hooks, dull body shots. */
  pop: (h: HitInfo = {}) => {
    const kind: PopKind = h.target === 'body' ? 'body' : h.base?.includes('Hook') ? 'hook' : h.base?.includes('Uppercut') ? 'upper' : 'straight';
    const v = Math.max(0, Math.min(1, h.speed ?? 0.6));
    play(`${kind}${popN++ % 3 as 0 | 1 | 2}`, 0.55 + 0.45 * v, 0.94 + 0.12 * v);
  },
  good: () => cue('good'),
  bad: () => cue('bad'),
  warn: () => cue('warn'),
  incoming: () => cue('incoming'),
  whoosh: () => play('whoosh'),
  thud: () => play('thud'),
  /** soft metronome click for the bot's rhythm */
  beat: (accent = false) => cue(accent ? 'beatUp' : 'beat'),
  /** Boxing bell, struck `times` times. */
  bell: (times = 1) => {
    haptic.thump();
    for (let i = 0; i < times; i++) play('bell', i === times - 1 ? 1 : 0.85, 1, i * 0.42);
  },
  clapper: () => play('clapper'),
};

// Coach voice + sounds with verbosity filtering.
import { voice, type Priority } from '../lib/speech';
import { sfx } from '../lib/sfx';
import type { Settings } from '../data/settings';

export { praise } from './coachLines';
export type Level = 'essential' | 'normal' | 'chatty';

export class Coach {
  constructor(readonly verbosity: Settings['verbosity']) {}
  say(text: string, level: Level = 'essential', pr: Priority = 'normal') {
    if (level === 'normal' && this.verbosity === 'minimal') return;
    if (level === 'chatty' && this.verbosity !== 'chatty') return;
    voice.say(text, pr);
  }
  urgent(text: string) { voice.say(text, 'urgent'); }
  /** Countdown second: always a tick (exact), plus the number when the voice is free. */
  count(n: number) { sfx.tick(); voice.say(String(n), 'low'); }
  /** How long this line takes to say / until the coach has finished talking (ms; 0 with the voice off). */
  estimateMs(text: string) { return voice.estimateMs(text); }
  freeInMs() { return voice.freeInMs(); }
  get talking() { return voice.busy; }
  sfx = sfx;
  stop() { voice.cancel(); }
}

// Coach voice + sounds with verbosity filtering.
import { voice, type Priority } from '../lib/speech';
import { sfx } from '../lib/sfx';
import type { Settings } from '../data/settings';

export type Level = 'essential' | 'normal' | 'chatty';

export class Coach {
  constructor(private verbosity: Settings['verbosity']) {}
  say(text: string, level: Level = 'essential', pr: Priority = 'normal') {
    if (level === 'normal' && this.verbosity === 'minimal') return;
    if (level === 'chatty' && this.verbosity !== 'chatty') return;
    voice.say(text, pr);
  }
  urgent(text: string) { voice.say(text, 'urgent'); }
  sfx = sfx;
  stop() { voice.cancel(); }
}

const PRAISE = ['Good!', 'Nice.', 'Sharp.', 'That\u2019s it.', 'Clean.', 'Yes!', 'Beautiful.'];
export const praise = () => PRAISE[Math.floor(Math.random() * PRAISE.length)];

import type { Stance } from '../engine/types';
import type { ModelVariant } from '../lib/pose';

export interface Settings {
  stance: Stance;
  voice: boolean;
  voiceRate: number; // 0.8..1.5
  verbosity: 'minimal' | 'normal' | 'chatty';
  callStyle: 'numbers' | 'names';
  /** the pad holder shows each new combination before you throw it */
  showCombos: boolean;
  overlay: boolean;
  units: 'metric' | 'imperial';
  model: ModelVariant;
  sfx: boolean;
  debug: boolean;
  sessionMinutes: 15 | 30 | 35 | 40 | 45;
  /** film sessions (shown as "Film my sessions") */
  recordDrills: boolean;
  /** old videos are removed above this; see videoLimit() */
  videoLimitMB: number;
  onboarded: boolean;
  /** adapt punch recognition to this person (session/personal.ts) */
  learnStyle: boolean;
  /** sessions per week the user is aiming for, 1..7 */
  weeklyGoal: number;
}

export const DEFAULT_SETTINGS: Settings = {
  stance: 'orthodox',
  voice: true,
  voiceRate: 1.1,
  verbosity: 'normal',
  callStyle: 'numbers',
  showCombos: true,
  overlay: true,
  units: 'metric',
  model: 'lite',
  sfx: true,
  debug: false,
  sessionMinutes: 35,
  // Off: mistakes are recorded as movement either way, and filming costs battery, storage and some tracking speed.
  recordDrills: false,
  videoLimitMB: 1000,
  onboarded: false,
  learnStyle: true,
  weeklyGoal: 3,
};

export const VIDEO_LIMITS = [500, 1000, 2000, 5000] as const;
/** The limit in bytes, whatever is stored. */
export const videoLimit = (s: Pick<Settings, 'videoLimitMB'>) => (VIDEO_LIMITS.find((x) => x === s.videoLimitMB) ?? 1000) * 1e6;

export function distance(m: number, units: Settings['units']): string {
  return units === 'metric' ? `${m} m` : `${Math.round(m * 3.281)} ft`;
}

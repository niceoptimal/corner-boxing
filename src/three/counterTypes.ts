// Contract between the mistake review (session code) and the counter replay (3D scene).
// Times are milliseconds relative to the mistake moment.

export type CounterMove = 'stepBack' | 'slipOutside' | 'slipInside' | 'roll' | 'duck' | 'parry' | 'catch' | 'block' | 'pivot' | 'none';
export type CounterPunch = 'jab' | 'cross' | 'leadHook' | 'rearHook' | 'leadUppercut' | 'rearUppercut';

export interface ClipFrame {
  t: number;
  /** 33 MediaPipe world landmarks in metres (hips at the origin, y down, person's left = +x) */
  world: { x: number; y: number; z: number; visibility?: number }[];
}

export interface CounterScript {
  userStance: 'orthodox' | 'southpaw';
  /** the user's real movement */
  clip: ClipFrame[];
  /** when the opening appears and when it closes */
  openFromMs: number;
  openToMs: number;
  /** how the opponent avoids the user's punch, and when that punch would land */
  defence: CounterMove;
  defenceAtMs: number;
  /** one or two punches */
  counter: { punch: CounterPunch; target: 'head' | 'body' }[];
  /** user's own left/right */
  openSpot: 'chinLeft' | 'chinRight' | 'chinFront' | 'templeLeft' | 'templeRight' | 'bodyLeft' | 'bodyRight' | 'bodyFront';
  guiltyPart: 'leftArm' | 'rightArm' | 'head' | 'torso' | 'legs';
  /** another seed is another human attempt at the same counter; the same seed is repeatable (default 1) */
  seed?: number;
  /** the opponent's temperament (default 'counterpuncher') */
  style?: 'patient' | 'pressure' | 'counterpuncher';
  /** his reaction time once he sees the opening (default about 230) */
  reactionMs?: number;
  /** how often the user has shown this habit: he starts to expect it (default 0) */
  seenBefore?: number;
  /** how well the counter lands (default: whatever the window honestly allows) */
  result?: 'clean' | 'partial' | 'late';
}

export type CounterPhase = 'punch' | 'defence' | 'opening' | 'counter' | 'freeze';
/** 'film': the opponent on the user's own video (needs `film`) */
export type CounterView = 'side' | 'pov' | 'opponent' | 'film';

/** The user's recorded video of the moment. */
export interface CounterFilm {
  url: string;
  /** where the script's clip starts in the video (ms) */
  startMs: number;
  /** picture width / height */
  aspect: number;
  /** where the body is in the unmirrored picture, 0..1, at a script time */
  image: (t: number) => Record<number, { x: number; y: number; v: number }>;
}

/** What a real boxer could do with this opening (CounterReplay's optional `onTiming`). */
export interface CounterTiming {
  /** when the first counter punch starts and lands */
  startMs: number;
  landMs: number;
  /** true if it lands while the opening is there */
  inWindow: boolean;
  /** he had to start before the opening showed: he read it coming */
  read: boolean;
  /** how long after the opening closed it lands (0 if in time) */
  lateByMs: number;
}

export interface CounterReplayProps {
  script: CounterScript;
  mode: 'mistake' | 'fixed';
  speed: 0.25 | 0.5 | 1;
  playing: boolean;
  view: CounterView;
  /** additive: allows the view 'film' */
  film?: CounterFilm | null;
  /** additive: the video can't be played, show another view */
  onFilmError?: () => void;
  /** additive: a blow lands (film view: there the user's head can't react, so it needs a sound) */
  onHit?: (h: { punch: CounterPunch; target: 'head' | 'body'; /** stopped by the guard */ blocked: boolean; power: number }) => void;
  onPhase?: (p: CounterPhase) => void;
  onEnd?: () => void;
  /** additive: told once per script whether the counter is realistic in this window */
  onTiming?: (t: CounterTiming) => void;
  /** additive: height in px (default 360) */
  height?: number;
}

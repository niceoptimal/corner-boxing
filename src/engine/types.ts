// Core engine types. No DOM / React dependencies in src/engine.

export interface Vec3 { x: number; y: number; z: number }
export interface Landmark extends Vec3 { visibility?: number }

/** One pose sample. `image` = normalized image coords (0..1, NOT mirrored, as the
 * camera sees it). `world` = MediaPipe world landmarks in metres, hip-centred,
 * y pointing down, smaller z = closer to the camera. */
export interface PoseFrame {
  t: number; // ms
  image: Landmark[];
  world: Landmark[];
  /** image width / height (for isotropic image-space measurements). Default 0.75. */
  aspect?: number;
}

export type Stance = 'orthodox' | 'southpaw';
export type Side = 'left' | 'right';
export type HandRole = 'lead' | 'rear';

export type PunchBase = 'jab' | 'cross' | 'leadHook' | 'rearHook' | 'leadUppercut' | 'rearUppercut';
export type Target = 'head' | 'body';

export interface PunchEvent {
  kind: 'punch';
  /** stable id: the provisional (impact) event and the final event share it */
  id?: number;
  /** true for the early event emitted at impact, before the guard return is known */
  provisional?: boolean;
  base: PunchBase | 'unclear';
  target: Target;
  hand: HandRole;
  confidence: number;
  tStart: number;
  tPeak: number;
  tEnd: number;
  /** ms from peak until the punching hand is back at the chin; null = never returned within window */
  guardReturnMs: number | null;
  /** did the non-punching hand stay at the chin throughout */
  otherHandUp: boolean;
  /** shoulder rotation in degrees between start and peak (null = not measurable) */
  shoulderTurnDeg: number | null;
  hipTurnDeg: number | null;
  features: number[];
  /** classifier probabilities for this hand's punch types (lets pads accept a close read) */
  probs?: Record<string, number>;
  /** the general model's own [not a punch, straight, hook, uppercut], before anything personal */
  model?: number[];
  verdict: RepVerdict;
}

export type HeadMoveType = 'slipLeft' | 'slipRight' | 'duck' | 'roll' | 'pullBack';
export interface HeadMoveEvent {
  kind: 'head';
  type: HeadMoveType;
  t: number;
  magnitude: number; // in shoulder widths
}

export type VerdictStatus = 'clean' | 'flawed' | 'unclear';
export interface RepVerdict {
  status: VerdictStatus;
  reason?: string; // short, coach-speakable, e.g. "right hand dropped"
  code?: FlawCode;
}

export type FlawCode =
  | 'otherHandDropped'
  | 'slowReturn'
  | 'noReturn'
  | 'noRotation'
  | 'chinUp'
  | 'headDown'
  | 'shallow'
  | 'hipsSag'
  | 'hipsHigh'
  | 'kneesIn'
  | 'leanForward'
  | 'armsNotOverhead'
  | 'feetNotWide'
  | 'noJump'
  | 'wrongPunch'
  | 'late'
  | 'wrongMove'
  | 'lowConfidence';

export type TrackingIssue =
  | 'noPerson'
  | 'tooClose'
  | 'moveBack'
  | 'partlyOut'
  | 'lowLight'
  | 'ok';

export interface CalibrationProfile {
  version: 1;
  createdAt: number;
  stance: Stance;
  /** shoulder width in metres (world) */
  shoulderWidth: number;
  /** shoulder→wrist arm length (upper + forearm), metres */
  armLength: number;
  /** neutral guard: distance of each wrist to the mouth point, in shoulder widths */
  guardDistLead: number;
  guardDistRear: number;
  /** neutral nose position relative to shoulder mid, in shoulder widths (x,y,z) */
  headNeutral: Vec3;
  /** neutral nose position relative to hip mid, sw units (for head movement) */
  headHipNeutral: Vec3;
  /** neutral head pitch proxy: (nose.y - earMid.y)/sw */
  headPitch: number;
  /** stance foot width / shoulder width */
  footRatio: number;
  /** stored punch samples for kNN: label -> feature vectors */
  samples: Record<string, number[][]>;
}

export interface Thresholds {
  /** wrist counts as "at the chin" if within guardDist * guardFactor + guardSlack (sw) */
  guardFactor: number;
  guardSlack: number;
  /** guard return must happen within this many ms to be clean */
  guardReturnMs: number;
  /** min shoulder turn for cross/hooks (deg) */
  minShoulderTurn: number;
  /** min confidence for a punch to be judged */
  minConfidence: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  guardFactor: 1.5,
  guardSlack: 0.15,
  guardReturnMs: 600,
  minShoulderTurn: 12,
  minConfidence: 0.55,
};

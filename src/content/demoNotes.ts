// Freeze-frame coaching notes for the 3D demos. `at`: 0 → 1 = guard → full extension,
// 1 → 2 = on the way back. `joints` are highlighted (orthodox; mirrored for southpaw).
import { LM } from '../engine/landmarks';
import type { DemoMove } from '../ui/StickFigure';

export interface DemoNote { at: number; text: string; joints: number[] }

const L = LM;
export const DEMO_NOTES: Partial<Record<DemoMove, DemoNote[]>> = {
  guard: [
    { at: 0.5, text: 'Hands at the cheekbones, elbows in front of the ribs', joints: [L.leftWrist, L.rightWrist, L.leftElbow, L.rightElbow] },
    { at: 1, text: 'Chin down behind the lead shoulder, knees soft', joints: [L.nose, L.leftShoulder, L.leftKnee, L.rightKnee] },
  ],
  jab: [
    { at: 0.15, text: 'Starts straight from the guard — no pull-back, no dip', joints: [L.leftWrist, L.leftElbow] },
    { at: 1, text: 'Arm fully extended, fist turned over, lead shoulder up to cover the chin', joints: [L.leftShoulder, L.leftElbow, L.leftWrist] },
    { at: 1.02, text: 'Rear hand stays glued to the cheek', joints: [L.rightWrist] },
    { at: 1.6, text: 'Comes back on the same line, faster than it went out', joints: [L.leftWrist] },
  ],
  cross: [
    { at: 0.2, text: 'Rear foot pushes, rear hip starts to turn — the power starts at the floor', joints: [L.rightAnkle, L.rightKnee, L.rightHip] },
    { at: 0.6, text: 'Hips and shoulders rotate through together', joints: [L.leftHip, L.rightHip, L.leftShoulder, L.rightShoulder] },
    { at: 1, text: 'Full extension, chin behind the rear shoulder', joints: [L.rightShoulder, L.rightWrist, L.nose] },
    { at: 1.02, text: 'Lead hand home on the cheek', joints: [L.leftWrist] },
  ],
  leadHook: [
    { at: 0.25, text: 'Weight shifts onto the lead side, hip loads', joints: [L.leftHip, L.leftKnee] },
    { at: 0.7, text: 'Elbow up near shoulder height, arm bent about 90°', joints: [L.leftElbow, L.leftShoulder] },
    { at: 1, text: 'Turn from the feet and hips; the fist finishes in front of your own centre line', joints: [L.leftWrist, L.leftHip, L.rightHip] },
    { at: 1.02, text: 'Rear hand stays up — this is where most people drop it', joints: [L.rightWrist] },
  ],
  rearHook: [
    { at: 0.3, text: 'Rear hip drives round', joints: [L.rightHip, L.rightKnee] },
    { at: 1, text: 'Elbow at shoulder height, short and tight', joints: [L.rightElbow, L.rightShoulder, L.rightWrist] },
    { at: 1.02, text: 'Lead hand guards the chin', joints: [L.leftWrist] },
  ],
  leadUppercut: [
    { at: 0.3, text: 'Short dip with the knees — not by dropping the hand', joints: [L.leftKnee, L.rightKnee, L.leftWrist] },
    { at: 1, text: 'Drive up through the target, elbow stays in front of the body', joints: [L.leftElbow, L.leftWrist] },
    { at: 1.5, text: 'Straight back to the guard — a hanging uppercut gets countered', joints: [L.leftWrist] },
  ],
  rearUppercut: [
    { at: 0.3, text: 'Dip with the legs, rear hip loads', joints: [L.rightKnee, L.rightHip] },
    { at: 1, text: 'Hip turns and drives the fist up the middle', joints: [L.rightHip, L.rightWrist, L.rightElbow] },
    { at: 1.02, text: 'Lead hand stays home', joints: [L.leftWrist] },
  ],
  slipLeft: [
    { at: 0.5, text: 'Bend the knees and rotate a little — head just off the line', joints: [L.nose, L.leftKnee, L.rightKnee] },
    { at: 1, text: 'Hands stay home, eyes stay on him', joints: [L.leftWrist, L.rightWrist, L.nose] },
  ],
  slipRight: [
    { at: 0.5, text: 'Small move to the outside, knees doing the work', joints: [L.nose, L.leftKnee, L.rightKnee] },
    { at: 1, text: 'Hands home, ready to counter', joints: [L.leftWrist, L.rightWrist] },
  ],
  roll: [
    { at: 0.35, text: 'Down with the knees, not the waist', joints: [L.leftKnee, L.rightKnee, L.leftHip, L.rightHip] },
    { at: 1, text: 'U-shape under the hook, eyes up', joints: [L.nose] },
    { at: 1.4, text: 'Come up on the other side with a punch loaded', joints: [L.leftWrist, L.rightWrist] },
  ],
  duck: [
    { at: 0.6, text: 'Drop the level with the legs, back stays straight', joints: [L.leftKnee, L.rightKnee, L.leftHip, L.rightHip] },
    { at: 1, text: 'Hands stay up, eyes on him', joints: [L.leftWrist, L.rightWrist, L.nose] },
  ],
  pullBack: [
    { at: 0.5, text: 'Weight shifts to the rear foot', joints: [L.rightAnkle, L.rightKnee] },
    { at: 1, text: 'Chin stays down — just out of range, then fire back', joints: [L.nose] },
  ],
  pivot: [
    { at: 0.4, text: 'Spin on the ball of the lead foot', joints: [L.leftAnkle] },
    { at: 1, text: 'Rear foot swings round — new angle, he’s facing air', joints: [L.rightAnkle, L.rightKnee] },
  ],
  stepBack: [
    { at: 0.5, text: 'Rear foot moves first, lead foot follows', joints: [L.rightAnkle, L.leftAnkle] },
    { at: 1, text: 'Same stance width at the end — never cross or close the feet', joints: [L.leftAnkle, L.rightAnkle] },
  ],
};

/** Swap left/right landmark indices (for southpaw demos). */
export function mirrorIdx(i: number): number {
  if (i >= 11 && i <= 32) return i % 2 ? i + 1 : i - 1;
  if (i === 7) return 8; if (i === 8) return 7;
  return i;
}

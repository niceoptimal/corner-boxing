// "This wasn't a mistake": what was wrong about it? Only "it was another punch" can teach the
// recognition anything. The other answers are stored with the moment, for tuning later.
import { PUNCH_NAME } from '../../engine/punchDetector';
import type { HandRole, PunchBase } from '../../engine/types';
import { askSheet } from '../../ui/sheet';
import type { Fix } from '../personal';
import type { Moment, WrongCall } from './moments';

const BY_HAND: Record<HandRole, PunchBase[]> = { lead: ['jab', 'leadHook', 'leadUppercut'], rear: ['cross', 'rearHook', 'rearUppercut'] };
export const punchHand = (b: PunchBase): HandRole => (BY_HAND.lead.includes(b) ? 'lead' : 'rear');

/** The other punches this could have been: same hand, because that's never in doubt. */
export const otherPunches = (m: Pick<Moment, 'base'>): PunchBase[] => (m.base ? BY_HAND[punchHand(m.base)].filter((b) => b !== m.base) : []);

/** What the recognition may learn from the answer, or null. Never from a complaint about the form. */
export function fixFor(m: Moment): Fix | null {
  if (!m.dismissed || m.why !== 'otherPunch' || !m.base || !m.really || !m.features || !m.model || punchHand(m.really) !== punchHand(m.base)) return null;
  return { at: m.at, hand: punchHand(m.base), base: m.really, features: m.features, model: m.model };
}

export async function askWrongCall(m: Moment): Promise<{ why: WrongCall; really?: PunchBase } | null> {
  const name = m.base && PUNCH_NAME[m.base];
  const a = await askSheet({
    title: 'What was wrong?',
    body: <p>{name ? `The app saw a ${name}.` : 'Your answer helps to tune the app.'}</p>,
    actions: [
      { value: 'fine', label: m.exercise ? 'I did it right' : 'My technique was fine', tone: 'plain' },
      ...(name ? [{ value: 'otherPunch', label: 'It was another punch', tone: 'plain' as const }, { value: 'noPunch', label: 'I didn’t punch', tone: 'plain' as const }] : []),
    ],
  });
  if (!a) return null;
  if (a !== 'otherPunch') return { why: a as WrongCall };
  const b = await askSheet({ title: 'Which punch was it?', actions: otherPunches(m).map((p) => ({ value: p, label: PUNCH_NAME[p].charAt(0).toUpperCase() + PUNCH_NAME[p].slice(1), tone: 'plain' as const })) });
  return b ? { why: 'otherPunch', really: b as PunchBase } : null;
}

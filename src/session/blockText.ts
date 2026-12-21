// What a part of the workout is, in one line: in the plan, and on the screen before it starts.
import type { Block } from '../engine/adaptive';
import { EXERCISES } from '../engine/repCounters';

const mins = (s: number) => (s % 60 ? `${s} s` : `${s / 60} min`);
export function describe(b: Block): string {
  switch (b.kind) {
    case 'rope': return `${b.intervals} × ${b.workSec} s skipping, ${b.restSec} s rest. No rope? Bounce on your toes.`;
    case 'drill': return `${b.drill.criteria.replace('crosss', 'crosses')}.`;
    case 'pads': case 'shadow': return `${b.rounds} × ${mins(b.roundSec)}, ${b.restSec} s rest`;
    case 'conditioning': return b.items.map((i) => `${EXERCISES[i.id].name} ${i.target}${i.id === 'plank' ? ' s' : ''}`).join(' · ');
    case 'cooldown': return b.stretches.map((s) => s.name).join(' · ');
  }
}

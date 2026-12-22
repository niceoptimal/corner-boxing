// Learning from a test round: finds the called punches by itself, helps on what it hasn't seen, and stays a nudge.
import { describe, expect, it } from 'vitest';
import { LESSON, lessonShift } from '../src/engine/punchLesson';
import { makeRound } from '../src/engine/testRound';
import { rng, Scene, SIM } from './fightSim';
import { cameraOn, persona } from './personas';
import { label, play, simExamples, teach, type Round } from './tools/teachLib';

function round(session: number) {
  SIM.human = true;
  const p = persona('slow', 7), r = rng(217 + session), s = new Scene(p.fighter, r), steps = makeRound(1500, rng(7 + session));
  for (const st of steps) {
    if (st.kind === 'still') { let t = st.t + 200; while (t < st.until - 900) t = st.section === 'rolls' ? s.headMove('roll', t) + 200 : s.restless(t, Math.min(t + 1500, st.until - 600)); }
    if (st.kind === 'punch') { let t = st.t + 350 + r() * 350; for (const b of st.punches) { const q = s.punch(b, t, p.styles[0]); t = st.punches.length > 1 ? Math.min(q.home, q.land + 120) : q.home; } }
  }
  const frames = s.film({ ...cameraOn(p, session), fps: 30 }, steps.at(-1)!.until + 900, r);
  SIM.human = false;
  return { rd: { name: 'x', stance: p.fighter.stance, calib: null, steps, frames } as Round, punches: s.punches };
}

describe('teaching', () => {
  const a = round(0), b = round(1), l = label(a.rd), lesson = teach(l.examples, simExamples(30), { real: 0.5, careful: 1.3, l2: 0.01 });
  it('locates most of what was called, also what the app missed', () => {
    expect(l.called).toBe(a.punches.length);
    expect(l.located / l.called).toBeGreaterThan(0.8);
    expect(l.located).toBeGreaterThan(play(a.rd, null).total.found);
  });
  it('finds more in a round it has never seen, without a flood of false ones', () => {
    const was = play(b.rd, null).total, now = play(b.rd, lesson).total;
    expect(now.found).toBeGreaterThan(was.found + 3);
    expect(now.extra).toBeLessThanOrEqual(was.extra + 3);
  });
  it('is only ever a nudge, and trying one leaves the app as it was', () => {
    expect(Math.abs(lessonShift(lesson, Array(73).fill(99)))).toBeLessThanOrEqual(2.5);
    const before = LESSON.now;
    play(b.rd, lesson);
    expect(LESSON.now).toBe(before);
  });
});

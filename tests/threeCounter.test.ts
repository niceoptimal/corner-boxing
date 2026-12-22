import { describe, expect, it } from 'vitest';
import { gloveOffset, planDuel, planTiming, spotOf, toOther, type Contact, type Duel } from '../src/three/duel';
import type { CounterScript } from '../src/three/counterTypes';
import type { Pose } from '../src/engine/synthPose';
import { counterStory, type CounterInput } from '../src/engine/counters';
import { SCENARIOS, scenario } from './tools/counterClips';

const d3 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const fist = (p: Pose, left: boolean) => { const w = p[left ? 15 : 16], e = p[left ? 13 : 14], l = d3(w, e); return { x: w.x + ((w.x - e.x) / l) * 0.1, y: w.y + ((w.y - e.y) / l) * 0.1, z: w.z + ((w.z - e.z) / l) * 0.1 }; };
/** before the last bit of inverse kinematics: how far his natural punch is from where it must land */
const miss = (d: Duel, c: Contact) => { const u = d.user(c.t), g = gloveOffset(c.punch, c.glove ? 0.12 : 0.06), s = c.glove ? u[c.glove === 'l' ? 19 : 20] : spotOf(u, c.spot); return d3(fist(d.opponent(c.t), c.left), toOther({ x: s.x + g.x, y: s.y + g.y, z: s.z + g.z }, d.dist)); };
const J = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
/** largest acceleration (m/s²) and largest jump of acceleration between neighbouring 240 Hz samples */
function rough(f: (t: number) => Pose, a: number, b: number) {
  const h = 1000 / 240; let acc = 0, jump = 0, where = ''; const prev: Record<number, number[]> = {};
  for (let t = a; t < b; t += h) { const p = f(t - h), q = f(t), r = f(t + h);
    for (const j of J) { const A = (['x', 'y', 'z'] as const).map((k) => (p[j][k] - 2 * q[j][k] + r[j][k]) / (h / 1000) ** 2), m = Math.hypot(...A); acc = Math.max(acc, m);
      if (prev[j]) { const g = Math.hypot(A[0] - prev[j][0], A[1] - prev[j][1], A[2] - prev[j][2]); if (g > jump) { jump = g; where = `${j}@${t.toFixed(0)}`; } } prev[j] = A; } }
  return { acc, jump, where };
}

describe('counter replay', () => {
  for (const stance of ['orthodox', 'southpaw'] as const) for (const name of SCENARIOS) it(`${name} (${stance}): lands in the opening, from a punch that really reaches`, () => {
    const s = scenario(name, stance), d = planDuel(s, 'mistake'), c = d.contacts[0];
    expect(d.timing.inWindow).toBe(true);
    expect(c.t).toBeGreaterThanOrEqual(s.openFromMs); expect(c.t).toBeLessThanOrEqual(s.openToMs);
    expect(miss(d, c)).toBeLessThan(0.11);
    expect(d.pull(c.t, c)).toBeGreaterThan(0.95);
  });
  for (const name of ['droppedCross', 'droppedJab', 'slowHook']) for (const mode of ['mistake', 'fixed'] as const) it(`${name} (${mode}): no jolt anywhere, for five different attempts`, () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const d = planDuel(scenario(name, 'orthodox', { seed }), mode);
      for (const [who, f] of [['user', d.user], ['opponent', d.opponent]] as const) {
        const r = rough(f, d.t0 + 20, d.t1 - 20);
        expect(r.acc, `${who} seed ${seed} ${r.where}`).toBeLessThan(420); // a real fist brakes at 200 to 400
        expect(r.jump, `${who} seed ${seed} ${r.where}`).toBeLessThan(90);
      }
    }
  });
  it('the glove arrives fast and does not wait at the target', () => {
    for (const name of ['droppedCross', 'droppedJab', 'slowHook']) for (const seed of [1, 2, 3, 4, 5]) {
      const d = planDuel(scenario(name, 'orthodox', { seed }), 'mistake'), c = d.contacts[0], at = (t: number) => fist(d.opponent(t), c.left);
      expect(d3(at(c.t - 60), at(c.t)), `${name} ${seed}`).toBeGreaterThan(0.13);
      expect(d3(at(c.t - 25), at(c.t - 5)) / 0.02, `${name} ${seed}`).toBeGreaterThan(2.5);
    }
  });
  it('the picture does what the caption says', () => {
    const seen: Record<string, number> = {}, clip = scenario('droppedCross').clip, faults: Partial<CounterInput>[] = [
      { fault: 'handLate', base: 'cross', hand: 'rear' }, { fault: 'handLate', base: 'leadHook', hand: 'lead' }, { fault: 'otherHandDown', base: 'jab', hand: 'rear' }, { fault: 'guardDown' }, { fault: 'chinUp', base: 'jab' }, { fault: 'headDown' }, { fault: 'hit', attack: 'leadHook' }, { fault: 'feint', move: 'slipLeft' }];
    for (const f of faults) for (const open of [140, 330, 480, 700]) for (const seed of [11, 222, 3333]) for (const seenBefore of [0, 5]) {
      const st = counterStory({ stance: 'orthodox', openFrom: 1000, openTo: 1000 + open, hitAt: 900, style: 'counterpuncher', seed, seenBefore, ...f } as CounterInput); if (!st) continue;
      const d = planDuel({ ...st.script, clip }, 'mistake'), c = d.contacts[0], tag = `${f.fault} ${open} ${seed} ${st.result} read ${st.read}`; seen[st.result + (st.read ? '+read' : '')] = 1;
      if (st.result === 'noticed') { expect(d.contacts.length, tag).toBe(0); d.opponent(d.focus.t); continue; }
      if (st.result === 'late') { expect(c.t, tag).toBeGreaterThan(open); expect(c.glove, tag).not.toBeNull(); } else { expect(c.glove, tag).toBeNull(); expect(c.t, tag).toBeLessThanOrEqual(open); expect(c.t, tag).toBeGreaterThanOrEqual(0); }
      const x = planDuel({ ...st.fixedScript, clip }, 'fixed').contacts[0];
      if (f.fault === 'feint') { expect(x, tag).toBeUndefined(); continue; } // you don't bite, so he has nothing to throw at
      expect(x.glove, tag).not.toBeNull();
    }
    expect(Object.keys(seen).sort()).toEqual(['clean', 'clean+read', 'late', 'noticed', 'partial']);
  }, 30000);
  it('the hit moves the head and does not stick', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const d = planDuel(scenario('droppedCross', 'orthodox', { seed }), 'mistake'), c = d.contacts[0], yaw = (t: number) => { const p = d.user(t); return Math.atan2(p[0].x - (p[7].x + p[8].x) / 2, -(p[0].z - (p[7].z + p[8].z) / 2)) * 57.3; };
      let most = 0; for (let t = c.t; t < c.t + 250; t += 8) most = Math.max(most, Math.abs(yaw(t) - yaw(c.t - 40)));
      expect(most, `${seed}`).toBeGreaterThan(24); expect(most, `${seed}`).toBeLessThan(60);
      expect(d.pull(c.t + 45, c), `${seed}`).toBeLessThan(0.3);
      for (let t = c.t - 60; t < c.t + 260; t += 16) expect(d3(fist(d.opponent(t), c.left), fist(d.opponent(t + 16), c.left)), `${seed} ${t - c.t}`).toBeGreaterThan(0.002); // never held still
    }
  });
  it('a shot to the body falls short once the stance is right', () => {
    const d = planDuel(scenario('square'), 'fixed'), c = d.contacts[0]; expect(c.safe).toBe(true); expect(c.power).toBe(0); expect(c.miss.z).toBeLessThan(-0.08);
  });
  it('is the same attempt for the same seed and a different one for another', () => {
    const at = (seed: number) => planDuel(scenario('droppedCross', 'orthodox', { seed }), 'mistake'), a = at(3), b = at(3), c = at(4);
    expect(d3(a.opponent(100)[0], b.opponent(100)[0])).toBe(0);
    expect(d3(a.opponent(100)[15], c.opponent(100)[15])).toBeGreaterThan(0.005);
  });
  it('keeps the timing and the mistake of the recording', () => {
    const s = scenario('droppedCross'), d = planDuel(s, 'mistake'), low = (p: Pose) => p[16].y - p[0].y;
    expect(low(d.user(500))).toBeGreaterThan(0.3); // the hand is down in the opening
    let best = -9, at = 0; for (let t = -300; t < 300; t += 8) { const p = d.user(t), e = -(p[16].z); if (e > best) { best = e; at = t; } }
    expect(Math.abs(at - 30)).toBeLessThan(60); // longest while the recording holds it (0 to 60)
    const f = planDuel(s, 'fixed'); expect(low(f.user(f.contacts[0].t))).toBeLessThan(0.2); expect(f.contacts[0].glove).toBe('r');
  });
  it('does not cheat when the opening is too short', () => {
    const s: CounterScript = scenario('droppedCross', 'orthodox', { openFromMs: 170, openToMs: 250 }), t = planTiming(s);
    expect(t.inWindow).toBe(false); expect(t.lateByMs).toBeGreaterThan(0);
    const r = planTiming(scenario('droppedCross', 'orthodox', { openFromMs: 260, openToMs: 480 })); expect(r.inWindow).toBe(true); expect(r.read).toBe(true);
  });
  it('slips to the outside of the punch', () => {
    const s = scenario('droppedJab'), d = planDuel(s, 'mistake'); // jab from the user's left: outside is the opponent's right (-x)
    expect(d.opponent(0)[0].x - d.opponent(d.t0 + 100)[0].x).toBeLessThan(-0.08);
  });
  it('feet do not slide between steps', () => {
    const d = planDuel(scenario('droppedJab'), 'mistake'); let slide = 0;
    for (let t = d.t0; t < d.t1 - 10; t += 8) { const a = d.opponent(t), b = d.opponent(t + 8); for (const j of [31, 32]) if (a[j].y > 0.917 && b[j].y > 0.917) {
      const ball = (p: Pose) => { const h = p[j - 2], x = p[j].x - h.x, z = p[j].z - h.z, l = Math.hypot(x, z); return [p[j].x - (x / l) * 0.045, p[j].z - (z / l) * 0.045]; }, u = ball(a), w = ball(b); // turning on the ball is fine, travelling is not
      slide = Math.max(slide, Math.hypot(u[0] - w[0], u[1] - w[1]) / 0.008);
    } }
    expect(slide).toBeLessThan(0.3);
  });
});

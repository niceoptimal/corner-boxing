// What a recorded mistake is, and which ones are kept. Pure: no DOM, no storage.
//
// One thing that went wrong = one moment. The same event often shows up more than once (the hand is
// down, so the punch is flawed AND the guard alarm goes off), so ReviewLog merges those first.
import type { ExerciseId } from '../../engine/repCounters';
import type { HandRole, HeadMoveType, PunchBase, PunchEvent, Stance } from '../../engine/types';
import type { AttackKind, TellKind } from '../../engine/padBot';
import { SampleLog } from './samples';

export type MistakeKind =
  // punching
  | 'otherHandDropped' | 'slowReturn' | 'noReturn' | 'noRotation' | 'chinUp'
  // answering calls
  | 'wrongPunch' | 'wrongLevel' | 'wrongHand' | 'missed'
  // defence
  | 'tagged' | 'wrongDodge' | 'feint'
  // standing in your guard
  | 'guardDrop' | 'stanceNarrow' | 'stanceWide' | 'leadFoot' | 'headDown'
  // conditioning
  | 'shallow' | 'hipsSag' | 'hipsHigh' | 'leanForward' | 'kneesIn' | 'armsNotOverhead' | 'feetNotWide' | 'noJump';

export interface Measures {
  /** hand back at the chin after this long / allowed */
  returnMs?: number; returnMax?: number;
  /** shoulder turn during the punch / least that counts */
  turnDeg?: number; turnMin?: number;
  /** how far the hand was from the chin / furthest that still counts as guard */
  handCm?: number; handMax?: number;
  /** how long the guard was down */
  downMs?: number;
  /** how much of the way off the line the head got, 0..100 */
  offLine?: number;
  /** joint angle at the deepest point / needed */
  angleDeg?: number; angleMax?: number;
  /** hips off the shoulder-ankle line in % of its length / allowed */
  hipPct?: number; hipMax?: number;
  /** feet width in shoulder widths, knees in ankle widths */
  ratio?: number; ratioLimit?: number;
  /** the head is too high / too low beyond this (metres, nose against ears / shoulders) */
  chinLim?: number; headLim?: number;
}

export type WrongCall = 'otherPunch' | 'noPunch' | 'fine';

export interface Moment {
  id?: number;
  sessionId?: number;
  /** when it happened (epoch ms) */
  at: number;
  /** which part of the session */
  block: string;
  round?: number;
  kind: MistakeKind;
  /** other things wrong with the same punch */
  also?: MistakeKind[];
  stance: Stance;
  hand?: HandRole;
  base?: PunchBase;
  exercise?: ExerciseId;
  /** what was called and what was thrown, as the app writes it ("1-2-3", "jab") */
  called?: string; thrown?: string;
  attack?: AttackKind; tell?: TellKind; move?: HeadMoveType;
  m: Measures;
  /** 0..1: how well the camera saw it */
  confidence: number;
  /** the detector's own numbers, so a wrong call can be studied later */
  features?: number[];
  /** what the general model made of the punch: [none, straight, hook, uppercut] */
  model?: number[];
  clip: Int16Array | null;
  /** when it goes wrong, ms into the clip */
  badFrom: number; badTo: number;
  /** when the punch landed, ms into the clip */
  hit?: number;
  /** links to the filmed video, if there is one: recording key and where the clip starts in it */
  recKey?: string; recMs?: number;
  /** the how-manieth this session (1 = first), counted when it happened */
  nth?: number;
  /** how often this happened in the session (only the clearest examples are kept) and in which rounds */
  total?: number; rounds?: Record<string, number>;
  /** 1 = the user said it wasn't a mistake. Kept, hidden, as a label for tuning detection. */
  dismissed?: 1;
  /** what they said was wrong about it: the app misread the punch, saw one that wasn't there, or judged it wrongly */
  why?: WrongCall;
  /** the punch it really was */
  really?: PunchBase;
}

/** Below this the moment is shown as "not certain". */
export const SURE = 0.7;
/** "Missed" only means no punch was seen in time. It can always be the camera. */
/** 'wrongPunch' never is: the right hand came, and the camera may just have read it as another punch. */
export const isSure = (m: Moment) => m.kind !== 'missed' && m.kind !== 'wrongPunch' && m.confidence >= SURE;

/** One card in the review: the same mistake with the same hand (or in the same exercise). */
export const groupKey = (m: Pick<Moment, 'kind' | 'hand' | 'exercise'>) => {
  switch (m.kind) {
    case 'otherHandDropped': case 'slowReturn': case 'noReturn': case 'guardDrop': return `${m.kind}:${m.hand ?? ''}`;
    default: return m.exercise ? `${m.kind}:${m.exercise}` : m.kind;
  }
};

/** What a runner reports. Times are on the tracker's clock (performance.now). */
export interface Mistake {
  kind: MistakeKind;
  /** when it goes wrong, and until when */
  t: number; until?: number;
  /** when the punch landed */
  hitT?: number;
  round?: number;
  hand?: HandRole; base?: PunchBase; exercise?: ExerciseId;
  called?: string; thrown?: string;
  attack?: AttackKind; tell?: TellKind; move?: HeadMoveType;
  m?: Measures;
  confidence?: number;
  features?: number[];
  also?: MistakeKind[];
  /** same punch = same moment */
  punchId?: number;
  /** the called combo this belongs to: can be taken back as a whole, and counts one miss at most */
  combo?: object;
  /** seconds of movement to show before it (default 1.5) */
  lead?: number;
}

/** A judged punch as a mistake, with everything that was measured. */
export function punchMistake(ev: PunchEvent, lim: { returnMax: number; turnMin: number; handMaxCm?: number }, o: Pick<Mistake, 'round' | 'called'> = {}): Mistake | null {
  const code = ev.verdict.code;
  if (ev.verdict.status !== 'flawed' || ev.base === 'unclear') return null;
  if (code !== 'otherHandDropped' && code !== 'slowReturn' && code !== 'noReturn' && code !== 'noRotation' && code !== 'chinUp') return null;
  const m: Measures = {};
  if (ev.guardReturnMs !== null) m.returnMs = Math.round(ev.guardReturnMs);
  m.returnMax = Math.round(lim.returnMax);
  if (ev.shoulderTurnDeg !== null) { m.turnDeg = Math.round(ev.shoulderTurnDeg); m.turnMin = lim.turnMin; }
  if (lim.handMaxCm) m.handMax = Math.round(lim.handMaxCm);
  const p = ev.tPeak;
  const [t, until] = code === 'slowReturn' ? [p + lim.returnMax, p + (ev.guardReturnMs ?? lim.returnMax)]
    : code === 'noReturn' ? [p + lim.returnMax, Math.max(ev.tEnd, p + lim.returnMax + 200)]
      : [p - 120, p + 200];
  return {
    kind: code, t, until, hitT: p, hand: code === 'otherHandDropped' ? (ev.hand === 'lead' ? 'rear' : 'lead') : ev.hand, base: ev.base,
    thrown: ev.base, m, confidence: ev.confidence, features: ev.features, punchId: ev.id, lead: Math.max(1, Math.min(2.6, (t - ev.tStart) / 1000 + 0.9)), ...o,
  };
}

const HAND_DOWN: MistakeKind[] = ['otherHandDropped', 'slowReturn', 'noReturn'];
/** A guard alarm this close to a punch whose hand was down is the same event. */
const SAME_EVENT_MS = 1500;
/** Lasting faults are reported again and again while they last. */
const REPEAT_MS = 2500;
const LASTING: MistakeKind[] = ['guardDrop', 'stanceNarrow', 'stanceWide', 'leadFoot', 'headDown', 'hipsSag', 'hipsHigh'];
/** If one punch is wrong in two ways, this decides which one it is filed under. */
const FIRST: MistakeKind[] = ['wrongHand', 'wrongPunch', 'wrongLevel'];

export const PER_GROUP = 6;
export const PER_SESSION = 36;

/** Is `a` the better example to keep? Clear to see first, then how far off it was. */
function exampleScore(m: Moment): number {
  const r = m.m;
  const over = (v?: number, lim?: number) => (v === undefined || !lim ? 0 : Math.min(1, Math.abs(v - lim) / lim));
  return m.confidence * 2 + (m.clip ? 1 : 0) + over(r.returnMs, r.returnMax) + over(r.handCm, r.handMax) + over(r.angleDeg, r.angleMax) + over(r.hipPct, r.hipMax) + (r.offLine !== undefined ? 1 - r.offLine / 100 : 0);
}

/** Keep the clearest examples, but spread over the rounds: the third one from round 1 goes before the only one from round 4. */
export function trim(all: Moment[], perGroup = PER_GROUP, perSession = PER_SESSION): Moment[] {
  const groups = new Map<string, Moment[]>();
  for (const m of all) { const k = groupKey(m); groups.get(k)?.push(m) ?? groups.set(k, [m]); }
  const drop = (g: Moment[]) => {
    const inRound = (m: Moment) => g.filter((x) => x.round === m.round && x.block === m.block).length;
    let worst = g[0], ws = Infinity;
    for (const m of g) { const s = exampleScore(m) - (inRound(m) - 1) * 1.5; if (s < ws) { ws = s; worst = m; } }
    g.splice(g.indexOf(worst), 1);
  };
  for (const g of groups.values()) while (g.length > perGroup) drop(g);
  const size = () => [...groups.values()].reduce((n, g) => n + g.length, 0);
  while (size() > perSession) drop([...groups.values()].reduce((a, b) => (b.length > a.length ? b : a)));
  return [...groups.values()].flat().sort((a, b) => a.at - b.at);
}

interface Pending extends Mistake { finish: (x: Mistake) => Moment | null; readyAt: number }

/** How often one mistake happened in one round, and how often that was clearly seen. */
export interface RoundCount { key: string; kind: MistakeKind; hand?: HandRole; n: number; sure: number }

/** Everything that went wrong in one session. */
export class ReviewLog {
  private pending: Pending[] = [];
  private recent: { kind: MistakeKind; hand?: HandRole; t: number }[] = [];
  private kept: Moment[] = [];
  private tally = new Map<string, { n: number; rounds: Record<string, number> }>();
  private perRound = new Map<string, RoundCount>();
  /** anything else that belongs to the session, e.g. its corner man */
  readonly extra: Record<string, unknown> = {};
  /** a typical punch of each kind, for "You then and now" */
  readonly samples = new SampleLog();
  private combosMissed = new WeakSet<object>();
  /** set once the session is stored; resolves to whether the moments could be stored too */
  saved: Promise<boolean> | null = null;

  /** Returns false if this is something already reported. `finish` turns it into a moment later, once the second after it has been seen. */
  add(x: Mistake, finish: Pending['finish'], readyAt: number): boolean {
    if (x.punchId !== undefined) {
      const same = this.pending.find((p) => p.punchId === x.punchId && p.finish === finish);
      if (same) {
        if (same.kind === x.kind) return false;
        // file it under the more basic mistake, remember the other
        const swap = FIRST.includes(x.kind) && !FIRST.includes(same.kind);
        const other = swap ? same.kind : x.kind;
        const m = { ...same.m, ...x.m }, also = same.also ?? [];
        if (swap) Object.assign(same, { ...x, hand: x.hand ?? same.hand });
        same.m = m;
        same.also = [...also, other];
        same.readyAt = Math.max(same.readyAt, readyAt);
        return false;
      }
    }
    if (x.kind === 'missed' && x.combo) {
      if (this.combosMissed.has(x.combo)) return false; // the ones after it follow from the first
      this.combosMissed.add(x.combo);
    }
    if (LASTING.includes(x.kind) && this.recent.some((r) => r.kind === x.kind && Math.abs(r.t - x.t) < REPEAT_MS)) return false;
    if (x.kind === 'guardDrop' && this.recent.some((r) => HAND_DOWN.includes(r.kind) && Math.abs(r.t - x.t) < SAME_EVENT_MS)) return false;
    if (HAND_DOWN.includes(x.kind)) {
      // the punch says more than the alarm did
      this.pending = this.pending.filter((p) => !(p.kind === 'guardDrop' && Math.abs(p.t - x.t) < SAME_EVENT_MS));
    }
    this.recent.push({ kind: x.kind, hand: x.hand, t: x.t });
    if (this.recent.length > 12) this.recent.shift();
    this.pending.push({ ...x, finish, readyAt });
    return true;
  }

  /** Nobody was punching, or the call was cancelled: those weren't mistakes. */
  takeBack(combo: object) { this.pending = this.pending.filter((p) => p.combo !== combo); }

  /** Call on every frame: finishes what has been waiting long enough. */
  tick(now: number) {
    if (!this.pending.length) return;
    for (let i = 0; i < this.pending.length;) {
      if (now < this.pending[i].readyAt) i++; else this.keep(this.pending.splice(i, 1)[0]);
    }
  }
  /** The camera is closing, or the session is being saved: finish with what there is. */
  flush() { const all = this.pending; this.pending = []; for (const p of all) this.keep(p); }

  private keep(p: Pending) {
    const m = p.finish(p);
    if (!m) return;
    const k = groupKey(m);
    const t = this.tally.get(k) ?? { n: 0, rounds: {} };
    m.nth = ++t.n;
    const r = m.round === undefined ? '' : `${m.block}|${m.round}`;
    if (r) {
      t.rounds[r] = (t.rounds[r] ?? 0) + 1;
      const c = this.perRound.get(`${r}|${k}`) ?? { key: k, kind: m.kind, hand: m.hand, n: 0, sure: 0 };
      c.n++; if (isSure(m)) c.sure++;
      this.perRound.set(`${r}|${k}`, c);
    }
    this.tally.set(k, t);
    this.kept.push(m);
    if (this.kept.length > PER_SESSION * 1.5) this.kept = trim(this.kept);
  }

  /** The moments worth keeping, each knowing how often it happened. */
  list(): Moment[] {
    this.kept = trim(this.kept);
    for (const m of this.kept) { const t = this.tally.get(groupKey(m)); if (t) { m.total = t.n; m.rounds = t.rounds; } }
    return this.kept;
  }
  /** The mistakes of one round, including those still being watched. */
  roundCounts(block: string, round: number): RoundCount[] {
    const out = new Map<string, RoundCount>();
    for (const [k, c] of this.perRound) if (k.startsWith(`${block}|${round}|`)) out.set(c.key, { ...c });
    for (const p of this.pending) {
      if (p.round !== round) continue;
      const key = groupKey(p), c = out.get(key) ?? { key, kind: p.kind, hand: p.hand, n: 0, sure: 0 };
      c.n++; if (p.kind !== 'missed' && (p.confidence ?? 0.8) >= SURE) c.sure++;
      out.set(key, c);
    }
    return [...out.values()];
  }
  get size() { return this.kept.length + this.pending.length; }
  /** how many mistakes have been finished so far, kept or not */
  get happened() { let n = 0; for (const t of this.tally.values()) n += t.n; return n; }
  /** Carry on from a list saved earlier. */
  restore(list: Moment[]) {
    this.kept = list.map((m) => ({ ...m }));
    for (const m of this.kept) this.tally.set(groupKey(m), { n: m.total ?? 1, rounds: m.rounds ?? {} });
  }
}

// A session is known by its metrics object, which every kind of session already carries from its
// first frame to the place where it is saved. So nothing else has to be passed around.
const logs = new WeakMap<object, ReviewLog>();
export function reviewLog(metrics: object): ReviewLog {
  let l = logs.get(metrics);
  if (!l) logs.set(metrics, (l = new ReviewLog()));
  return l;
}
export const existingLog = (metrics: object) => logs.get(metrics) ?? null;

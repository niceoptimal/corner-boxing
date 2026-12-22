// Who keeps the self-learning model (engine/personalModel) while you train: one per stance, loaded
// when the first camera screen of a session opens, shared by all its parts, and saved when the
// last one is gone, when you quit early, or when the app goes to the background.
import { getKV, setKV } from '../data/db';
import type { BotCombo } from '../engine/padBot';
import { PersonalModel, type PersonalState, type PersonalStatus } from '../engine/personalModel';
import { handName } from '../engine/punchDetector';
import type { HandRole, PunchBase, PunchEvent, Stance } from '../engine/types';

/** "That was another punch", told in the review. Waits here until a session takes it in. */
export interface Fix { /** the moment it's about */ at: number; hand: HandRole; base: PunchBase; features: number[]; model: number[] }
export interface PersonalRecord {
  state: PersonalState | null;
  fixes: Fix[];
  /** why the last session was read the general way, if it was */
  off?: Exclude<PersonalStatus['reason'], 'ok'>;
}
const MAX_FIXES = 60;
export const personalKey = (s: Stance) => `personal:${s}`;

const nums = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
async function read(s: Stance): Promise<PersonalRecord> {
  const r = await getKV<Partial<PersonalRecord> | null>(personalKey(s), null).catch(() => null);
  const fixes = Array.isArray(r?.fixes) ? r.fixes.filter((f) => f && nums(f.features, 11) && nums(f.model, 4) && typeof f.base === 'string') : [];
  return { state: r?.state ?? null, fixes, ...(r?.off ? { off: r.off } : {}) };
}

// Reads and writes one after the other, so a session can't start from what the last one is still saving.
let io: Promise<unknown> = Promise.resolve();
const queue = <T,>(f: () => Promise<T>): Promise<T> => { const p = io.then(f, f); io = p.catch(() => {}); return p; };

interface Open { stance: Stance; refs: number; ready: Promise<PersonalModel>; /** counted as a session already */ counted?: boolean; timer: ReturnType<typeof setTimeout> | undefined }
let open: Open | null = null;
/** long enough to get from one camera screen to the next */
const CLOSE_MS = 500;

/** Learn from this session and keep it. Corrections only leave the waiting list once they really went in. */
function store(o: Open): Promise<void> {
  return queue(async () => {
    const pm = await o.ready, rec = await read(o.stance);
    for (const f of rec.fixes) pm.label({ hand: f.hand, features: f.features, model: f.model } as unknown as PunchEvent, f.base, 'correction');
    pm.endRound();
    const { reason } = pm.status;
    const state = pm.endSession({ again: o.counted });
    if (pm.kept) o.counted = true;
    await setKV(personalKey(o.stance), { state, fixes: pm.kept ? [] : rec.fixes, ...(reason === 'ok' ? {} : { off: reason }) } satisfies PersonalRecord);
  }).catch((e) => console.warn('style not saved', e));
}

function close(o: Open): Promise<void> {
  clearTimeout(o.timer);
  if (open === o) open = null;
  return store(o);
}

let watching = false;
function watch() {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  // iOS may never bring the app back, so this has to be as good as the end.
  document.addEventListener('visibilitychange', () => { if (document.hidden && open) store(open); });
  addEventListener('pagehide', () => { if (open) store(open); });
}

/** Use the model for as long as something is on. `on` = the setting; off means nothing is read, learned or saved. */
export function holdPersonal(stance: Stance, on: boolean): { ready: Promise<PersonalModel | null>; release: () => void } {
  if (!on) return { ready: Promise.resolve(null), release: () => {} };
  watch();
  if (open && open.stance !== stance) close(open);
  open ??= { stance, refs: 0, timer: undefined, ready: queue(async () => PersonalModel.load((await read(stance)).state, stance)) };
  const o = open;
  o.refs++;
  clearTimeout(o.timer);
  let held = true;
  return {
    ready: o.ready,
    release: () => {
      if (!held) return;
      held = false;
      if (--o.refs > 0) { o.ready.then((pm) => pm.endRound()); return; } // between two parts of a workout: nobody is moving
      o.timer = setTimeout(() => close(o), CLOSE_MS);
    },
  };
}

/** A pad combo is over: what was called and when it was due. Dodges aren't punches. */
export function teachCombo(pm: Pick<PersonalModel, 'called'> | null, b: Pick<BotCombo, 'cues'>) {
  if (pm) for (const c of b.cues) if (c.kind === 'mitt') pm.called(c.token.base, c.at);
}

export const addFix = (s: Stance, f: Fix) => queue(async () => {
  const r = await read(s);
  await setKV(personalKey(s), { ...r, fixes: [...r.fixes.filter((x) => x.at !== f.at), f].slice(-MAX_FIXES) });
});
export const dropFix = (s: Stance, at: number) => queue(async () => {
  const r = await read(s);
  if (r.fixes.some((x) => x.at === at)) await setKV(personalKey(s), { ...r, fixes: r.fixes.filter((x) => x.at !== at) });
});
export const loadPersonal = (s: Stance) => queue(async () => { const r = await read(s); return { status: PersonalModel.load(r.state, s).status, off: r.off ?? null, waiting: r.fixes.length }; });
/** Forget it, for both stances. */
export const resetPersonal = () => {
  open?.ready.then((pm) => pm.reset());
  return queue(async () => { for (const s of ['orthodox', 'southpaw'] as const) await setKV(personalKey(s), { state: null, fixes: [] }); });
};

/** One plain line for Settings. */
export function styleLine(on: boolean, stance: Stance, x: Awaited<ReturnType<typeof loadPersonal>> | null): string {
  if (!on) return 'Off. Your punches are read the same way as everyone’s.';
  if (!x) return 'Checking…';
  const { status: s } = x, n = s.examples;
  const from = `${n} known ${n === 1 ? 'punch' : 'punches'} from ${s.sessions} ${s.sessions === 1 ? 'session' : 'sessions'}`;
  const last = x.off ? ' Last time you looked different from usual, so the general recognition was used.' : '';
  if (!n) return `Nothing learned yet. It learns from calibration, the test round, the tracking check and pads.${last}`;
  if (!s.learned.length) return `${from}. No change so far: the general recognition is used as it is.${last}`;
  return `${from}. Adjusted for ${s.learned.length > 1 ? 'both hands' : `your ${handName(s.learned[0], stance)} hand`}.${last}`;
}

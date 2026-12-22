// Everything the menus show about the user, loaded once and kept in memory. Screens subscribe;
// any write to coach data refreshes it. Loaded before the first paint, so Home never jumps.
import { useSyncExternalStore } from 'react';
import type { Difficulty } from '../engine/adaptive';
import { normalizeCamp, type Camp } from '../engine/fightCamp';
import { emptySkillModel, type SkillModel, type WeakPoint } from '../engine/skillModel';
import { dataVersion, db, getKV, onDataChange, type SessionRecord } from './db';
import { isObj, normalizeSession, START_LEVEL } from './normalize';
import { loadDifficulty, loadSkills, loadWeakHistory, loadWeakPoints, type WeakHistory } from './progress';

export type LessonProgress = Record<string, { passed: boolean; date: number }>;
export interface PlacementInfo { level: number; skipTracks: string[]; date: number; summary: string }

export interface CoachData {
  loaded: boolean;
  /** true if the database could not be read */
  failed: boolean;
  difficulty: Difficulty; skills: SkillModel; weak: WeakPoint[]; weakHistory: WeakHistory;
  /** oldest first */
  sessions: SessionRecord[];
  lessons: LessonProgress; placement: PlacementInfo | null;
  /** locked lesson tracks the user chose to open anyway */
  openedTracks: string[];
  lastCheck: { score: number; date: number } | null;
  camp: Camp | null;
}

let data: CoachData = { loaded: false, failed: false, difficulty: { level: START_LEVEL }, skills: emptySkillModel(), weak: [], weakHistory: {}, sessions: [], lessons: {}, placement: null, openedTracks: [], lastCheck: null, camp: null };
let loadedVersion = -1;
let running: Promise<void> | null = null;
const subs = new Set<() => void>();

async function read() {
  while (loadedVersion !== dataVersion()) {
    const v = dataVersion();
    try {
      const [difficulty, skills, weak, weakHistory, raw, lessons, placement, opened, lastCheck, camp] = await Promise.all([
        loadDifficulty(), loadSkills(), loadWeakPoints(), loadWeakHistory(), db.sessions.orderBy('date').toArray(),
        getKV<LessonProgress>('lessons', {}), getKV<PlacementInfo | null>('placement', null), getKV<string[]>('openedTracks', []), getKV<CoachData['lastCheck']>('lastCheck', null), getKV<unknown>('camp', null),
      ]);
      data = {
        loaded: true, failed: false, difficulty, skills, weak, weakHistory,
        sessions: raw.map(normalizeSession).filter((s): s is SessionRecord => s !== null),
        lessons: isObj(lessons) ? lessons : {},
        placement: isObj(placement) ? { ...placement, skipTracks: Array.isArray(placement.skipTracks) ? placement.skipTracks : [] } as PlacementInfo : null,
        openedTracks: Array.isArray(opened) ? opened : [], lastCheck: isObj(lastCheck) ? lastCheck : null, camp: normalizeCamp(camp),
      };
    } catch (e) { console.error(e); data = { ...data, loaded: true, failed: true }; }
    loadedVersion = v;
  }
  for (const f of subs) f();
}

export function loadCoachData(): Promise<void> {
  if (!running) running = read().finally(() => { running = null; });
  return running;
}

// Several writes in a row (end of a session) become one refresh.
let timer: ReturnType<typeof setTimeout> | undefined;
onDataChange(() => { clearTimeout(timer); timer = setTimeout(loadCoachData, 30); });

const subscribe = (f: () => void) => { subs.add(f); if (loadedVersion !== dataVersion()) loadCoachData(); return () => { subs.delete(f); }; };
export const useCoachData = (): CoachData => useSyncExternalStore(subscribe, () => data);

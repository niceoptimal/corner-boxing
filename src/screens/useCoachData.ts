import { useEffect, useState } from 'react';
import type { Difficulty } from '../engine/adaptive';
import type { SkillModel, WeakPoint } from '../engine/skillModel';
import { emptySkillModel } from '../engine/skillModel';
import { db, type SessionRecord } from '../data/db';
import { loadDifficulty, loadSkills, loadWeakHistory, loadWeakPoints, type WeakHistory } from '../data/progress';

export interface CoachData { loaded: boolean; difficulty: Difficulty; skills: SkillModel; weak: WeakPoint[]; weakHistory: WeakHistory; sessions: SessionRecord[] }

export function useCoachData(deps: unknown[] = []): CoachData {
  const [d, setD] = useState<CoachData>({ loaded: false, difficulty: { level: 5 }, skills: emptySkillModel(), weak: [], weakHistory: {}, sessions: [] });
  useEffect(() => {
    let alive = true;
    (async () => {
      const [difficulty, skills, weak, weakHistory, sessions] = await Promise.all([loadDifficulty(), loadSkills(), loadWeakPoints(), loadWeakHistory(), db.sessions.orderBy('date').toArray()]);
      if (alive) setD({ loaded: true, difficulty, skills, weak, weakHistory, sessions });
    })().catch(() => setD((x) => ({ ...x, loaded: true })));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return d;
}

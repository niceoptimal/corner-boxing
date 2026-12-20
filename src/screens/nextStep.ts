// What to suggest next: the lesson to continue with, and which tracks are open. Pure and tested.
import { TRACKS, type Lesson, type Track } from '../content/lessons';
import type { LessonProgress, PlacementInfo } from '../data/coachData';

export function trackState(t: Track, prog: LessonProgress, placement: PlacementInfo | null) {
  const passed = t.lessons.filter((l) => prog[l.id]?.passed).length;
  return { passed, skipped: !!placement?.skipTracks.includes(t.id), complete: passed === t.lessons.length };
}

export const halfOf = (t: Track) => Math.ceil(t.lessons.length / 2);

export function isUnlocked(t: Track, prog: LessonProgress, placement: PlacementInfo | null, opened: string[] = []) {
  if (!t.requires || opened.includes(t.id)) return true;
  const req = TRACKS.find((x) => x.id === t.requires);
  if (!req) return true;
  const s = trackState(req, prog, placement);
  return s.skipped || s.passed >= halfOf(req);
}

/** Continue the track passed in most recently; otherwise the first open lesson in curriculum order. */
export function nextLesson(prog: LessonProgress, placement: PlacementInfo | null, opened: string[] = []): { track: Track; lesson: Lesson } | null {
  const open = TRACKS.filter((t) => isUnlocked(t, prog, placement, opened));
  const latest = (t: Track) => Math.max(0, ...t.lessons.map((l) => (prog[l.id]?.passed ? prog[l.id].date : 0)));
  const started = open.filter((t) => { const s = trackState(t, prog, placement); return s.passed > 0 && !s.complete; }).sort((a, b) => latest(b) - latest(a));
  for (const t of [...started, ...open.filter((x) => !trackState(x, prog, placement).skipped), ...open]) {
    const lesson = t.lessons.find((l) => !prog[l.id]?.passed);
    if (lesson) return { track: t, lesson };
  }
  return null;
}

/** The lesson after this one in the same track, or the first of the next open track. */
export function lessonAfter(id: string, prog: LessonProgress, placement: PlacementInfo | null, opened: string[] = []): Lesson | null {
  const ti = TRACKS.findIndex((t) => t.lessons.some((l) => l.id === id));
  if (ti < 0) return null;
  const li = TRACKS[ti].lessons.findIndex((l) => l.id === id);
  if (TRACKS[ti].lessons[li + 1]) return TRACKS[ti].lessons[li + 1];
  return TRACKS.slice(ti + 1).find((t) => isUnlocked(t, prog, placement, opened))?.lessons[0] ?? null;
}

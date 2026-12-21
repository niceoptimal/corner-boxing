// App-wide state: settings, calibration, navigation. Loaded from IndexedDB on start.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CalibrationProfile } from '../engine/types';
import { getKV, setKV } from '../data/db';
import { loadCoachData } from '../data/coachData';
import { normalizeSettings } from '../data/normalize';
import { DEFAULT_SETTINGS, type Settings } from '../data/settings';
import { voice } from '../lib/speech';
import { sfxSettings } from '../lib/sfx';

export type Route =
  | { name: 'home' }
  | { name: 'onboarding' }
  | { name: 'calibrate' }
  | { name: 'today' }
  | { name: 'camp' }
  | { name: 'pads' }
  | { name: 'shadow' }
  | { name: 'timer' }
  | { name: 'lessons' }
  | { name: 'lesson'; id: string }
  | { name: 'conditioning' }
  | { name: 'progress' }
  | { name: 'recordings' }
  | { name: 'settings' }
  | { name: 'numbers' }
  | { name: 'trackcheck' }
  | { name: 'testround' };

/** One screen on the stack. Screens below the top stay mounted, so they keep their scroll and state. */
export interface Entry { key: number; route: Route }

interface Store {
  ready: boolean;
  settings: Settings;
  updateSettings: (p: Partial<Settings>) => void;
  calib: CalibrationProfile | null;
  saveCalib: (c: CalibrationProfile | null) => Promise<void>;
  route: Route;
  stack: Entry[];
  go: (r: Route) => void;
  /** swap the top screen (next lesson, for example) without growing the stack */
  replace: (r: Route) => void;
  back: () => void;
  /**
   * While a session runs, the browser's back button asks `onBack` instead of throwing the session away.
   * Returns the release function.
   */
  holdBack: (onBack: () => void) => () => void;
  isHeld: () => boolean;
}

const Ctx = createContext<Store | null>(null);
let nextKey = 1;
const entry = (route: Route): Entry => ({ key: nextKey++, route });
const idOf = (r: Route) => ('id' in r ? r.id : '');

// The browser needs one history entry to "go back" from. We keep exactly one spare whenever there is
// somewhere to go back to, and re-arm it after each use, so it can never drift from our own stack.
const armHistory = () => { if (!(history.state as { corner?: number } | null)?.corner) history.pushState({ corner: 1 }, ''); };

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [calib, setCalib] = useState<CalibrationProfile | null>(null);
  const [stack, setStack] = useState<Entry[]>(() => [entry({ name: 'home' })]);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const settingsRef = useRef(settings);
  const holds = useRef<(() => void)[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [raw, cal] = await Promise.all([getKV<unknown>('settings', null), getKV<CalibrationProfile | null>('calibration', null), loadCoachData()]);
      if (!alive) return;
      const s = normalizeSettings(raw);
      settingsRef.current = s;
      setSettings(s);
      setCalib(cal);
      if (!s.onboarded) setStack([entry({ name: 'onboarding' })]);
      setReady(true);
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    voice.enabled = settings.voice && voice.available;
    voice.rate = settings.voiceRate;
    sfxSettings.enabled = settings.sfx;
  }, [settings]);

  const updateSettings = useCallback((p: Partial<Settings>) => {
    const n = { ...settingsRef.current, ...p };
    settingsRef.current = n;
    setSettings(n);
    setKV('settings', n).catch((e) => console.error('settings not saved', e));
  }, []);
  const saveCalib = useCallback(async (c: CalibrationProfile | null) => { setCalib(c); await setKV('calibration', c); }, []);

  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s[0].route.name === 'home' ? s : [entry({ name: 'home' })])), []);
  useEffect(() => {
    const onPop = () => {
      const hold = holds.current[holds.current.length - 1];
      if (hold) { armHistory(); hold(); return; }
      if (stackRef.current.length > 2) armHistory();
      if (stackRef.current.length > 1) back();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [back]);
  const go = useCallback((r: Route) => {
    if (r.name === 'home') {
      // Back to the Home that is already there, or a fresh one (end of onboarding).
      setStack((s) => (s[0].route.name === 'home' ? s.slice(0, 1) : [entry(r)]));
      return;
    }
    armHistory();
    setStack((s) => {
      const top = s[s.length - 1].route;
      // A double tap must not open the same screen twice.
      return top.name === r.name && idOf(top) === idOf(r) ? s : [...s, entry(r)];
    });
  }, []);
  const replace = useCallback((r: Route) => setStack((s) => [...s.slice(0, -1), entry(r)]), []);
  const holdBack = useCallback((onBack: () => void) => {
    holds.current.push(onBack);
    armHistory();
    return () => { holds.current = holds.current.filter((h) => h !== onBack); };
  }, []);
  const isHeld = useCallback(() => holds.current.length > 0, []);

  const value = useMemo(
    () => ({ ready, settings, updateSettings, calib, saveCalib, route: stack[stack.length - 1].route, stack, go, replace, back, holdBack, isHeld }),
    [ready, settings, updateSettings, calib, saveCalib, stack, go, replace, back, holdBack, isHeld],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}

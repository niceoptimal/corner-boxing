// App-wide state: settings, calibration, navigation. Loaded from IndexedDB on start.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CalibrationProfile } from '../engine/types';
import { getKV, setKV } from '../data/db';
import { DEFAULT_SETTINGS, type Settings } from '../data/settings';
import { voice } from '../lib/speech';
import { sfxSettings } from '../lib/sfx';

export type Route =
  | { name: 'home' }
  | { name: 'onboarding' }
  | { name: 'calibrate' }
  | { name: 'today' }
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
  | { name: 'trackcheck' };

interface Store {
  ready: boolean;
  settings: Settings;
  updateSettings: (p: Partial<Settings>) => void;
  calib: CalibrationProfile | null;
  saveCalib: (c: CalibrationProfile | null) => Promise<void>;
  route: Route;
  go: (r: Route) => void;
  back: () => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [calib, setCalib] = useState<CalibrationProfile | null>(null);
  const [stack, setStack] = useState<Route[]>([{ name: 'home' }]);

  useEffect(() => {
    (async () => {
      const s = { ...DEFAULT_SETTINGS, ...(await getKV<Partial<Settings>>('settings', {})) };
      setSettings(s);
      setCalib(await getKV<CalibrationProfile | null>('calibration', null));
      if (!s.onboarded) setStack([{ name: 'onboarding' }]);
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    voice.enabled = settings.voice;
    voice.rate = settings.voiceRate;
    sfxSettings.enabled = settings.sfx;
  }, [settings]);

  const updateSettings = useCallback((p: Partial<Settings>) => {
    setSettings((s) => { const n = { ...s, ...p }; setKV('settings', n); return n; });
  }, []);
  const saveCalib = useCallback(async (c: CalibrationProfile | null) => { setCalib(c); await setKV('calibration', c); }, []);

  // Browser back button / iOS edge swipe in standalone mode pops our stack.
  useEffect(() => {
    const onPop = () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = useCallback((r: Route) => {
    if (r.name === 'home') { setStack([r]); return; }
    history.pushState(null, '');
    setStack((s) => [...s, r]);
  }, []);
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : [{ name: 'home' }])), []);

  const value = useMemo(
    () => ({ ready, settings, updateSettings, calib, saveCalib, route: stack[stack.length - 1], go, back }),
    [ready, settings, updateSettings, calib, saveCalib, stack, go, back],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}

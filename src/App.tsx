import { Component, useCallback, useEffect, useState, type ReactNode } from 'react';
import { hideSplash } from './lib/native';
import { StoreProvider, useStore, type Entry, type Route } from './app/store';
import { Home } from './screens/Home';
import { Demo3D, PadHolder, loadSessions } from './screens/lazy';
import { Page } from './ui/components';
import { lazyView, type LazyView } from './ui/lazyView';
import { ScreenStack } from './ui/screen';
import { Overlays, toast } from './ui/sheet';
import { recoverDraft } from './data/draft';

const loading = (title: string) => () => <Page title={title}><div className="page-loading"><span className="spinner" role="progressbar" aria-label="Loading" /></div></Page>;
const plain = () => <div className="overlay-screen solid"><span className="spinner" role="progressbar" aria-label="Loading" /></div>;

// Home is in the first download; every other screen is its own chunk, fetched while Home is idle.
const SCREENS: Record<Exclude<Route['name'], 'home'>, LazyView<{ id: string }>> = {
  onboarding: lazyView(() => import('./screens/Onboarding').then((m) => m.Onboarding), plain),
  calibrate: lazyView(() => import('./screens/Calibrate').then((m) => m.Calibrate), plain),
  today: lazyView(() => import('./screens/Today').then((m) => m.Today), loading('Today’s workout')),
  camp: lazyView(() => import('./screens/Camp').then((m) => m.Camp), loading('Fight camp')),
  pads: lazyView(() => import('./screens/Pads').then((m) => m.Pads), loading('Virtual pads')),
  shadow: lazyView(() => import('./screens/Shadow').then((m) => m.Shadow), loading('Shadowboxing')),
  timer: lazyView(() => import('./screens/Timer').then((m) => m.Timer), loading('Round timer')),
  lessons: lazyView(() => import('./screens/Lessons').then((m) => m.Lessons), loading('Lessons')),
  lesson: lazyView(() => import('./screens/Lesson').then((m) => m.Lesson), loading('Lesson')),
  numbers: lazyView(() => import('./screens/Numbers').then((m) => m.Numbers), loading('Punch numbers')),
  testround: lazyView(() => import('./screens/TestRound').then((m) => m.TestRound), plain),
  trackcheck: lazyView(() => import('./screens/TrackCheck').then((m) => m.TrackCheck), plain),
  conditioning: lazyView(() => import('./screens/Conditioning').then((m) => m.Conditioning), loading('Conditioning')),
  progress: lazyView(() => import('./screens/Progress').then((m) => m.Progress), loading('Progress')),
  recordings: lazyView(() => import('./screens/Recordings').then((m) => m.Recordings), loading('Recordings')),
  settings: lazyView(() => import('./screens/Settings').then((m) => m.Settings), loading('Settings')),
};

const view = (e: Entry): ReactNode => {
  if (e.route.name === 'home') return <Home />;
  const V = SCREENS[e.route.name];
  return <V id={e.route.name === 'lesson' ? e.route.id : ''} />;
};
/** Null when the screen can be shown right now. */
const readyFor = (e: Entry) => {
  if (e.route.name === 'home') return null;
  const V = SCREENS[e.route.name];
  return V.isLoaded() ? null : V.preload();
};

/** Fetch the rest in small steps once the first screen is up, so opening anything is instant. */
function usePreload(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const idle = () => new Promise<void>((r) => { if ('requestIdleCallback' in window) requestIdleCallback(() => r(), { timeout: 1500 }); else setTimeout(r, 150); });
    const t = setTimeout(async () => {
      const S = SCREENS;
      for (const load of [PadHolder.preload, S.today.preload, S.lessons.preload, S.lesson.preload, S.progress.preload, S.pads.preload, S.shadow.preload, S.timer.preload,
        S.settings.preload, S.conditioning.preload, S.numbers.preload, S.recordings.preload, S.camp.preload, Demo3D.preload, loadSessions, S.calibrate.preload, S.trackcheck.preload, S.testround.preload]) {
        if (stop) return;
        await idle();
        await load().catch(() => {});
      }
    }, 900);
    return () => { stop = true; clearTimeout(t); };
  }, [on]);
}

function Shell() {
  const { ready, route } = useStore();
  const [boot, setBoot] = useState(false);
  useEffect(() => {
    if (!ready || boot) return;
    // First launch opens on the welcome screen, which is its own chunk: wait for it behind the splash.
    if (route.name === 'home') setBoot(true);
    else SCREENS.onboarding.preload().catch(() => {}).then(() => setBoot(true));
  }, [ready, boot, route.name]);
  useEffect(() => { if (boot) requestAnimationFrame(() => hideSplash()); }, [boot]);
  usePreload(boot);
  useEffect(() => {
    recoverDraft().then((t) => { if (t) toast(`“${t}” was cut off last time. What you did is saved.`, 'good'); }).catch((e) => console.warn(e));
  }, []);
  const render = useCallback((e: Entry) => <ErrorBoundary>{view(e)}</ErrorBoundary>, []);
  if (!boot) return <div className="boot"><div className="wordmark">CORNER<i>.</i></div></div>;
  return <div id="app-shell"><ScreenStack render={render} ready={readyFor} /></div>;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { console.error(err); hideSplash(); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="overlay-screen solid" role="alert">
        <div className="lesson-title">Something broke</div>
        <p className="muted" style={{ maxWidth: 420, margin: 0 }}>Everything already saved is still on this phone. Restart the app to carry on.</p>
        <details className="err-detail"><summary>Technical detail</summary><code>{this.state.err.message}</code></details>
        <button className="btn primary big" onClick={() => location.reload()}>Restart</button>
      </div>
    );
  }
}

export default function App() {
  return <ErrorBoundary><StoreProvider><Shell /><Overlays /></StoreProvider></ErrorBoundary>;
}

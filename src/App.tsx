import { Component, useEffect, type ReactNode } from 'react';
import { hideSplash } from './lib/native';
import { StoreProvider, useStore } from './app/store';
import { Home } from './screens/Home';
import { Today } from './screens/Today';
import { Pads } from './screens/Pads';
import { Shadow } from './screens/Shadow';
import { Timer } from './screens/Timer';
import { Lessons } from './screens/Lessons';
import { Lesson } from './screens/Lesson';
import { Numbers } from './screens/Numbers';
import { Conditioning } from './screens/Conditioning';
import { Progress } from './screens/Progress';
import { Recordings } from './screens/Recordings';
import { Settings } from './screens/Settings';
import { Onboarding } from './screens/Onboarding';
import { Calibrate } from './screens/Calibrate';
import { TrackCheck } from './screens/TrackCheck';

function Router() {
  const { ready, route } = useStore();
  useEffect(() => { if (ready) requestAnimationFrame(() => hideSplash()); }, [ready]);
  if (!ready) return <div className="overlay-screen solid"><div className="callout accent">Corner</div></div>;
  switch (route.name) {
    case 'home': return <Home />;
    case 'onboarding': return <Onboarding />;
    case 'calibrate': return <Calibrate />;
    case 'today': return <Today />;
    case 'pads': return <Pads />;
    case 'shadow': return <Shadow />;
    case 'timer': return <Timer />;
    case 'lessons': return <Lessons />;
    case 'lesson': return <Lesson key={route.id} id={route.id} />;
    case 'numbers': return <Numbers />;
    case 'trackcheck': return <TrackCheck />;
    case 'conditioning': return <Conditioning />;
    case 'progress': return <Progress />;
    case 'recordings': return <Recordings />;
    case 'settings': return <Settings />;
  }
}

class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { console.error(err); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="overlay-screen solid">
        <div className="callout bad" style={{ fontSize: 36 }}>Something broke</div>
        <p className="muted" style={{ maxWidth: 480 }}>{this.state.err.message}</p>
        <button className="btn primary" onClick={() => { this.setState({ err: null }); location.reload(); }}>Reload</button>
      </div>
    );
  }
}

export default function App() {
  return <ErrorBoundary><StoreProvider><Router /></StoreProvider></ErrorBoundary>;
}

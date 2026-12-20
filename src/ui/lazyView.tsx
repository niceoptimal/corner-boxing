// Code-split views without the blank flash: once a chunk is loaded the view renders straight away
// (React.lazy always skips a frame), and chunks can be fetched ahead of time with preload().
import { createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react';

export interface LazyView<P> { (props: P): ReactNode; preload: () => Promise<void>; isLoaded: () => boolean }

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>, fallback: (props: P) => ReactNode = () => null): LazyView<P> {
  let C: ComponentType<P> | null = null;
  let pending: Promise<void> | null = null;
  const preload = () => (pending ??= load().then((c) => { C = c; }, (e) => { pending = null; throw e; }));
  const View = (props: P) => {
    const [, loaded] = useState(0);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (C || failed) return;
      let on = true;
      preload().then(() => { if (on) loaded(1); }, (e) => { console.error(e); if (on) setFailed(true); });
      return () => { on = false; };
    }, [failed]);
    if (C) return createElement(C, props);
    if (failed) return (
      <div className="load-failed" role="alert">
        <b>This part didn’t load</b>
        <span className="muted small">Check your connection, then try again.</span>
        <button className="btn" onClick={() => setFailed(false)}>Try again</button>
      </div>
    );
    return fallback(props);
  };
  return Object.assign(View, { preload, isLoaded: () => C !== null });
}

// The screen stack: push/pop transitions, interactive swipe from the left edge, screens underneath
// kept alive (so scroll and state survive) but hidden and out of reach. Only transform and opacity move.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, type Entry } from '../app/store';
import { sheetIsOpen } from './sheet';

interface ScreenInfo {
  /** this screen is the one in front */
  active: boolean;
  /** no transition is running: safe to start heavy work such as 3D */
  settled: boolean;
  /** replace what "back" does on this screen (a step inside it, for example); null = leave the screen */
  setBack: (fn: (() => void) | null) => void;
}
const ScreenCtx = createContext<ScreenInfo>({ active: true, settled: true, setBack: () => {} });
export const useScreen = () => useContext(ScreenCtx);

/** For drawing loops: true while this screen can be seen. A covered screen stays mounted and still counts as
 * "on screen" for the browser, so without asking this its 3D would keep running underneath. */
export const useSeen = () => {
  const { active, settled } = useScreen(), seen = useRef(true);
  seen.current = active || !settled;
  return seen;
};

/** Turns true once the screen has finished arriving, and stays true. Heavy visuals wait for this. */
export const useSettled = () => {
  const s = useScreen();
  const seen = useRef(false);
  if (s.active && s.settled) seen.current = true;
  return seen.current;
};

const EASE = 'cubic-bezier(.32,.72,0,1)';
const REST = 'translate3d(0,0,0)', RIGHT = 'translate3d(100%,0,0)', UNDER = 'translate3d(-26%,0,0)';
const FADED = 0.5;
export const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

type Kind = 'push' | 'pop' | 'swap';
interface Shown { stack: Entry[]; exiting: Entry | null; kind: Kind | null; id: number }

export function ScreenStack({ render, ready }: { render: (e: Entry) => ReactNode; ready: (e: Entry) => Promise<void> | null }) {
  const { stack, back, isHeld } = useStore();
  const [shown, setShown] = useState<Shown>({ stack, exiting: null, kind: null, id: 0 });
  const els = useRef(new Map<number, HTMLElement>()).current;
  const backs = useRef(new Map<number, () => void>()).current;
  const focus = useRef(new Map<number, HTMLElement>()).current;
  const instant = useRef(false);
  const running = useRef<Animation[]>([]);
  const host = useRef<HTMLDivElement>(null);
  const topOf = (s: Entry[]) => s[s.length - 1];

  // Move to the new stack. If the next screen's code isn't here yet, stay put briefly instead of
  // sliding in an empty page.
  useLayoutEffect(() => {
    if (shown.stack === stack) return;
    const oldTop = topOf(shown.stack), newTop = topOf(stack);
    if (oldTop.key === newTop.key) { setShown((s) => ({ ...s, stack })); return; }
    let on = true;
    const start = () => {
      if (!on) return;
      on = false;
      const kind: Kind = stack.some((e) => e.key === oldTop.key) ? 'push' : shown.stack.some((e) => e.key === newTop.key) ? 'pop' : 'swap';
      if (kind === 'push' && document.activeElement instanceof HTMLElement) focus.set(oldTop.key, document.activeElement);
      setShown((s) => ({ stack, exiting: kind === 'push' ? null : oldTop, kind, id: s.id + 1 }));
    };
    const wait = ready(newTop);
    if (!wait) { start(); return; }
    wait.then(start, start);
    const t = setTimeout(start, 450);
    return () => { on = false; clearTimeout(t); };
  }, [stack, shown.stack, ready, focus]);

  const finish = useCallback((id: number) => setShown((s) => (s.id === id && s.kind ? { ...s, exiting: null, kind: null } : s)), []);

  useLayoutEffect(() => {
    if (!shown.kind) return;
    for (const a of running.current) a.cancel();
    running.current = [];
    const id = shown.id;
    if (instant.current) { instant.current = false; finish(id); return; }
    const top = els.get(topOf(shown.stack).key);
    const under = shown.kind === 'push' ? els.get(shown.stack[shown.stack.length - 2]?.key ?? -1) : undefined;
    const out = shown.exiting ? els.get(shown.exiting.key) : undefined;
    const calm = reducedMotion() || shown.kind === 'swap';
    const opt = { duration: reducedMotion() ? 140 : calm ? 240 : 400, easing: EASE, fill: 'both' as const };
    const play = (el: HTMLElement | undefined, f: Keyframe[]) => { if (el?.animate) running.current.push(el.animate(f, opt)); };
    if (calm) {
      play(top, [{ opacity: 0 }, { opacity: 1 }]);
      play(out, [{ opacity: 1 }, { opacity: 0 }]);
    } else if (shown.kind === 'push') {
      play(top, [{ transform: RIGHT }, { transform: REST }]);
      play(under, [{ transform: REST, opacity: 1 }, { transform: UNDER, opacity: FADED }]);
    } else {
      play(out, [{ transform: REST }, { transform: RIGHT }]);
      play(top, [{ transform: UNDER, opacity: FADED }, { transform: REST, opacity: 1 }]);
    }
    // A timer, not the animation's own event: a hidden page pauses animations, and we must always arrive.
    const t = setTimeout(() => finish(id), opt.duration + 40);
    return () => clearTimeout(t);
  }, [shown, finish, els]);

  // Arrived: drop the finished animations (they would keep layers alive) and move the focus.
  useLayoutEffect(() => {
    if (shown.kind) return;
    for (const a of running.current) a.cancel();
    running.current = [];
    const key = topOf(shown.stack).key;
    const el = els.get(key);
    if (el) { el.style.transform = ''; el.style.opacity = ''; el.style.visibility = ''; }
    const was = focus.get(key);
    focus.delete(key);
    if (shown.id > 0 && el && !el.contains(document.activeElement) && !sheetIsOpen()) (was?.isConnected ? was : el).focus({ preventScroll: true });
  }, [shown, els, focus]);

  // ---------- Interactive swipe from the left edge ----------
  const live = useRef(shown);
  live.current = shown;
  useEffect(() => {
    const h = host.current!;
    interface Drag { x: number; y: number; dx: number; locked: boolean; t: number; vx: number; top: HTMLElement; under: HTMLElement | null; custom?: () => void }
    let s: Drag | null = null;
    let busy = false;
    const paint = (g: Drag) => {
      const p = Math.min(1, Math.max(0, g.dx / innerWidth));
      g.top.style.transform = `translate3d(${Math.max(0, g.under ? g.dx : g.dx * 0.15)}px,0,0)`;
      if (g.under) {
        g.under.style.visibility = 'visible';
        g.under.style.transform = `translate3d(${-26 * (1 - p)}%,0,0)`;
        g.under.style.opacity = String(FADED + (1 - FADED) * p);
      }
    };
    const clear = (el: HTMLElement | null) => { if (el) { el.style.transform = ''; el.style.opacity = ''; el.style.visibility = ''; } };
    const start = (e: TouchEvent) => {
      const { stack: st, kind } = live.current;
      if (e.touches.length !== 1 || busy || kind || isHeld() || sheetIsOpen()) return;
      const t = e.touches[0];
      const edge = 24 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sal')) || 0);
      if (t.clientX > edge) return;
      const key = topOf(st).key, custom = backs.get(key), top = els.get(key);
      if (!top || (st.length < 2 && !custom)) return;
      s = { x: t.clientX, y: t.clientY, dx: 0, locked: false, t: e.timeStamp, vx: 0, top, under: custom ? null : els.get(st[st.length - 2].key) ?? null, custom };
      // Keeps iOS Safari's own back gesture from running at the same time.
      if (e.cancelable && !(e.target as HTMLElement).closest('button,a,input')) e.preventDefault();
    };
    const move = (e: TouchEvent) => {
      if (!s) return;
      const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (!s.locked) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > dx) { s = null; return; }
        if (dx < 8) return;
        s.locked = true;
      }
      if (e.cancelable) e.preventDefault();
      s.vx = 0.6 * ((dx - s.dx) / Math.max(1, e.timeStamp - s.t)) + 0.4 * s.vx;
      s.t = e.timeStamp; s.dx = dx;
      paint(s);
    };
    const end = (e: TouchEvent) => {
      const g = s;
      s = null;
      if (!g?.locked) return;
      const go = e.type === 'touchend' && (g.dx > innerWidth * 0.38 || (g.vx > 0.45 && g.dx > 30));
      if (!g.under) { clear(g.top); if (go) g.custom?.(); return; }
      const under = g.under, from = Math.max(0, g.dx), to = go ? innerWidth : 0;
      const ms = reducedMotion() ? 1 : Math.max(120, Math.min(300, Math.abs(to - from) / Math.max(1.2, Math.abs(g.vx))));
      const opt = { duration: ms, easing: EASE, fill: 'both' as const };
      const a = g.top.animate([{ transform: `translate3d(${from}px,0,0)` }, { transform: `translate3d(${to}px,0,0)` }], opt);
      const b = under.animate([{ transform: under.style.transform, opacity: under.style.opacity }, { transform: go ? REST : UNDER, opacity: go ? 1 : FADED }], opt);
      busy = true;
      setTimeout(() => {
        busy = false;
        b.cancel();
        if (go) {
          // Leave the top where it is (off screen) until it unmounts; the screen below is already in place.
          under.style.transform = ''; under.style.opacity = ''; under.style.visibility = 'visible';
          instant.current = true;
          back();
        } else { a.cancel(); clear(g.top); clear(under); }
      }, ms + 10);
    };
    h.addEventListener('touchstart', start, { passive: false });
    h.addEventListener('touchmove', move, { passive: false });
    h.addEventListener('touchend', end);
    h.addEventListener('touchcancel', end);
    return () => { h.removeEventListener('touchstart', start); h.removeEventListener('touchmove', move); h.removeEventListener('touchend', end); h.removeEventListener('touchcancel', end); };
  }, [back, isHeld, els, backs]);

  // Sorted by age, so DOM nodes never move (a moved node loses its scroll position).
  const list = (shown.exiting ? [...shown.stack, shown.exiting] : shown.stack).slice().sort((a, b) => a.key - b.key);
  const topKey = topOf(shown.stack).key;
  const underKey = shown.kind === 'push' ? shown.stack[shown.stack.length - 2]?.key : undefined;
  return (
    <div ref={host} className="screens">
      {list.map((e) => (
        <Screen key={e.key} id={e.key} active={e.key === topKey} settled={!shown.kind} visible={e.key === topKey || e === shown.exiting || e.key === underKey} els={els} backs={backs}>{render(e)}</Screen>
      ))}
    </div>
  );
}

function Screen({ id, active, settled, visible, els, backs, children }: { id: number; active: boolean; settled: boolean; visible: boolean; els: Map<number, HTMLElement>; backs: Map<number, () => void>; children: ReactNode }) {
  const setBack = useCallback((fn: (() => void) | null) => { if (fn) backs.set(id, fn); else backs.delete(id); }, [backs, id]);
  const info = useMemo(() => ({ active, settled, setBack }), [active, settled, setBack]);
  const ref = useCallback((el: HTMLElement | null) => { if (el) els.set(id, el); else { els.delete(id); backs.delete(id); } }, [els, backs, id]);
  return (
    <section ref={ref} className={`screen ${visible ? '' : 'below'}`} inert={!active} tabIndex={-1}>
      <ScreenCtx.Provider value={info}>{children}</ScreenCtx.Provider>
    </section>
  );
}

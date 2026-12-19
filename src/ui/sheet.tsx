// Bottom sheets (confirmations, details) and toasts. `askSheet` replaces the browser's confirm():
//   const a = await askSheet({ title: 'Delete?', actions: [{ value: 'yes', label: 'Delete', tone: 'danger' }] });
// resolves with the chosen value, or null if the user backs out.
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '../lib/native';

// While a sheet is open the app behind it can't be reached by touch, keyboard or VoiceOver.
let openCount = 0;
const setBehind = (d: number) => {
  openCount += d;
  const app = document.getElementById('app-shell');
  if (app) app.inert = openCount > 0;
};
export const sheetIsOpen = () => openCount > 0;

export function Sheet({ title, children, onClose, footer }: { title: string; children?: ReactNode; onClose: () => void; footer?: (close: () => void) => ReactNode }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = useCallback(() => setClosing(true), []);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    setBehind(1);
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      if (e.key === 'Tab') {
        const f = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input,[tabindex="0"]') ?? [])];
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); setBehind(-1); before?.focus?.({ preventScroll: true }); };
  }, [close]);

  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(() => closeRef.current(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
    return () => clearTimeout(t);
  }, [closing]);

  // Drag the header down to dismiss.
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const onDown = (e: React.PointerEvent) => { drag.current = { y: e.clientY, t: e.timeStamp, dy: 0 }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !panel.current) return;
    d.dy = Math.max(0, e.clientY - d.y);
    panel.current.style.transition = 'none';
    panel.current.style.transform = `translateY(${d.dy}px)`;
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !panel.current) return;
    const v = d.dy / Math.max(1, e.timeStamp - d.t);
    panel.current.style.transition = '';
    if (d.dy > 110 || (v > 0.6 && d.dy > 24)) { panel.current.style.transform = 'translateY(105%)'; close(); } else panel.current.style.transform = '';
  };

  return createPortal(
    <div className={`sheet-root ${closing ? 'closing' : ''}`}>
      <div className="sheet-scrim" onClick={close} />
      <div ref={panel} className="sheet" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <div className="sheet-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <span className="sheet-grab" />
          <h2 id={id}>{title}</h2>
        </div>
        {children && <div className="sheet-body">{children}</div>}
        {footer && <div className="sheet-foot">{footer(close)}</div>}
      </div>
    </div>, document.body);
}

// ---------- askSheet + toast ----------
export interface SheetAction<T extends string> { value: T; label: string; tone?: 'primary' | 'danger' | 'plain'; icon?: ReactNode }
interface Ask { id: number; title: string; body?: ReactNode; actions: SheetAction<string>[]; cancel: string; resolve: (v: string | null) => void }
interface Toast { id: number; msg: string; tone: 'info' | 'good' | 'bad' }

let state: { ask: Ask | null; toast: Toast | null } = { ask: null, toast: null };
const subs = new Set<() => void>();
const set = (p: Partial<typeof state>) => { state = { ...state, ...p }; for (const f of subs) f(); };
let seq = 0;

export function askSheet<T extends string>(o: { title: string; body?: ReactNode; actions: SheetAction<T>[]; cancel?: string }): Promise<T | null> {
  state.ask?.resolve(null);
  return new Promise((resolve) => set({ ask: { id: ++seq, title: o.title, body: o.body, actions: o.actions, cancel: o.cancel ?? 'Cancel', resolve: resolve as Ask['resolve'] } }));
}
/** Close whatever is being asked, as if the user had cancelled. */
export const dismissAsk = () => { state.ask?.resolve(null); set({ ask: null }); };

export function toast(msg: string, tone: Toast['tone'] = 'info') {
  if (tone === 'good') haptic.success(); else if (tone === 'bad') haptic.error();
  set({ toast: { id: ++seq, msg, tone } });
}

/** Mounted once, next to the app. */
export function Overlays() {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state);
  const choice = useRef<string | null>(null);
  useEffect(() => {
    if (!s.toast) return;
    const t = setTimeout(() => set({ toast: null }), Math.max(2600, s.toast.msg.length * 65));
    return () => clearTimeout(t);
  }, [s.toast]);
  const ask = s.ask;
  return (<>
    {ask && (
      <Sheet key={ask.id} title={ask.title} onClose={() => { const c = choice.current; choice.current = null; set({ ask: null }); ask.resolve(c); }}
        footer={(close) => (<>
          {ask.actions.map((a) => (
            <button key={a.value} className={`btn big block ${a.tone === 'danger' ? 'danger' : a.tone === 'plain' ? '' : 'primary'}`} onClick={() => { choice.current = a.value; close(); }}>{a.icon}{a.label}</button>
          ))}
          <button className="btn ghost block" onClick={() => { choice.current = null; close(); }}>{ask.cancel}</button>
        </>)}>{ask.body}</Sheet>
    )}
    <div className="toast-host" role="status" aria-live="polite">{s.toast && <div key={s.toast.id} className={`toast ${s.toast.tone}`}>{s.toast.msg}</div>}</div>
  </>);
}

// Keep the screen awake during sessions; re-acquire when the page becomes visible again.
import { isNative, nativeKeepAwake } from './native';

type Sentinel = { release: () => Promise<void> };
let sentinel: Sentinel | null = null;
let acquiring = false;
let asked = false; // keepAwake(true)
let holds = 0; // holdAwake()
const wanted = () => asked || holds > 0;

async function apply() {
  const on = wanted();
  if (isNative && (await nativeKeepAwake(on))) return;
  if (!on) { const s = sentinel; sentinel = null; await s?.release().catch(() => {}); return; }
  if (sentinel || acquiring || document.visibilityState !== 'visible') return;
  acquiring = true;
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } }).wakeLock;
    if (wl) sentinel = await wl.request('screen');
  } catch { /* not supported or denied: ignore */ }
  acquiring = false;
  if (!wanted()) apply(); // released while we were still asking
}

// The browser drops the lock when the page is hidden.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { sentinel = null; return; }
    if (wanted()) apply();
  });
}

export async function keepAwake(on: boolean) { asked = on; await apply(); }

/** Keep the screen on until the returned function is called, whatever keepAwake() does meanwhile
 * (a workout holds it across blocks, rests and the cool-down, which has no camera). */
export function holdAwake(): () => void {
  holds++; apply();
  let released = false;
  return () => { if (released) return; released = true; holds--; apply(); };
}

export const wakeLockSupported = () => isNative || 'wakeLock' in navigator;

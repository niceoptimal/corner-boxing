// Keep the screen awake during sessions; re-acquire when the page becomes visible again.
type Sentinel = { release: () => Promise<void> };
let sentinel: Sentinel | null = null;
let wanted = false;

async function acquire() {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } }).wakeLock;
    if (wl && document.visibilityState === 'visible') sentinel = await wl.request('screen');
  } catch { /* not supported or denied: ignore */ }
}

document.addEventListener('visibilitychange', () => { if (wanted && document.visibilityState === 'visible') acquire(); });

import { isNative, nativeKeepAwake } from './native';

export async function keepAwake(on: boolean) {
  wanted = on;
  if (isNative && (await nativeKeepAwake(on))) return;
  if (on) await acquire();
  else { await sentinel?.release().catch(() => {}); sentinel = null; }
}
export const wakeLockSupported = () => isNative || 'wakeLock' in navigator;

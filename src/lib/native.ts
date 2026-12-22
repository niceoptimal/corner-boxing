// Native-app touches when running as the installed iPhone app (Capacitor). In the browser
// every function here is a no-op, so the web version is unaffected.
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { KeepAwake } from '@capacitor-community/keep-awake';

export const isNative = Capacitor.isNativePlatform();
/** The app is heard on silent, a website on an iPhone may not be. */
export const silentHint = !isNative && typeof navigator !== 'undefined' && /iPhone|iPad/.test(navigator.userAgent) ? 'Silent mode has to be off, or you won’t hear the coach.' : '';

export const haptic = {
  tap: () => { if (isNative) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {}); },
  thump: () => { if (isNative) Haptics.impact({ style: ImpactStyle.Heavy }).catch(() => {}); },
  select: () => { if (isNative) Haptics.selectionChanged().catch(() => {}); },
  success: () => { if (isNative) Haptics.notification({ type: NotificationType.Success }).catch(() => {}); },
  warn: () => { if (isNative) Haptics.notification({ type: NotificationType.Warning }).catch(() => {}); },
  error: () => { if (isNative) Haptics.notification({ type: NotificationType.Error }).catch(() => {}); },
};

export async function nativeKeepAwake(on: boolean): Promise<boolean> {
  if (!isNative) return false;
  try { await (on ? KeepAwake.keepAwake() : KeepAwake.allowSleep()); return true; } catch { return false; }
}

/** Called once at start-up. */
export function initNative() {
  if (!isNative) return;
  document.documentElement.classList.add('native');
  StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  setTimeout(hideSplash, 4000); // safety net if start-up stalls
  // A light tap on every button press, like a native app. Toggles and segments get the
  // "selection" tick instead.
  document.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement | null)?.closest('button');
    if (!b || b.disabled) return;
    if (b.closest('.seg') || b.classList.contains('toggle')) haptic.select(); else haptic.tap();
  }, { capture: true });
}

/** Hide the native launch screen once the first real screen has rendered. */
export function hideSplash() {
  if (isNative) SplashScreen.hide({ fadeOutDuration: 250 }).catch(() => {});
}

// Website updates. A new version waits until the app is opened the next time: taking over straight away
// deletes the old version's files, and a session that still needs one of them couldn't load it anymore.
const AT_START = 6000; // ms after opening in which switching over disturbs nobody

export function initUpdates(url: string, scope: string) {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const start = async () => {
    try {
      const reg = await sw.register(url, { scope });
      // downloaded during an earlier visit: switch now, right after opening
      if (!reg.waiting || !sw.controller || performance.now() > AT_START) return;
      sw.addEventListener('controllerchange', () => location.reload(), { once: true });
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch { /* offline or blocked: the app works without it */ }
  };
  if (document.readyState === 'complete') void start(); else window.addEventListener('load', () => void start(), { once: true });
}

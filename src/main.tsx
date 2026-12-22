import './lib/stayHome';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { initNative } from './lib/native';
import { preloadPose } from './lib/pose';
import { initUpdates } from './lib/update';
import { simEnabled } from './lib/simCamera';
import { getKV } from './data/db';
import type { Settings } from './data/settings';

initNative();
if (import.meta.env.PROD && !__NATIVE__) initUpdates(`${import.meta.env.BASE_URL}sw.js`, import.meta.env.BASE_URL);

// iOS: block pinch-zoom and the double-tap zoom gesture in standalone mode.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
// Ask for persistent storage so iOS is less likely to evict history and recordings.
navigator.storage?.persist?.().catch(() => {});

createRoot(document.getElementById('root')!).render(<App />);

// Get tracking ready in the background (it loads in a worker), so the first session starts at once.
// Only for people who have set the app up, and only once the first screen has settled.
if (!simEnabled()) {
  setTimeout(async () => {
    const s = await getKV<Partial<Settings>>('settings', {}).catch(() => ({}) as Partial<Settings>);
    if (s.onboarded) preloadPose(s.model ?? 'lite');
  }, 1500);
}

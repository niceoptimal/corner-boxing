import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// iOS: block pinch-zoom and the double-tap zoom gesture in standalone mode.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
// Ask for persistent storage so iOS is less likely to evict history and recordings.
navigator.storage?.persist?.().catch(() => {});

createRoot(document.getElementById('root')!).render(<App />);

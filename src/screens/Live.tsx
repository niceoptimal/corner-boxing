// Wraps a running session: the browser's back button asks before throwing it away, and leaving
// always releases the screen lock and stops the coach's voice.
import { useEffect, useRef, type ReactNode } from 'react';
import { useStore } from '../app/store';
import { voice } from '../lib/speech';
import { keepAwake } from '../lib/wakeLock';
import { askSheet, dismissAsk, sheetIsOpen } from '../ui/sheet';

export function Live({ children, onLeave, what = 'session' }: { children: ReactNode; onLeave: () => void; what?: string }) {
  const { holdBack } = useStore();
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    const release = holdBack(async () => {
      if (sheetIsOpen()) { dismissAsk(); return; }
      // Still on "Tap to start", or already at the summary: nothing to lose, so just go.
      if (document.querySelector('.screen:not([inert]) :is(.tap-start, .summary-hero)')) { leave.current(); return; }
      const a = await askSheet({ title: `Leave this ${what}?`, body: <p>Anything you haven’t finished won’t be saved.</p>, actions: [{ value: 'leave', label: 'Leave', tone: 'danger' }], cancel: 'Keep going' });
      if (a) leave.current();
    });
    return () => { release(); keepAwake(false); voice.cancel(); };
  }, [holdBack, what]);
  return <>{children}</>;
}

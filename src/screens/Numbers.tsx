import { useState } from 'react';
import { useStore } from '../app/store';
import { Page } from '../ui/components';
import type { DemoMove } from '../ui/StickFigure';
import { Demo3D } from './lazy';

const ITEMS: { k: string; name: string; desc: string; moves: DemoMove[] }[] = [
  { k: '1', name: 'Jab', desc: 'Straight punch with the lead hand', moves: ['jab'] },
  { k: '2', name: 'Cross', desc: 'Straight punch with the rear hand', moves: ['cross'] },
  { k: '3', name: 'Hook', desc: 'Either hand, elbow bent, round the side', moves: ['leadHook', 'rearHook'] },
  { k: '4', name: 'Uppercut', desc: 'Either hand, straight up the middle', moves: ['leadUppercut', 'rearUppercut'] },
  { k: 'Body', name: 'To the body', desc: 'After a number: “3 body” is a hook to the ribs', moves: ['jabBody', 'leadHookBody'] },
  { k: 'Slip', name: 'Slips', desc: 'Head just outside a straight punch', moves: ['slipLeft', 'slipRight'] },
  { k: 'Roll', name: 'Roll and duck', desc: 'Bend the knees and go under a hook', moves: ['roll', 'duck'] },
];

export function Numbers() {
  const { settings } = useStore();
  const [sel, setSel] = useState('1');
  const cur = ITEMS.find((n) => n.k === sel)!;
  const south = settings.stance === 'southpaw';
  return (
    <Page title="Punch numbers">
      <p className="lead">Four punches, four numbers. Which hand throws the hook or uppercut follows from the combo: after a cross it’s your lead hand. If it isn’t clear, your pad holder says “left hook”. You’re {south ? 'southpaw, so your lead hand is the right' : 'orthodox, so your lead hand is the left'}.</p>
      <div className="card lesson-demo">
        <Demo3D key={sel} moves={cur.moves} southpaw={south} height={300} />
        <div className="num-caption" aria-live="polite"><span className="n">{cur.k}</span><div><b>{cur.name}</b><span>{cur.desc}</span></div></div>
      </div>
      <div className="num-grid" role="radiogroup" aria-label="Punch">
        {ITEMS.map((n) => (
          <button key={n.k} role="radio" aria-checked={n.k === sel} className={`num-pick ${n.k === sel ? 'on' : ''}`} onClick={() => setSel(n.k)}>
            <span className="n">{n.k}</span><span className="l">{n.name}</span>
          </button>
        ))}
      </div>
    </Page>
  );
}

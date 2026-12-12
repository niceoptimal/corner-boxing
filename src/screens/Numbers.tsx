import { useState } from 'react';
import { useStore } from '../app/store';
import { NUMBER_SYSTEM } from '../engine/combos';
import { Page } from '../ui/components';
import { Demo3D } from '../ui/Demo3D';
import type { DemoMove } from '../ui/StickFigure';

const MOVES: Record<string, DemoMove[]> = { '1': ['jab'], '2': ['cross'], '3': ['leadHook'], '4': ['rearHook'], '5': ['leadUppercut'], '6': ['rearUppercut'], B: ['jabBody', 'leadHookBody'], 'Slip / Roll / Duck': ['slipLeft', 'slipRight', 'roll', 'duck'] };

export function Numbers() {
  const { settings } = useStore();
  const [sel, setSel] = useState(NUMBER_SYSTEM[0].num);
  const cur = NUMBER_SYSTEM.find((n) => n.num === sel) ?? NUMBER_SYSTEM[0];
  return (
    <Page title="The numbers">
      <p className="muted" style={{ marginTop: 0 }}>The coach calls punches by number. “Body” after a number sends it downstairs: “3 body” = lead hook to the body. {settings.stance === 'southpaw' ? 'Southpaw: lead = right hand.' : 'Orthodox: lead = left hand.'}</p>
      <div className="card" style={{ padding: 10, marginBottom: 14 }}>
        <Demo3D key={sel} moves={MOVES[sel] ?? ['guard']} southpaw={settings.stance === 'southpaw'} height={300} />
        <div className="num-caption"><span className="n">{cur.num.length <= 2 ? cur.num : ''}</span><div><b>{cur.name}</b><span>{cur.desc}</span></div></div>
      </div>
      <div className="num-grid">
        {NUMBER_SYSTEM.map((n) => (
          <button key={n.num} className={`num-pick ${n.num === sel ? 'on' : ''}`} onClick={() => setSel(n.num)}>
            <span className="n">{n.num.length <= 2 ? n.num : '↯'}</span>
            <span className="l">{n.name}</span>
          </button>
        ))}
      </div>
    </Page>
  );
}

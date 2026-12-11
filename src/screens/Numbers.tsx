import { useStore } from '../app/store';
import { NUMBER_SYSTEM } from '../engine/combos';
import { Page } from '../ui/components';
import { StickFigure, type DemoMove } from '../ui/StickFigure';

const MOVES: Record<string, DemoMove[]> = { '1': ['jab'], '2': ['cross'], '3': ['leadHook'], '4': ['rearHook'], '5': ['leadUppercut'], '6': ['rearUppercut'], B: ['jab'], 'Slip / Roll / Duck': ['slipLeft', 'roll'] };

export function Numbers() {
  const { settings } = useStore();
  return (
    <Page title="The numbers">
      <p className="muted">Standard calls. “Body” after a number sends it downstairs: “3 body” = lead hook to the body. {settings.stance === 'southpaw' ? 'Southpaw: lead = right hand.' : 'Orthodox: lead = left hand.'}</p>
      <div className="grid2">
        {NUMBER_SYSTEM.map((n) => (
          <div key={n.num} className="card tight" style={{ textAlign: 'center' }}>
            <div className="huge" style={{ fontSize: 40, color: 'var(--accent)' }}>{n.num}</div>
            <b>{n.name}</b>
            <div className="small muted">{n.desc}</div>
            <StickFigure moves={MOVES[n.num]} southpaw={settings.stance === 'southpaw'} size={120} />
          </div>
        ))}
      </div>
    </Page>
  );
}

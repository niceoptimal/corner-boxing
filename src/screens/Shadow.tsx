import { useState } from 'react';
import { useStore } from '../app/store';
import { params, type Block } from '../engine/adaptive';
import { useCoachData } from '../data/coachData';
import { Page, Row, Seg, Toggle } from '../ui/components';
import type { DemoMove } from '../ui/StickFigure';
import { Live } from './Live';
import { Demo3D, WorkoutRunner } from './lazy';

// Outside the component: a new array on every render would restart the 3D scene each time.
const MOVES: DemoMove[] = ['jab', 'cross', 'slipLeft', 'leadHook', 'rearUppercut', 'roll'];

export function Shadow() {
  const { back, settings } = useStore();
  const data = useCoachData();
  const level = data.difficulty.level, p = params(level);
  const [rounds, setRounds] = useState(3);
  const [roundSec, setRoundSec] = useState<number | null>(null);
  const [record, setRecord] = useState(settings.recordDrills);
  const [run, setRun] = useState<{ blocks: Block[]; level: number } | null>(null);
  const rs = roundSec ?? p.roundSec;
  if (run) return <Live onLeave={back}><WorkoutRunner blocks={run.blocks} level={run.level} title="Shadowboxing" type="shadow" weakPoints={data.weak} record={record} onExit={back} /></Live>;
  const restSec = rs === 60 ? Math.min(30, p.restSec) : p.restSec; // a short round needs only a short break
  const total = Math.round((rounds * rs + (rounds - 1) * restSec) / 60);
  return (
    <Page title="Shadowboxing" footer={<button className="btn primary big block" onClick={() => setRun({ level, blocks: [{ kind: 'shadow', title: 'Shadowboxing', rounds, roundSec: rs, restSec }] })}>Start · {total} min</button>}>
      <div className="mode-hero"><Demo3D compact moves={MOVES} southpaw={settings.stance === 'southpaw'} height={240} /></div>
      <p className="lead">Box freely. The coach counts your punches, warns you when your guard drops and throws in a call now and then. You get a report after every round.</p>
      <div className="card">
        <Row stack label="Rounds"><Seg label="Rounds" value={rounds} options={[1, 2, 3, 4, 6].map((n) => ({ v: n, l: String(n) }))} onChange={setRounds} /></Row>
        <Row stack label="Round length" hint={`${restSec} s rest between rounds`}><Seg label="Round length" value={rs} options={[60, 120, 180].map((n) => ({ v: n, l: `${n / 60} min` }))} onChange={setRoundSec} /></Row>
        <Row label="Film my session" hint="See your mistakes punished on your own video. It stays on this phone"><Toggle label="Film my session" on={record} onChange={setRecord} /></Row>
      </div>
    </Page>
  );
}

import { useState } from 'react';
import { useStore } from '../app/store';
import { params } from '../engine/adaptive';
import { WorkoutRunner } from '../session/WorkoutRunner';
import { Page, Seg, Toggle } from '../ui/components';
import { Demo3D } from '../ui/Demo3D';
import { useCoachData } from './useCoachData';

export function Shadow() {
  const { back, settings } = useStore();
  const data = useCoachData();
  const p = params(data.difficulty.level);
  const [rounds, setRounds] = useState(3);
  const [roundSec, setRoundSec] = useState<number | null>(null);
  const [record, setRecord] = useState(false);
  const [running, setRunning] = useState(false);
  const rs = roundSec ?? p.roundSec;
  if (running) return <WorkoutRunner blocks={[{ kind: 'shadow', title: 'Shadowboxing', rounds, roundSec: rs, restSec: p.restSec }]} level={data.difficulty.level} title="Shadowboxing" type="shadow" weakPoints={data.weak} record={record} onExit={back} />;
  return (
    <Page title="Shadowboxing">
      <div className="mode-hero"><Demo3D compact moves={['jab', 'cross', 'slipLeft', 'leadHook', 'rearUppercut', 'roll']} southpaw={settings.stance === 'southpaw'} height={240} /></div>
      <p>Free rounds. Live punch count and guard warnings, occasional calls from the coach, and a report after every round.</p>
      <div className="card">
        <div className="setting"><div className="label"><b>Rounds</b></div><Seg value={rounds} options={[1, 2, 3, 4, 6].map((n) => ({ v: n, l: String(n) }))} onChange={setRounds} /></div>
        <div className="setting"><div className="label"><b>Round length</b></div><Seg value={rs} options={[120, 180].map((n) => ({ v: n, l: `${n / 60} min` }))} onChange={setRoundSec} /></div>
        <div className="setting"><div className="label"><b>Record</b><span>Video + skeleton, on device</span></div><Toggle on={record} onChange={setRecord} /></div>
      </div>
      <button className="btn primary big block" style={{ marginTop: 16 }} onClick={() => setRunning(true)}>Start</button>
    </Page>
  );
}

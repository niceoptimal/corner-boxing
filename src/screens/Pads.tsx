import { useState } from 'react';
import { useStore } from '../app/store';
import { params } from '../engine/adaptive';
import { WorkoutRunner } from '../session/WorkoutRunner';
import { Page, Seg, Toggle } from '../ui/components';
import { useCoachData } from './useCoachData';

export function Pads() {
  const { settings, updateSettings, back, go } = useStore();
  const data = useCoachData();
  const p = params(data.difficulty.level);
  const [rounds, setRounds] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [record, setRecord] = useState(false);
  const r = rounds ?? p.padRounds;
  if (running) {
    const weights = Object.fromEntries(data.weak.filter((w) => w.base).map((w) => [w.base!, 1 + w.rate * 2]));
    return <WorkoutRunner blocks={[{ kind: 'pads', title: 'Virtual pads', rounds: r, roundSec: p.roundSec, restSec: p.restSec, weights }]} level={data.difficulty.level} title="Virtual pads" type="pads" record={record} onExit={back} />;
  }
  return (
    <Page title="Virtual pads">
      <p>A pad-holder bot calls the combo, then holds up the mitts one at a time on its rhythm. Land each punch when the ring closes on the mitt. Now and then it shows a tell and swings at you: slip the straights, roll under the hooks. From level 5 it also feints, so don’t bite. Flawed combos get called again.</p>
      <p className="small muted">Your camera shows small in the corner so you can still check your form.</p>
      <div className="card">
        <div className="setting"><div className="label"><b>Rounds</b><span>{p.roundSec / 60} min rounds · {p.restSec}s rest (from your level)</span></div>
          <Seg value={r} options={[2, 3, 4, 5, 6].map((n) => ({ v: n, l: String(n) }))} onChange={setRounds} /></div>
        <div className="setting"><div className="label"><b>Calls</b><span>“1-2-3!” or “jab, right hand, hook!”</span></div>
          <Seg value={settings.callStyle} options={[{ v: 'numbers', l: 'Numbers' }, { v: 'names', l: 'Names' }]} onChange={(v) => updateSettings({ callStyle: v })} /></div>
        <div className="setting"><div className="label"><b>Record</b><span>Video + skeleton, on device</span></div><Toggle on={record} onChange={setRecord} /></div>
      </div>
      <div className="row wrap small muted" style={{ margin: '12px 0' }}>
        <span className="chip">Level {data.difficulty.level.toFixed(1)}</span><span className="chip">call every ~{(p.callIntervalMs / 1000).toFixed(1)} s</span><span className="chip">return &lt; {(p.guardReturnMs / 1000).toFixed(2)} s</span>
      </div>
      <button className="btn primary big block" onClick={() => setRunning(true)}>Glove up</button>
      <button className="btn ghost block" style={{ marginTop: 10 }} onClick={() => go({ name: 'numbers' })}>Learn the number system</button>
    </Page>
  );
}

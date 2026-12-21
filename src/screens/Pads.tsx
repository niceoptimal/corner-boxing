import { useState } from 'react';
import { ChevronRight, Hash } from 'lucide-react';
import { useStore } from '../app/store';
import { params, type Block } from '../engine/adaptive';
import { useCoachData } from '../data/coachData';
import { Page, Row, Seg, Toggle } from '../ui/components';
import { Live } from './Live';
import { PadHolder, WorkoutRunner } from './lazy';

export function Pads() {
  const { settings, updateSettings, back, go } = useStore();
  const data = useCoachData();
  const level = data.difficulty.level, p = params(level);
  const [rounds, setRounds] = useState<number | null>(null);
  const [record, setRecord] = useState(settings.recordDrills);
  const [run, setRun] = useState<{ blocks: Block[]; level: number } | null>(null);
  const r = rounds ?? Math.max(2, Math.min(6, p.padRounds));
  if (run) return <Live onLeave={back}><WorkoutRunner blocks={run.blocks} level={run.level} title="Virtual pads" type="pads" record={record} onExit={back} /></Live>;
  const start = () => {
    const weights = Object.fromEntries(data.weak.filter((w) => w.base).map((w) => [w.base!, 1 + w.rate * 2]));
    setRun({ level, blocks: [{ kind: 'pads', title: 'Virtual pads', rounds: r, roundSec: p.roundSec, restSec: p.restSec, weights }] });
  };
  const total = Math.round((r * p.roundSec + (r - 1) * p.restSec) / 60);
  return (
    <Page title="Virtual pads" footer={<button className="btn primary big block" onClick={start}>Glove up · {total} min</button>}>
      <div className="mode-hero"><PadHolder stance={settings.stance} height={236} /></div>
      <ul className="how">
        <li><b>Watch, then throw.</b> He shows you each new combo. Then hit each mitt when the ring closes.</li>
        <li><b>Punches come back.</b> Slip the straights, roll under the hooks.{level >= 5 ? ' Some are feints, so don’t bite.' : ''}</li>
        <li><b>Sloppy? Again.</b> Combos with a fault come back round.</li>
      </ul>
      <div className="card">
        <Row stack label="Rounds" hint={`${p.roundSec / 60} min each, ${p.restSec} s rest. Set by your level, ${level.toFixed(1)}`}>
          <Seg label="Rounds" value={r} options={[2, 3, 4, 5, 6].map((n) => ({ v: n, l: String(n) }))} onChange={setRounds} /></Row>
        <Row stack label="How punches are called" hint={settings.callStyle === 'numbers' ? '“One, two, three!”' : '“Jab, cross, lead hook!”'}>
          <Seg label="How punches are called" value={settings.callStyle} options={[{ v: 'numbers', l: 'Numbers' }, { v: 'names', l: 'Names' }]} onChange={(v) => updateSettings({ callStyle: v })} /></Row>
        <Row label="Show me each combo first" hint="He throws it once, then it’s your turn"><Toggle label="Show me each combo first" on={settings.showCombos} onChange={(v) => updateSettings({ showCombos: v })} /></Row>
        <Row label="Film my session" hint="See your mistakes punished on your own video. It stays on this phone"><Toggle label="Film my session" on={record} onChange={setRecord} /></Row>
      </div>
      <div className="card list"><button className="list-row" onClick={() => go({ name: 'numbers' })}><span className="icon-tile plain"><Hash size={17} /></span><span className="grow"><b>New to punch numbers?</b><span className="small muted">See what 1 to 6 mean</span></span><ChevronRight size={18} className="chev" /></button></div>
    </Page>
  );
}

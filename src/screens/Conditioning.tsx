import { useEffect, useState } from 'react';
import { Check, ChevronRight, Smartphone, Wind } from 'lucide-react';
import { useStore } from '../app/store';
import { blockMinutes, type Block } from '../engine/adaptive';
import { EXERCISES, type ExerciseId } from '../engine/repCounters';
import { getKV, setKV } from '../data/db';
import { useCoachData } from '../data/coachData';
import { Page, Seg } from '../ui/components';
import { Live } from './Live';
import { WorkoutRunner } from './lazy';

type Pick = Exclude<ExerciseId, 'jumpRope'>;
const IDS: Pick[] = ['pushup', 'squat', 'burpee', 'jumpingJack', 'plank'];
const OPTS: Record<Pick, number[]> = { pushup: [5, 10, 15, 20, 30], squat: [10, 15, 20, 30], burpee: [5, 10, 15, 20], jumpingJack: [20, 30, 50], plank: [30, 45, 60, 90] };
const START: Record<Pick, number> = { pushup: 15, squat: 20, burpee: 10, jumpingJack: 30, plank: 45 };
interface Saved { targets: Record<Pick, number>; chosen: Pick[] }

export function Conditioning() {
  const { back } = useStore();
  const data = useCoachData();
  const [cfg, setCfg] = useState<Saved>({ targets: START, chosen: ['pushup', 'squat', 'burpee'] });
  const [run, setRun] = useState<Block[] | null>(null);
  useEffect(() => {
    let on = true;
    getKV<Saved | null>('conditioningCfg', null).then((c) => {
      if (!on || !c || !Array.isArray(c.chosen)) return;
      const targets = Object.fromEntries(IDS.map((id) => [id, OPTS[id].includes(c.targets?.[id]) ? c.targets[id] : START[id]])) as Saved['targets'];
      setCfg({ targets, chosen: IDS.filter((id) => c.chosen.includes(id)) });
    });
    return () => { on = false; };
  }, []);
  const set = (p: Partial<Saved>) => { const n = { ...cfg, ...p }; setCfg(n); setKV('conditioningCfg', n).catch(() => {}); };
  if (run) return <Live onLeave={back}><WorkoutRunner blocks={run} level={data.difficulty.level} title={run[0].title} type="conditioning" onExit={back} /></Live>;
  // Side-view and front-view exercises grouped, so the phone moves as little as possible.
  const order = [...cfg.chosen].sort((a, b) => Number(EXERCISES[a].view === 'side') - Number(EXERCISES[b].view === 'side') || IDS.indexOf(a) - IDS.indexOf(b));
  const block: Block = { kind: 'conditioning', title: 'Conditioning', items: order.map((id) => ({ id, target: cfg.targets[id] })) };
  const moves = order.filter((id, i) => i > 0 && EXERCISES[id].view !== EXERCISES[order[i - 1]].view).length;
  return (
    <Page title="Conditioning" footer={<button className="btn primary big block" disabled={!order.length} onClick={() => setRun([block])}>{order.length ? `Start · about ${Math.max(1, Math.round(blockMinutes(block)))} min` : 'Choose an exercise'}</button>}>
      <p className="lead">Only clean reps count. If one’s off, the coach says why and you do it again.</p>
      <div className="stack">
        {IDS.map((id) => {
          const e = EXERCISES[id], on = cfg.chosen.includes(id);
          return (
            <section key={id} className={`card pick-card ${on ? 'on' : ''}`}>
              <button className="pick-head" role="checkbox" aria-checked={on} onClick={() => set({ chosen: on ? cfg.chosen.filter((x) => x !== id) : [...cfg.chosen, id] })}>
                <span className="tick">{on && <Check size={16} strokeWidth={3.2} />}</span><b className="grow">{e.name}</b>
                <span className="small muted num">{on ? `${cfg.targets[id]} ${id === 'plank' ? 's' : 'reps'}` : e.view === 'side' ? 'Phone at your side' : 'Phone in front'}</span>
              </button>
              {on && (<div className="pick-body">
                <Seg label={`${e.name} target`} value={cfg.targets[id]} options={OPTS[id].map((n) => ({ v: n, l: id === 'plank' ? `${n} s` : String(n) }))} onChange={(v) => set({ targets: { ...cfg.targets, [id]: v } })} />
                <div className="small muted place"><Smartphone size={15} /> <span>{e.placement}</span></div>
              </div>)}
            </section>
          );
        })}
      </div>
      {moves > 0 && <p className="small muted">You’ll move the phone once. The coach tells you when.</p>}
      <div className="card list"><button className="list-row" onClick={() => setRun([{ kind: 'rope', title: 'Jump rope', intervals: 5, workSec: 60, restSec: 30 }])}><span className="icon-tile plain"><Wind size={17} /></span><span className="grow"><b>Jump rope instead</b><span className="small muted">5 × 1 min, 30 s rest, jumps counted</span></span><ChevronRight size={18} className="chev" /></button></div>
    </Page>
  );
}

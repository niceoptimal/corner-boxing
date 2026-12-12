import { Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useStore } from '../app/store';
import { EXERCISES, type ExerciseId } from '../engine/repCounters';
import type { Block } from '../engine/adaptive';
import { WorkoutRunner } from '../session/WorkoutRunner';
import { Page, Seg } from '../ui/components';
import { useCoachData } from './useCoachData';

const DEFAULTS: Record<ExerciseId, number> = { pushup: 15, squat: 20, burpee: 10, jumpingJack: 30, plank: 45, jumpRope: 0 };

export function Conditioning() {
  const { back } = useStore();
  const data = useCoachData();
  const [targets, setTargets] = useState(DEFAULTS);
  const [chosen, setChosen] = useState<ExerciseId[]>(['pushup', 'squat', 'burpee']);
  const [run, setRun] = useState<Block[] | null>(null);
  if (run) return <WorkoutRunner blocks={run} level={data.difficulty.level} title="Conditioning" type="conditioning" onExit={back} />;
  const toggle = (id: ExerciseId) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return (
    <Page title="Conditioning">
      <p className="muted">Every rep is checked. Flawed reps don’t count — the coach tells you why and you go again. Hands above your head for 2 s if you’re gassed.</p>
      <div className="stack">
        {(['pushup', 'squat', 'burpee', 'jumpingJack', 'plank'] as ExerciseId[]).map((id) => {
          const e = EXERCISES[id];
          const on = chosen.includes(id);
          const opts = id === 'plank' ? [30, 45, 60, 90] : id === 'jumpingJack' ? [20, 30, 50] : id === 'burpee' ? [5, 10, 15, 20] : [10, 15, 20, 30];
          return (
            <div key={id} className="card tight" style={{ borderColor: on ? 'var(--accent)' : undefined }}>
              <div className="row"><button className={`toggle ${on ? 'on' : ''}`} onClick={() => toggle(id)} aria-label={e.name} /><b className="grow">{e.name}</b><span className="chip">{e.view} view</span></div>
              {on && (<>
                <div style={{ marginTop: 10 }}><Seg value={targets[id]} options={opts.map((n) => ({ v: n, l: id === 'plank' ? `${n}s` : String(n) }))} onChange={(v) => setTargets({ ...targets, [id]: v })} /></div>
                <div className="small muted row" style={{ marginTop: 8, gap: 6 }}><Smartphone size={14} /> {e.placement}</div>
              </>)}
            </div>
          );
        })}
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn" onClick={() => setRun([{ kind: 'rope', title: 'Jump rope', intervals: 5, workSec: 60, restSec: 30 }])}>Rope intervals</button>
        <button className="btn primary big grow" disabled={!chosen.length} onClick={() => setRun([{ kind: 'conditioning', title: 'Conditioning', items: chosen.map((id) => ({ id, target: targets[id] })) }])}>Start</button>
      </div>
    </Page>
  );
}

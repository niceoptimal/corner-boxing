import { useMemo, useState } from 'react';
import { useStore } from '../app/store';
import { blockMinutes, generateWorkout } from '../engine/adaptive';
import { EXERCISES } from '../engine/repCounters';
import { WorkoutRunner } from '../session/WorkoutRunner';
import { Page, Seg, Toggle } from '../ui/components';
import { useCoachData } from './useCoachData';

export function Today() {
  const { settings, updateSettings, back } = useStore();
  const data = useCoachData();
  const [seed, setSeed] = useState(() => Date.now());
  const [running, setRunning] = useState(false);
  const [record, setRecord] = useState(settings.recordDrills);
  const plan = useMemo(() => generateWorkout({ minutes: settings.sessionMinutes, level: data.difficulty.level, skills: data.skills, weakPoints: data.weak, seed }),
    [settings.sessionMinutes, data, seed]);
  if (running) return <WorkoutRunner blocks={plan.blocks} level={plan.level} title="Today’s workout" type="workout" weakPoints={data.weak} record={record} onExit={back} />;
  return (
    <Page title="Today’s workout">
      <Seg value={settings.sessionMinutes} options={[30, 35, 40, 45].map((m) => ({ v: m as 30, l: `${m} min` }))} onChange={(v) => updateSettings({ sessionMinutes: v })} />
      {plan.focus.length > 0 && (
        <div className="card tight" style={{ marginTop: 14, borderColor: 'var(--accent)' }}>
          <div className="small muted" style={{ textTransform: 'uppercase', fontWeight: 800, letterSpacing: '.08em' }}>Weighted toward</div>
          {plan.focus.map((f) => <div key={f} style={{ fontWeight: 700, marginTop: 4 }}>• {f}</div>)}
        </div>
      )}
      <h2>The plan <span className="tag muted small">≈ {plan.estMinutes} min · level {plan.level.toFixed(1)}</span></h2>
      <div className="stack">
        {plan.blocks.map((b, i) => (
          <div key={i} className="card tight row">
            <div className="huge" style={{ fontSize: 28, color: 'var(--accent)', width: 34 }}>{i + 1}</div>
            <div className="grow">
              <b>{b.title}</b>
              <div className="small muted">{describe(b)}</div>
            </div>
            <span className="chip">{Math.round(blockMinutes(b))}′</span>
          </div>
        ))}
      </div>
      <div className="setting" style={{ marginTop: 10 }}><div className="label"><b>Record drills</b><span>Saved on this phone only</span></div><Toggle on={record} onChange={setRecord} /></div>
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn" onClick={() => setSeed(Date.now())}>Shuffle</button>
        <button className="btn primary big grow" onClick={() => setRunning(true)}>Start workout</button>
      </div>
      <p className="muted small">Hands-free: hold both hands above your head for 2 s if you’re gassed. Step out of frame for 3 s to pause.</p>
    </Page>
  );
}

function describe(b: ReturnType<typeof generateWorkout>['blocks'][number]): string {
  switch (b.kind) {
    case 'rope': return `${b.intervals} × ${b.workSec}s skipping, ${b.restSec}s rest`;
    case 'drill': return b.drill.criteria + (b.drill.why ? ` — ${b.drill.why}` : '');
    case 'pads': return `${b.rounds} × ${b.roundSec / 60} min, ${b.restSec}s rest`;
    case 'shadow': return `${b.rounds} × ${b.roundSec / 60} min, ${b.restSec}s rest`;
    case 'conditioning': return b.items.map((i) => `${EXERCISES[i.id].name} ${i.target}${i.id === 'plank' ? 's' : ''}`).join(' · ');
    case 'cooldown': return b.stretches.map((s) => s.name).join(' · ');
  }
}

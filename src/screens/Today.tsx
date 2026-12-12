import { useMemo, useState } from 'react';
import { Crosshair, Dumbbell, Footprints, Hand, Shuffle, Sparkles, Swords, Target, Wind, type LucideIcon } from 'lucide-react';
import { useStore } from '../app/store';
import { blockMinutes, generateWorkout } from '../engine/adaptive';
import { EXERCISES } from '../engine/repCounters';
import { WorkoutRunner } from '../session/WorkoutRunner';
import { Page, Seg, Toggle } from '../ui/components';
import { useCoachData } from './useCoachData';

type Block = ReturnType<typeof generateWorkout>['blocks'][number];
const KIND: Record<Block['kind'], { icon: LucideIcon; label: string; color: string }> = {
  rope: { icon: Footprints, label: 'Warm-up', color: 'var(--info)' },
  drill: { icon: Target, label: 'Drill', color: 'var(--accent)' },
  pads: { icon: Crosshair, label: 'Pads', color: 'var(--accent)' },
  shadow: { icon: Swords, label: 'Shadow', color: 'var(--accent)' },
  conditioning: { icon: Dumbbell, label: 'Conditioning', color: 'var(--warn)' },
  cooldown: { icon: Wind, label: 'Cool-down', color: 'var(--good)' },
};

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
      <div className="card summary-strip">
        <div><div className="v num">{plan.estMinutes}</div><div className="k">minutes</div></div>
        <div><div className="v num">{plan.blocks.length}</div><div className="k">blocks</div></div>
        <div><div className="v num">{plan.level.toFixed(1)}</div><div className="k">level</div></div>
      </div>
      <Seg value={settings.sessionMinutes} options={[30, 35, 40, 45].map((m) => ({ v: m as 30, l: `${m} min` }))} onChange={(v) => updateSettings({ sessionMinutes: v })} />
      {plan.focus.length > 0 && (
        <div className="card tight focus-card">
          <span className="icon-tile"><Sparkles size={18} /></span>
          <div className="grow">
            <div className="eyebrow accent">Built around your weak points</div>
            <div style={{ fontWeight: 600, marginTop: 3 }}>{plan.focus.join(' · ')}</div>
          </div>
        </div>
      )}
      <div className="section-title"><h2>The plan</h2></div>
      <div className="timeline">
        {plan.blocks.map((b, i) => {
          const k = KIND[b.kind];
          return (
            <div key={i} className="tl-item">
              <div className="tl-rail"><span className="tl-dot" style={{ color: k.color }}><k.icon size={18} strokeWidth={2.2} /></span></div>
              <div className="card tight tl-card">
                <div className="row" style={{ alignItems: 'baseline' }}>
                  <div className="grow"><div className="eyebrow" style={{ color: k.color }}>{k.label}</div><div className="tl-title">{b.title}</div></div>
                  <span className="tl-min num">{Math.max(1, Math.round(blockMinutes(b)))}<small>min</small></span>
                </div>
                <div className="small muted" style={{ marginTop: 4, lineHeight: 1.45 }}>{describe(b)}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="card tight" style={{ marginTop: 14 }}>
        <div className="setting"><div className="label"><b>Record drills</b><span>Saved on this phone only</span></div><Toggle on={record} onChange={setRecord} /></div>
      </div>
      <div className="card tight note-card" style={{ marginTop: 10 }}>
        <Hand size={18} className="ic" />
        <div>Hands-free: hold both hands above your head for 2 s if you’re gassed. Step out of frame for 3 s to pause.</div>
      </div>
      <div className="sticky-cta row">
        <button className="btn" style={{ padding: '18px' }} aria-label="Shuffle plan" onClick={() => setSeed(Date.now())}><Shuffle size={20} /></button>
        <button className="btn primary big grow" onClick={() => setRunning(true)}>Start workout</button>
      </div>
    </Page>
  );
}

function describe(b: Block): string {
  switch (b.kind) {
    case 'rope': return `${b.intervals} × ${b.workSec} s skipping, ${b.restSec} s rest`;
    case 'drill': return b.drill.criteria + (b.drill.why ? `. ${b.drill.why[0].toUpperCase()}${b.drill.why.slice(1)}` : '');
    case 'pads': return `${b.rounds} × ${b.roundSec / 60} min rounds, ${b.restSec} s rest`;
    case 'shadow': return `${b.rounds} × ${b.roundSec / 60} min rounds, ${b.restSec} s rest`;
    case 'conditioning': return b.items.map((i) => `${EXERCISES[i.id].name} ${i.target}${i.id === 'plank' ? ' s' : ''}`).join(' · ');
    case 'cooldown': return b.stretches.map((s) => s.name).join(' · ');
  }
}

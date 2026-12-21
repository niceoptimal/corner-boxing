import { useMemo, useState } from 'react';
import { Check, ChevronRight, Crosshair, Dumbbell, Flag, Footprints, Hand, Shuffle, HandFist, Target, Wind, type LucideIcon } from 'lucide-react';
import { useStore } from '../app/store';
import { blockMinutes, generateWorkout, type WorkoutPlan } from '../engine/adaptive';
import { campDay, campWorkout, PHASE } from '../engine/fightCamp';
import { EXERCISES } from '../engine/repCounters';
import { useCoachData } from '../data/coachData';
import { sameDay } from '../data/progress';
import { Page, Row, Seg, Toggle, plural } from '../ui/components';
import { toast } from '../ui/sheet';
import { Live } from './Live';
import { WorkoutRunner } from './lazy';
import { weakName } from './progressStats';

type Block = WorkoutPlan['blocks'][number];
const KIND: Record<Block['kind'], { icon: LucideIcon; label: string; color: string }> = {
  rope: { icon: Footprints, label: 'Warm-up', color: 'var(--info)' },
  drill: { icon: Target, label: 'Drill', color: 'var(--accent)' },
  pads: { icon: Crosshair, label: 'Pads', color: 'var(--accent)' },
  shadow: { icon: HandFist, label: 'Shadow', color: 'var(--accent)' },
  conditioning: { icon: Dumbbell, label: 'Conditioning', color: 'var(--warn)' },
  cooldown: { icon: Wind, label: 'Cool-down', color: 'var(--good)' },
};

// The plan belongs to the day: leaving and coming back shows the same one, unless you shuffle it.
const dayNo = () => { const n = new Date(); return n.getFullYear() * 10000 + (n.getMonth() + 1) * 100 + n.getDate(); };
const readSeed = () => { try { const p = JSON.parse(localStorage.getItem('corner.plan') ?? 'null'); if (p?.day === dayNo() && Number.isFinite(p.seed)) return p.seed as number; } catch { /* storage blocked */ } return dayNo(); };
const exercisesOf = (p: WorkoutPlan) => p.blocks.flatMap((b) => (b.kind === 'conditioning' ? b.items.map((i) => i.id) : [])).sort().join();

export function Today() {
  const { settings, updateSettings, back, go } = useStore();
  const data = useCoachData();
  const [seed, setSeed] = useState(readSeed);
  const [running, setRunning] = useState(false);
  const day = dayNo(), cd = data.camp ? campDay(data.camp, Date.now()) : null, phase = cd && cd.phase !== 'over' ? cd.phase : null;
  const build = (sd: number) => {
    const p = generateWorkout({ minutes: settings.sessionMinutes, level: data.difficulty.level, skills: data.skills, weakPoints: data.weak, seed: sd });
    return data.camp ? campWorkout(p, data.camp, Date.now()) : p;
  };
  const plan = useMemo(() => build(seed), [settings.sessionMinutes, data.difficulty, data.skills, data.weak, data.camp, day, seed]); // eslint-disable-line react-hooks/exhaustive-deps
  // What was started is what gets finished, even when the results refresh the data mid-summary.
  const [run, setRun] = useState<WorkoutPlan | null>(null);
  if (running && run) return <Live what="workout" onLeave={back}><WorkoutRunner blocks={run.blocks} level={run.level} title={phase === 'night' ? 'Fight night' : 'Today’s workout'} type="workout" weakPoints={data.weak} record={settings.recordDrills} onExit={back} /></Live>;

  const shuffle = () => {
    const was = exercisesOf(plan);
    let sd = Date.now() % 1_000_000_000;
    for (let i = 0; i < 12 && exercisesOf(build(sd)) === was; i++) sd += 7919;
    try { localStorage.setItem('corner.plan', JSON.stringify({ day: dayNo(), seed: sd })); } catch { /* storage blocked */ }
    setSeed(sd);
    toast('New conditioning exercises');
  };
  const done = data.sessions.some((s) => s.type === 'workout' && sameDay(s.date, Date.now()));
  const focus = data.weak.slice(0, 3).map((w) => weakName(w.id, w.label));
  return (
    <Page title={phase === 'night' ? 'Fight night' : 'Today’s workout'} footer={<button className="btn primary big block" onClick={() => { setRun(plan); setRunning(true); }}>{done ? 'Go again' : phase === 'night' ? 'Ring the bell' : 'Start workout'}</button>}>
      {done && <div className="card tight note-card good-note"><Check size={18} className="ic" /><div>You’ve already done today’s workout. Going again is fine, so is resting.</div></div>}
      {phase !== 'eve' && phase !== 'night' && <Seg label="Workout length" value={settings.sessionMinutes} options={([30, 35, 40, 45] as const).map((m) => ({ v: m, l: `${m} min` }))} onChange={(v) => updateSettings({ sessionMinutes: v })} />}
      {phase && cd && (
        <button className="notice camp-note" onClick={() => go({ name: 'camp' })}>
          <span className="icon-tile"><Flag size={19} /></span>
          <span className="grow"><b>{phase === 'night' ? 'Fight night' : `Fight camp · ${PHASE[phase].name}`}</b><span className="small muted">{PHASE[phase].text}</span></span>
          <ChevronRight size={18} className="chev" />
        </button>
      )}
      <p className="lead">{phase === 'taper' || phase === 'eve' || phase === 'night' ? <>Shorter than usual on purpose.</> : focus.length
        ? <>Built around what needs work: <b>{focus.join(', ')}</b>.</>
        : 'A balanced session while the coach gets to know you. After a few, it starts targeting your weak points.'}</p>
      <div className="section-title"><h2>The plan</h2><span className="muted small num">{plural(plan.blocks.length, 'block')} · about {plan.estMinutes} min</span></div>
      <ol className="timeline">
        {plan.blocks.map((b, i) => {
          const k = KIND[b.kind];
          return (
            <li key={i} className="tl-item">
              <div className="tl-rail"><span className="tl-dot" style={{ color: k.color }}><k.icon size={18} strokeWidth={2.2} /></span></div>
              <div className="tl-card">
                <div className="row top">
                  <div className="grow">{!b.title.toLowerCase().includes(k.label.toLowerCase()) && <div className="tl-kind">{k.label}</div>}<div className="tl-title">{b.title}</div></div>
                  {b.kind === 'conditioning' && <button className="mini-btn" onClick={shuffle}><Shuffle size={15} /> Swap</button>}
                  <span className="tl-min num">{Math.max(1, Math.round(blockMinutes(b)))}<small>min</small></span>
                </div>
                <div className="small muted">{describe(b)}</div>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="card">
        <Row label="Film my sessions" hint="See your mistakes punished on your own video. It stays on this phone"><Toggle label="Film my sessions" on={settings.recordDrills} onChange={(v) => updateSettings({ recordDrills: v })} /></Row>
      </div>
      <div className="card tight note-card"><Hand size={18} className="ic" /><div><b>No need to touch the phone.</b> Step out of view for 3 seconds to pause. Worn out? Hold both hands above your head for 2 seconds and the coach gives you a break.</div></div>
    </Page>
  );
}

const mins = (s: number) => (s % 60 ? `${s} s` : `${s / 60} min`);
function describe(b: Block): string {
  switch (b.kind) {
    case 'rope': return `${b.intervals} × ${b.workSec} s skipping, ${b.restSec} s rest. No rope? Bounce on your toes.`;
    case 'drill': return `${b.drill.criteria.replace('crosss', 'crosses')}.`;
    case 'pads': case 'shadow': return `${b.rounds} × ${mins(b.roundSec)}, ${b.restSec} s rest`;
    case 'conditioning': return b.items.map((i) => `${EXERCISES[i.id].name} ${i.target}${i.id === 'plank' ? ' s' : ''}`).join(' · ');
    case 'cooldown': return b.stretches.map((s) => s.name).join(' · ');
  }
}

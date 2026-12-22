// First launch: welcome → stance → set-up tips → calibration → placement test → result.
// Opened again from Settings or Lessons, it goes straight to the placement test.
import { silentHint } from '../lib/native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Hand, Lock, ScanLine, Smartphone, Volume2 } from 'lucide-react';
import { useStore } from '../app/store';
import { TRACKS } from '../content/lessons';
import { setKV } from '../data/db';
import { START_LEVEL } from '../data/normalize';
import { finishSession } from '../data/progress';
import { distance } from '../data/settings';
import { MetricsCollector, avgGuardReturn, overallCleanPct } from '../engine/metrics';
import { scorePlacement, type Placement } from '../engine/placement';
import { Coach } from '../session/coach';
import type { SessionCtx } from '../session/common';
import { StartGate } from '../session/StartGate';
import { CountUp, Page, Stat, pct } from '../ui/components';
import type { DemoMove } from '../ui/StickFigure';
import { toast } from '../ui/sheet';
import { Live } from './Live';
import { CalibrationRunner, Demo3D, PadsRunner } from './lazy';

type Step = 'welcome' | 'stance' | 'setup' | 'test' | 'calibrate' | 'assess' | 'result' | 'unclear';
const HERO: DemoMove[] = ['jab', 'cross', 'leadHook', 'rearUppercut'];
const GUARD: DemoMove[] = ['guard'];
const COMBOS = 12;

export function Onboarding() {
  const { settings, updateSettings, saveCalib, go, back, calib } = useStore();
  const returning = useRef(settings.onboarded).current;
  const [step, setStep] = useState<Step>(returning ? 'test' : 'welcome');
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [metrics, setMetrics] = useState(() => new MetricsCollector());
  const coach = useRef(new Coach(settings.verbosity)).current;
  const [intensity, setIntensity] = useState(1);
  const started = useRef(0), busy = useRef(false);
  const ctx: SessionCtx = useMemo(() => ({ metrics, coach, intensity, setIntensity, level: 5, record: false }), [metrics, coach, intensity]);
  const calibrated = !!calib && calib.stance === settings.stance;
  const home = returning ? 'test' : 'setup';
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.closest('.page')?.scrollTo({ top: 0 }); }, [step]);

  const leave = () => { updateSettings({ onboarded: true }); if (returning) back(); else go({ name: 'home' }); };
  const assess = () => { setMetrics(new MetricsCollector()); setIntensity(1); started.current = Date.now(); busy.current = false; setStep('assess'); };
  const finishAssessment = async () => {
    if (busy.current) return;
    busy.current = true;
    const m = metrics.m;
    // Too little seen to judge: say so, instead of handing out a made-up level.
    const judged = Object.values(m.punches).reduce((a, s) => a + s.clean + s.flawed, 0);
    if (m.combos.total < COMBOS / 2 || judged < 8) { setStep('unclear'); return; }
    const p = scorePlacement({
      punchClean: overallCleanPct(m), comboClean: m.combos.total ? m.combos.clean / m.combos.total : null,
      headSuccess: m.head.called ? m.head.success / m.head.called : null, guardReturnMs: avgGuardReturn(m), combos: m.combos.total,
    });
    setPlacement(p);
    setStep('result');
    try {
      await setKV('difficulty', { level: p.level });
      await setKV('placement', { ...p, date: Date.now() });
      await finishSession({ date: started.current, type: 'placement', title: 'Placement test', durationSec: Math.round((Date.now() - started.current) / 1000), metrics: m, notes: [p.summary], level: p.level }, { adapt: false });
    } catch { toast('Couldn’t save your placement. Your phone’s storage may be full.', 'bad'); }
  };

  if (step === 'calibrate') return (
    <Live key="cal" what="calibration" onLeave={() => setStep(home)}>
      <StartGate title="Calibration" onCancel={() => setStep(home)}>
        <CalibrationRunner onCancel={() => setStep(home)} onDone={async (c) => { try { await saveCalib(c); } catch { toast('Calibration couldn’t be saved', 'bad'); } setStep('test'); }} />
      </StartGate>
    </Live>
  );
  if (step === 'assess') return (
    <Live key="test" what="test" onLeave={() => setStep('test')}>
      <StartGate title="Placement test" sub={`${COMBOS} combos from the coach, some with punches coming back at you.`} onCancel={() => setStep('test')}>
        <PadsRunner ctx={ctx} cfg={{ rounds: 1, roundSec: 600, restSec: 0, fixedCombos: COMBOS, placement: true, title: 'Placement' }} onDone={finishAssessment} />
      </StartGate>
    </Live>
  );

  const south = settings.stance === 'southpaw';
  if (step === 'welcome') return (
    <div className="page ui welcome">
      <div className="page-inner" ref={top}>
        <div className="welcome-hero"><Demo3D compact moves={HERO} height={360} /></div>
        <h1 className="wordmark-xl">CORNER<i>.</i></h1>
        <p className="welcome-tag">A boxing coach that watches you.</p>
        <p className="lead">Your phone’s camera reads your punches, your guard and your head movement. Throw it sloppy and you’ll throw it again.</p>
        <div className="welcome-foot">
          <button className="btn primary big block" onClick={() => setStep('stance')}>Get started <ArrowRight size={20} /></button>
          <div className="foot-note"><Lock size={13} /> No account. Nothing leaves this phone.</div>
        </div>
      </div>
    </div>
  );
  if (step === 'stance') return (
    <Page key="stance" title="Your stance" onBack={() => setStep('welcome')} footer={<button className="btn primary big block" onClick={() => setStep('setup')}>Continue</button>}>
      <div ref={top} /><Steps n={1} />
      <p className="lead">Which foot goes in front? If you’re new, keep your writing hand at the back.</p>
      <div className="card lesson-demo"><Demo3D compact moves={GUARD} southpaw={south} height={Math.round(Math.min(250, Math.max(130, innerHeight - 490)))} /></div>
      <div className="choice" role="radiogroup" aria-label="Stance">
        {([['orthodox', 'Orthodox', 'Left foot forward. Usual for right-handers.'], ['southpaw', 'Southpaw', 'Right foot forward. Usual for left-handers.']] as const).map(([v, l, d]) => (
          <button key={v} role="radio" aria-checked={settings.stance === v} className={settings.stance === v ? 'on' : ''} onClick={() => updateSettings({ stance: v })}><span className="tick">{settings.stance === v && <Check size={16} strokeWidth={3.2} />}</span><span className="grow"><b>{l}</b><span className="small muted">{d}</span></span></button>
        ))}
      </div>
    </Page>
  );
  if (step === 'setup') return (
    <Page key="setup" title="Set up your spot" onBack={() => setStep('stance')} footer={<><button className="btn primary big block" onClick={() => setStep(calibrated ? 'test' : 'calibrate')}>{calibrated ? 'Continue' : 'Calibrate, 2 min'}</button><button className="btn ghost block" onClick={leave}>I’ll do this later</button></>}>
      <div ref={top} /><Steps n={2} />
      <div className="welcome-list">
        <div className="wl"><span className="icon-tile"><Smartphone size={19} /></span><div><b>Prop the phone {distance(2.5, settings.units)} away</b><span>Screen facing you, about waist height. Head to hips in view is enough.</span></div></div>
        <div className="wl"><span className="icon-tile"><Volume2 size={19} /></span><div><b>Turn the sound up</b><span>The coach calls everything out loud, so you don’t need to read the screen. {silentHint}</span></div></div>
        <div className="wl"><span className="icon-tile"><Hand size={19} /></span><div><b>Gloves are fine</b><span>The camera follows your wrists and elbows, not your fingers.</span></div></div>
        <div className="wl"><span className="icon-tile"><ScanLine size={19} /></span><div><b>Then calibrate</b><span>Hold your guard, throw 5 of each punch, and the app learns your reach.</span></div></div>
      </div>
    </Page>
  );
  if (step === 'test') return (
    <Page key="placement" title="Placement test" onBack={returning ? undefined : () => setStep('setup')} footer={<><button className="btn primary big block" onClick={assess}>Start the test</button>{returning ? (!calibrated && <button className="btn ghost block" onClick={() => setStep('calibrate')}>Calibrate first (recommended)</button>) : <button className="btn ghost block" onClick={leave}>Skip and start at level {START_LEVEL}</button>}</>}>
      <div ref={top} />{!returning && <Steps n={3} />}
      <p className="lead">{returning ? 'Do this again if the level feels wrong.' : 'Last step.'} The coach calls {COMBOS} combos. How cleanly you throw them sets your level and which lessons you can skip.</p>
      <ul className="how"><li><b>Throw each combo once</b> when you hear it, then back to guard.</li><li><b>Some punches come back.</b> Slip them or roll under.</li><li><b>No pass or fail.</b> The level keeps adjusting after every session.</li></ul>
      {returning && <p className="small muted">This replaces your current level. Your history stays.</p>}
    </Page>
  );
  if (step === 'unclear' || !placement) return (
    <Page key="unclear" title="Placement test" onBack={() => setStep('test')} footer={<><button className="btn primary big block" onClick={assess}>Try again</button><button className="btn ghost block" onClick={leave}>{returning ? 'Keep my current level' : `Skip and start at level ${START_LEVEL}`}</button></>}>
      <div ref={top} />
      <p className="lead">There wasn’t enough to judge you fairly, so your level hasn’t changed.</p>
      <ul className="how"><li>Finish at least half of the {COMBOS} combos.</li><li>Keep your head, hands and hips in view.</li><li>Face the light, with no bright window behind you.</li></ul>
    </Page>
  );
  const m = metrics.m, skipped = placement.skipTracks.map((id) => TRACKS.find((t) => t.id === id)?.title).filter(Boolean);
  return (
    <Page key="result" title="Your level" onBack={leave} footer={<button className="btn primary big block" onClick={leave}>{returning ? 'Done' : 'Let’s go'}</button>}>
      <div ref={top} />
      <div className="level-hero"><span className="n"><CountUp value={placement.level} fmt={(v) => v.toFixed(1)} /></span><span className="muted">out of 10</span></div>
      <p className="lead center">{placement.summary}</p>
      <div className="card kpis three"><Stat v={pct(overallCleanPct(m))} k="Clean" /><Stat v={`${m.combos.clean}/${m.combos.total}`} k="Combos" /><Stat v={m.head.called ? `${m.head.success}/${m.head.called}` : '—'} k="Dodged" /></div>
      {skipped.length > 0 && <div className="card tight note-card good-note"><Check size={18} className="ic" /><div>You can skip <b>{skipped.join(' and ')}</b>. They stay open in Lessons if you want them.</div></div>}
      <p className="small muted">The level rises when you’re clean and drops when you’re struggling, after every session.</p>
    </Page>
  );
}

function Steps({ n }: { n: number }) {
  return <div className="steps" role="img" aria-label={`Step ${n} of 3`}>{[1, 2, 3].map((i) => <i key={i} className={i <= n ? 'on' : ''} />)}</div>;
}

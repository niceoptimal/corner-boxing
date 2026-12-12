// First launch: welcome → stance → calibration → placement assessment → result.
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { MetricsCollector, avgGuardReturn, overallCleanPct } from '../engine/metrics';
import { scorePlacement, type Placement } from '../engine/placement';
import { setKV } from '../data/db';
import { finishSession } from '../data/progress';
import { CalibrationRunner } from '../session/CalibrationRunner';
import { PadsRunner } from '../session/PadsRunner';
import { StartGate } from '../session/StartGate';
import { Coach } from '../session/coach';
import type { SessionCtx } from '../session/common';
import { Seg } from '../ui/components';
import { distance } from '../data/settings';

export function Onboarding() {
  const { settings, updateSettings, saveCalib, go, calib } = useStore();
  const [step, setStep] = useState<'welcome' | 'calibrate' | 'assess' | 'result'>('welcome');
  const [placement, setPlacement] = useState<Placement | null>(null);
  const metrics = useRef(new MetricsCollector()).current;
  const coach = useRef(new Coach(settings.verbosity)).current;
  const [intensity, setIntensity] = useState(1);
  const started = useRef(Date.now());
  const ctx: SessionCtx = useMemo(() => ({ metrics, coach, intensity, setIntensity, level: 5, record: false }), [metrics, coach, intensity]);

  const finishAssessment = async () => {
    const m = metrics.m;
    const p = scorePlacement({
      punchClean: overallCleanPct(m), comboClean: m.combos.total ? m.combos.clean / m.combos.total : null,
      headSuccess: m.head.called ? m.head.success / m.head.called : null, guardReturnMs: avgGuardReturn(m),
    });
    await setKV('difficulty', { level: p.level });
    await setKV('placement', { ...p, date: Date.now() });
    await finishSession({ date: started.current, type: 'placement', title: 'Placement assessment', durationSec: Math.round((Date.now() - started.current) / 1000), metrics: m, notes: [p.summary], level: p.level }, { adapt: false });
    setPlacement(p);
    setStep('result');
  };

  if (step === 'calibrate') return (
    <StartGate title="Calibration" onCancel={() => setStep('welcome')}>
      <CalibrationRunner onCancel={() => setStep('welcome')} onDone={async (c) => { await saveCalib(c); started.current = Date.now(); setStep('assess'); }} />
    </StartGate>
  );
  if (step === 'assess') return (
    <StartGate title="Placement" sub="12 combos from the coach, some with punches coming back at you. Show me what you’ve got.">
      <PadsRunner ctx={ctx} cfg={{ rounds: 1, roundSec: 600, restSec: 0, fixedCombos: 12, title: 'Placement' }} onDone={finishAssessment} />
    </StartGate>
  );

  return (
    <div className="page">
      <div className="page-inner stack" style={{ gap: 16, paddingTop: 20 }}>
        {step === 'welcome' && (<>
          <div style={{ fontFamily: 'var(--display)', fontWeight: 900, fontStyle: 'italic', fontSize: 52, lineHeight: 0.9, letterSpacing: '-0.04em' }}>CORNER<span style={{ color: 'var(--accent)' }}>.</span></div>
          <p style={{ fontSize: 18 }}>Your camera coach. It watches your punches, guard and head movement, makes you redo the sloppy ones, and builds every session around your weak points.</p>
          <div className="card stack">
            <b>Before we start</b>
            <div className="small">• Gloves on is fine — tracking uses wrists and elbows only.</div>
            <div className="small">• Prop the phone {distance(2.5, settings.units)} away, screen facing you. Head to hips in view is enough; feet too is best.</div>
            <div className="small">• Sound on. The coach talks; timing cues are beeps.</div>
            <div className="small">• Everything stays on this phone. No account, no uploads.</div>
          </div>
          <div className="card">
            <div className="setting"><div className="label"><b>Stance</b></div>
              <Seg value={settings.stance} options={[{ v: 'orthodox', l: 'Orthodox' }, { v: 'southpaw', l: 'Southpaw' }]} onChange={(v) => updateSettings({ stance: v })} /></div>
          </div>
          <button className="btn primary big block" onClick={() => setStep(calib && calib.stance === settings.stance ? 'assess' : 'calibrate')}>{calib && calib.stance === settings.stance ? 'Start placement' : 'Calibrate (2 min)'}</button>
          {calib && <button className="btn block" onClick={() => setStep('calibrate')}>Recalibrate first</button>}
          <button className="btn ghost block" onClick={() => { updateSettings({ onboarded: true }); go({ name: 'home' }); }}>Skip for now</button>
        </>)}
        {step === 'result' && placement && (<>
          <div className="callout accent" style={{ fontSize: 44 }}>Placed</div>
          <div className="card row" style={{ justifyContent: 'space-around' }}>
            <div className="stat"><span className="v">{placement.level.toFixed(1)}</span><span className="k">starting level</span></div>
            <div className="stat"><span className="v">{Math.round((overallCleanPct(metrics.m) ?? 0) * 100)}%</span><span className="k">clean punches</span></div>
            <div className="stat"><span className="v">{metrics.m.combos.clean}/{metrics.m.combos.total}</span><span className="k">combos</span></div>
          </div>
          <p>{placement.summary}</p>
          {placement.skipTracks.length > 0 && <div className="card tight small">Tested out of: {placement.skipTracks.join(', ')}. They stay available in Lessons.</div>}
          <p className="muted small">Difficulty keeps adapting after every session: it rises when you’re clean and backs off when you’re struggling or gassed.</p>
          <button className="btn primary big block" onClick={() => { updateSettings({ onboarded: true }); go({ name: 'home' }); }}>Let’s go</button>
        </>)}
      </div>
    </div>
  );
}

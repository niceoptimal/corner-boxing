// Calibration: framing check → guard hold (3 s) → 5 of each punch → personal profile + kNN samples.
import { useRef, useState } from 'react';
import { useStore } from '../app/store';
import { CalibrationSession, PUNCHES_PER_TYPE, type CalibUi } from '../engine/calibration';
import { PUNCH_NAME, PUNCH_NUMBER } from '../engine/punchDetector';
import type { TrackerOutput } from '../engine/tracker';
import type { CalibrationProfile } from '../engine/types';
import { CameraStage, type StageApi } from './CameraStage';
import { Coach } from './coach';
import { Ring } from '../ui/components';
import { StickFigure } from '../ui/StickFigure';

export function CalibrationRunner({ onDone, onCancel }: { onDone: (c: CalibrationProfile) => void; onCancel: () => void }) {
  const { settings } = useStore();
  const coach = useRef(new Coach(settings.verbosity)).current;
  const cal = useRef(new CalibrationSession(settings.stance)).current;
  const [ui, setUi] = useState<CalibUi>({ step: 'framing', prompt: 'Step back until you’re in, head to hips', progress: 0 });
  const [flash, setFlash] = useState(0);
  const started = useRef(false);
  const finished = useRef(false);
  const lastUi = useRef(0);
  // Spoken guidance for when you're too far away to read the screen.
  const hint = useRef({ text: '', since: 0, saidAt: 0 });

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    if (!started.current) { started.current = true; coach.say('Calibration. Put the phone two to three metres away and step back until you’re in from your head to your hips. Feet in view is a bonus, not a must.', 'essential'); }
    if (finished.current) return;
    if (cal.step === 'punches') {
      for (const p of out.punches) if (cal.addPunch(p)) {
        coach.sfx.pop(); setFlash(performance.now());
        const n = cal.samples[cal.currentPunch ?? '']?.length ?? 0;
        if (n > 0 && n < 5) coach.say(String(n), 'essential', 'normal');
      }
    }
    const r = cal.update(out.t, out.frame, out.ff, out.quality);
    if (r.say) { coach.say(r.say, 'essential', 'urgent'); hint.current = { text: '', since: out.t, saidAt: out.t }; }
    else if ((r.step === 'framing' || r.step === 'guard') && r.progress === 0) {
      // A framing problem that lasts more than a moment gets said out loud, then repeated every 6 s.
      const h = hint.current;
      if (r.prompt !== h.text) { h.text = r.prompt; h.since = out.t; }
      else if (out.t - h.since > 1200 && out.t - h.saidAt > 6000) { h.saidAt = out.t; coach.say(r.prompt.replace(/…/g, ''), 'essential'); }
    }
    if (r.step === 'guard' && cal.partial === null && r.progress === 0 && ui.step !== 'guard') coach.sfx.beep();
    // Once the guard is recorded, use the personal thresholds for punch detection.
    if (cal.partial && !api.tracker.opts.calib) api.tracker.setCalibration(cal.partial);
    if (r.step === 'done' && !finished.current) {
      finished.current = true;
      coach.sfx.bell(1);
      const prof = cal.result();
      if (prof) setTimeout(() => onDone(prof), 1200);
    }
    if (out.t - lastUi.current > 100 || r.say) { lastUi.current = out.t; setUi(r); }
  };

  const punch = ui.punch;
  return (
    <CameraStage boxing gassedButton={false} onOutput={onOutput} messages={ui.step !== 'framing'}>
      <div className="hud">
        <div className="hud-top">
          <button className="btn ghost" onClick={onCancel}>‹ Cancel</button>
          <div className="pill"><div className="lbl">Calibration</div><div className="big">{ui.step === 'framing' ? '1/3' : ui.step === 'guard' ? '2/3' : '3/3'}</div></div>
        </div>
        <div className="hud-mid">
          {ui.step === 'framing' && (<>
            <Ring progress={ui.progress} size={Math.min(innerWidth, innerHeight) * 0.42} color={ui.progress > 0.95 ? 'var(--good)' : 'var(--warn)'} label={`${Math.round(ui.progress * 100)}%`} sub="in frame" />
            <div className="callout" style={{ marginTop: 16 }}>{ui.prompt}</div>
          </>)}
          {ui.step === 'guard' && (<>
            <Ring progress={ui.progress} size={Math.min(innerWidth, innerHeight) * 0.42} color="var(--good)" label={ui.progress > 0 ? `${Math.ceil(3 - ui.progress * 3)}` : '—'} sub="hold" />
            <div className="callout" style={{ marginTop: 16 }}>{ui.prompt}</div>
          </>)}
          {ui.step === 'punches' && punch && (<>
            <div className="callout accent">{PUNCH_NUMBER[punch]} · {PUNCH_NAME[punch]}</div>
            <div className="huge xl" style={{ color: performance.now() - flash < 300 ? 'var(--good)' : undefined }}>{ui.punchCount ?? 0}<span style={{ opacity: .4 }}>/{PUNCHES_PER_TYPE}</span></div>
            <div style={{ background: 'rgba(0,0,0,.5)', borderRadius: 16, padding: 6, marginTop: 8 }}><StickFigure moves={[punch]} southpaw={settings.stance === 'southpaw'} size={140} /></div>
          </>)}
          {ui.step === 'done' && <div className="callout good">Calibrated!</div>}
        </div>
        <div className="hud-bot">
          <span className="muted small">Gloves on is fine — only wrists and elbows are used.</span>
          {ui.step === 'punches' && <button className="btn" onClick={() => { const r = cal.skipPunchType(performance.now()); if (r) { setUi(r); if (r.say) coach.say(r.say, 'essential'); } }}>Skip this punch ›</button>}
        </div>
      </div>
    </CameraStage>
  );
}

// Calibration: framing check → guard hold (3 s) → 5 of each punch → personal profile + kNN samples.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { CalibrationSession, PUNCHES_PER_TYPE, type CalibUi } from '../engine/calibration';
import { PUNCH_NUMBER, sideName } from '../engine/punchDetector';
import type { TrackerOutput } from '../engine/tracker';
import type { CalibrationProfile, PunchBase } from '../engine/types';
import { CameraStage, type StageApi } from './CameraStage';
import { Coach } from './coach';
import { allowAutoPause, useTimers } from './common';
import { Ring } from '../ui/components';
import { Demo3D } from '../ui/Demo3D';

const fixPlural = (s: string) => s.replace(/crosss/g, 'crosses');

export function CalibrationRunner({ onDone, onCancel }: { onDone: (c: CalibrationProfile) => void; onCancel: () => void }) {
  const { settings } = useStore();
  const coach = useRef<Coach>(null as unknown as Coach);
  coach.current ??= new Coach(settings.verbosity);
  const calRef = useRef<CalibrationSession>(null as unknown as CalibrationSession);
  calRef.current ??= new CalibrationSession(settings.stance);
  const cal = calRef.current, say = coach.current;
  const name = (p: PunchBase) => sideName(p, settings.stance), many = (p: PunchBase) => (p === 'cross' ? 'crosses' : `${name(p)}s`);
  const [ui, setUi] = useState<CalibUi>({ step: 'framing', prompt: 'Step back until you’re in, head to hips', progress: 0 });
  const startedAt = useRef(0);
  const finished = useRef(false);
  const lastUi = useRef(0);
  const later = useTimers();
  // Spoken guidance for when you're too far away to read the screen.
  const hint = useRef({ text: '', since: 0, saidAt: 0 });
  const punchHint = useRef({ at: 0, wrong: 0 });

  useEffect(() => {
    say.say('Calibration. Step back two or three metres, until I can see you from your head to your hips.', 'essential');
    return () => say.stop();
  }, [say]);

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    allowAutoPause(api, false); // nothing here is against the clock
    if (!startedAt.current) startedAt.current = out.t;
    if (finished.current) return;
    // Let the explanation finish, and let you walk back, before judging the framing.
    if (cal.step === 'framing' && (out.t - startedAt.current < 3000 || say.freeInMs() > 250)) {
      if (out.t - lastUi.current > 150) { lastUi.current = out.t; setUi({ step: 'framing', prompt: out.quality.message ?? 'That’s it, stay there', progress: out.quality.framing * 0.9 }); }
      return;
    }
    if (cal.step === 'punches') {
      const label = cal.currentPunch!;
      const ph = punchHint.current;
      for (const p of out.punches) {
        ph.at = out.t;
        // Asked for means known, whether or not it was good enough for the profile.
        const asked = cal.currentPunch;
        if (asked) api.personal?.label(p, asked, 'calibration');
        if (cal.addPunch(p)) {
          ph.wrong = 0;
          say.sfx.pop({ base: label, speed: 0.9 });
          const n = cal.samples[label]?.length ?? 0;
          if (n > 0 && n < PUNCHES_PER_TYPE) say.say(String(n), 'essential', 'low');
        } else if (++ph.wrong >= 2) {
          ph.wrong = 0;
          say.say(`That didn’t look like a ${name(label)}. Full snap, then back to your guard.`, 'essential');
        }
      }
      if (out.t - ph.at > 8000 && say.freeInMs() === 0) {
        ph.at = out.t;
        const n = PUNCHES_PER_TYPE - (cal.samples[label]?.length ?? 0);
        say.say(n === 1 ? `One more ${name(label)}.` : `${n} ${many(label)} to go.`, 'essential');
      }
    }
    const r = cal.update(out.t, out.frame, out.ff, out.quality);
    r.prompt = fixPlural(r.prompt);
    if (r.say) {
      say.say(fixPlural(r.say), 'essential', 'urgent');
      hint.current = { text: '', since: out.t, saidAt: out.t };
      punchHint.current = { at: out.t + 2000, wrong: 0 };
      if (r.step === 'guard') say.sfx.beep(); else if (r.step === 'punches') say.sfx.good();
    } else if ((r.step === 'framing' || r.step === 'guard') && r.progress === 0) {
      // A framing problem that lasts more than a moment gets said out loud, then repeated every 6 s.
      const h = hint.current;
      if (r.prompt !== h.text) { h.text = r.prompt; h.since = out.t; }
      else if (out.t - h.since > 1200 && out.t - h.saidAt > 6000) { h.saidAt = out.t; say.say(r.prompt, 'essential'); }
    }
    // Once the guard is recorded, use the personal thresholds for punch detection.
    if (cal.partial && !api.tracker.opts.calib) api.tracker.setCalibration(cal.partial);
    if (r.step === 'done' && !finished.current) {
      finished.current = true;
      say.sfx.bell(1);
      const prof = cal.result();
      later(() => (prof ? onDone(prof) : onCancel()), Math.max(2600, Math.min(9000, say.freeInMs() + 400)));
    }
    if (out.t - lastUi.current > 100 || r.say || finished.current) { lastUi.current = out.t; setUi(r); }
  };

  const punch = ui.punch;
  // Must stay the same array between renders: a new one makes the demo rebuild its whole 3D scene.
  const moves = useMemo(() => (punch ? [punch] : []), [punch]);
  const size = Math.min(innerWidth * 0.78, innerHeight * 0.5);
  return (
    <CameraStage boxing gassedButton={false} onOutput={onOutput} messages={ui.step !== 'framing'}>
      <div className="hud">
        <div className="s-top">
          <button className="btn" onClick={onCancel}>‹ Cancel</button>
          <div className="r"><div className="s-lbl">Calibration</div><span className="s-clock" style={{ fontSize: 'min(13vw, 13vh)' }}>{ui.step === 'framing' ? '1/3' : ui.step === 'guard' ? '2/3' : '3/3'}</span></div>
        </div>
        <div className="hud-mid">
          {ui.step === 'framing' && (<>
            <Ring progress={ui.progress} size={size} color={ui.progress > 0.85 ? 'var(--good)' : 'var(--warn)'} label={`${Math.round(ui.progress * 100)}%`} sub="in frame" />
            <div className="s-sub" style={{ marginTop: 18 }}>{ui.prompt}</div>
          </>)}
          {ui.step === 'guard' && (<>
            <div className="s-ringbox"><Ring progress={ui.progress} size={size} color="var(--good)" /><div className="in"><span className="s-count">{ui.progress > 0 ? Math.max(1, Math.ceil(3 - ui.progress * 3)) : '–'}</span></div></div>
            <div className="s-sub" style={{ marginTop: 18 }}>{ui.prompt}</div>
          </>)}
          {ui.step === 'punches' && punch && (<>
            <div className="s-big" style={{ color: 'var(--accent)', fontSize: 'min(16vw, 18vh)' }}>{PUNCH_NUMBER[punch] ? `${PUNCH_NUMBER[punch]} · ` : ''}{name(punch)}</div>
            <div className="s-num" style={{ margin: '14px 0' }}><span key={`${punch}${ui.punchCount}`} className="bump">{ui.punchCount ?? 0}</span><small>/{PUNCHES_PER_TYPE}</small></div>
            <div className="calib-demo"><Demo3D compact moves={moves} southpaw={settings.stance === 'southpaw'} height={190} /></div>
          </>)}
          {ui.step === 'done' && <div className="s-big" style={{ color: 'var(--good)' }}>Calibrated!</div>}
        </div>
        <div className="hud-bot">
          <span className="muted small">Gloves on is fine. Only wrists and elbows are used.</span>
          {ui.step === 'punches' && <button className="btn" onClick={() => { const r = cal.skipPunchType(performance.now()); if (r) { setUi({ ...r, prompt: fixPlural(r.prompt) }); if (r.say) say.say(fixPlural(r.say), 'essential', 'urgent'); } }}>Skip this punch ›</button>}
        </div>
      </div>
    </CameraStage>
  );
}

// Correction drill: repeat until N clean reps (strict criteria) or "I'm gassed".
import { useRef, useState } from 'react';
import { useStore } from '../app/store';
import type { DrillSpec } from '../engine/adaptive';
import { displayToken, speakCombo } from '../engine/combos';
import { ComboMatcher } from '../engine/padSession';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { Recovery, useInterval, type BlockResult, type SessionCtx } from './common';
import { praise } from './coach';

export function DrillRunner({ ctx, drill, onDone }: { ctx: SessionCtx; drill: DrillSpec; onDone: (r: BlockResult & { passed: boolean }) => void }) {
  const { settings } = useStore();
  const [clean, setClean] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [msg, setMsg] = useState<{ t: string; k: string } | null>(null);
  const [intro, setIntro] = useState(6);
  const [gassed, setGassed] = useState<string | null>(null);
  const matcher = useRef<ComboMatcher | null>(null);
  const nextAt = useRef(0);
  const paused = useRef(false);
  const done = useRef(false);
  const cleanRef = useRef(0);
  const lastT = useRef(0);
  const target = Math.max(3, Math.round(drill.targetClean * (ctx.intensity < 1 ? 0.75 : 1)));

  useInterval((dt) => {
    setIntro((s) => {
      const n = s - dt / 1000;
      if (s === 6) ctx.coach.say(`${drill.title}. ${drill.criteria}.`, 'essential');
      if (n <= 0 && s > 0) { ctx.coach.sfx.go(); nextAt.current = performance.now() + 500; }
      return Math.max(0, n);
    });
  }, 250, intro > 0);

  const finish = (passed: boolean, g = false) => {
    if (done.current) return;
    done.current = true;
    if (passed) { ctx.coach.sfx.bell(1); ctx.coach.say('Drill passed!', 'essential'); }
    setTimeout(() => onDone({ gassed: g, passed }), passed ? 1500 : 0);
  };

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    const now = out.t;
    const dt = lastT.current ? Math.min(200, now - lastT.current) : 0;
    lastT.current = now;
    if (intro > 0 || paused.current || gassed || done.current) return;
    ctx.metrics.addActive(dt);
    if (out.guardDropped) { ctx.metrics.addGuardDrop(); api.flag('guard dropped'); }
    for (const ev of out.punches) { ctx.metrics.addPunch(ev); matcher.current?.feed(ev); }
    if (out.head) matcher.current?.feed(out.head);
    const m = matcher.current;
    if (m) {
      m.tick(now);
      if (m.done && m.result) {
        matcher.current = null;
        const r = m.result;
        setAttempts((a) => a + 1);
        r.combo.forEach((t, i) => { if (t.kind === 'defense') ctx.metrics.addHeadCall(r.hits[i] === 'clean'); });
        if (r.verdict.status === 'clean') {
          cleanRef.current++;
          setClean(cleanRef.current);
          ctx.coach.sfx.good();
          const left = target - cleanRef.current;
          setMsg({ t: praise(), k: 'good' });
          if (left <= 0) { finish(true); return; }
          ctx.coach.say(left <= 3 ? `${left} more` : String(cleanRef.current), 'essential');
        } else if (r.verdict.status === 'unclear') {
          setMsg({ t: 'Unclear — again', k: 'accent' });
          ctx.coach.say('Didn’t catch that. Again.', 'essential');
        } else {
          ctx.coach.sfx.bad();
          const reason = r.verdict.reason ?? 'not clean';
          api.flag(reason);
          setMsg({ t: reason, k: 'bad' });
          ctx.coach.say(`Again. ${capital(reason)}.`, 'essential');
        }
        nextAt.current = now + 1300;
      }
    } else if (now >= nextAt.current) {
      matcher.current = new ComboMatcher(drill.combo, now, { startWindowMs: 3500, gapMs: 1400 });
      if (drill.combo.length > 1 || cleanRef.current === 0) ctx.coach.say(speakCombo(drill.combo, settings.callStyle, settings.stance), 'normal');
      else ctx.coach.sfx.tick();
    }
  };

  const onGassed = () => {
    if (gassed || done.current) return;
    ctx.metrics.addGassed(drill.title, `${cleanRef.current}/${target}`);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    setGassed(`Gassed at ${cleanRef.current}/${target} clean`);
  };

  return (
    <CameraStage boxing thresholds={{ guardReturnMs: drill.guardReturnMs }} onOutput={onOutput} onGassed={onGassed} onPauseChange={(v) => { paused.current = v; }}
      record={ctx.record ? { title: drill.title } : null}>
      <div className="hud">
        <div className="hud-top">
          <div className="pill" style={{ maxWidth: '60%' }}><div className="lbl">Correction drill</div><div style={{ fontWeight: 900, fontSize: 'min(3.4vh, 4.5vw)' }}>{drill.title}</div><div className="small muted">{drill.criteria}</div></div>
          <div className="combo-chips">{drill.combo.map((t, i) => <span key={i} className="c" style={{ fontSize: 'min(7vh, 8vw)' }}>{displayToken(t)}</span>)}</div>
        </div>
        <div className="hud-mid">
          {intro > 0 ? (<>
            <div className="callout accent" style={{ fontSize: 'min(6vh, 7vw)', maxWidth: '90%' }}>{drill.why}</div>
            <div className="huge l">{Math.ceil(intro)}</div>
          </>) : (<>
            <div className="huge xl"><span style={{ color: 'var(--good)' }}>{clean}</span><span style={{ opacity: .5 }}>/{target}</span></div>
            <div className="callout" style={{ fontSize: 'min(4vh, 5vw)' }}>clean · {attempts} tries</div>
            {msg && <div className={`callout ${msg.k}`} style={{ marginTop: '3vh' }}>{msg.t}</div>}
          </>)}
        </div>
        <div className="hud-bot"><button className="btn ghost" onClick={() => finish(false)}>Skip drill</button></div>
      </div>
      {gassed && <Recovery seconds={45} note={gassed} coach={ctx.coach} onDone={() => { setGassed(null); finish(false, true); }} />}
    </CameraStage>
  );
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

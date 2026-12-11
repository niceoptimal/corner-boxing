// Virtual Pad Work: the coach calls combos (voice + pads on screen), throws punches back
// to slip/roll, and checks order, timing and form. Flawed combos are re-called (redo rule).
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { params } from '../engine/adaptive';
import { displayToken, pickCombo, rng, speakCombo, parseCombo, type ComboToken } from '../engine/combos';
import { ComboMatcher } from '../engine/padSession';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import type { PunchBase } from '../engine/types';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { Recovery, PunchReport, metricsDelta, useInterval, type BlockResult, type SessionCtx } from './common';
import { drawPads, type PadState } from './pads';
import { praise } from './coach';
import { fmtTime } from '../ui/components';

export interface PadsConfig {
  rounds: number; roundSec: number; restSec: number;
  weights?: Partial<Record<PunchBase, number>>;
  /** assessment mode: fixed number of combos, no clock */
  fixedCombos?: number;
  title?: string;
}

const DEFENSE_CALLS = ['slipL', 'slipR', 'roll', 'duck'];
const MAX_REDOS = 2;

export function PadsRunner({ ctx, cfg, onDone }: { ctx: SessionCtx; cfg: PadsConfig; onDone: (r: BlockResult) => void }) {
  const { settings } = useStore();
  const p = params(ctx.level, ctx.intensity);
  const pRef = useRef(p); pRef.current = p;
  const clock = useRef(new RoundClock({ rounds: cfg.rounds, roundSec: cfg.roundSec, restSec: cfg.restSec, warnSec: 10, readySec: cfg.fixedCombos ? 3 : 6 }));
  const rand = useMemo(() => rng(Date.now() & 0xffff), []);
  const matcher = useRef<ComboMatcher | null>(null);
  const pad = useRef<PadState | null>(null);
  const nextCallAt = useRef(0);
  const redo = useRef({ combo: null as ComboToken[] | null, n: 0 });
  const lastT = useRef(0);
  const paused = useRef(false);
  const combosDone = useRef(0);
  const roundSnap = useRef(structuredClone(ctx.metrics.m));
  const finished = useRef(false);
  const [, force] = useState(0);
  const [phase, setPhase] = useState(clock.current.phase);
  const [report, setReport] = useState<ReturnType<typeof metricsDelta> | null>(null);
  const [gassed, setGassed] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'good' | 'bad' | 'accent' } | null>(null);
  const fbTimer = useRef<number>(0);
  const roundCombos = useRef({ total: 0, clean: 0 });

  const showFb = (text: string, kind: 'good' | 'bad' | 'accent', ms = 1400) => {
    setFeedback({ text, kind });
    clearTimeout(fbTimer.current);
    fbTimer.current = window.setTimeout(() => setFeedback(null), ms);
  };

  const finish = (r: BlockResult) => {
    if (finished.current) return;
    finished.current = true;
    ctx.coach.say(r.gassed ? 'We’ll ease off from here.' : 'Pads done. Good work.', 'essential');
    onDone(r);
  };

  const handleClock = (evs: ClockEvent[]) => {
    for (const e of evs) {
      if (e.type === 'countdown') ctx.coach.sfx.tick();
      if (e.type === 'roundStart') {
        ctx.coach.sfx.bell(1);
        ctx.coach.say(e.round === cfg.rounds ? 'Last round. Let’s go!' : `Round ${e.round}. Hands up!`, 'essential');
        roundSnap.current = structuredClone(ctx.metrics.m);
        roundCombos.current = { total: 0, clean: 0 };
        setReport(null);
        nextCallAt.current = performance.now() + 1500;
      }
      if (e.type === 'warning') { ctx.coach.sfx.clapper(); ctx.coach.say('Ten seconds! Empty the tank!', 'normal'); }
      if (e.type === 'roundEnd') {
        ctx.coach.sfx.bell(3);
        ctx.metrics.addRound();
        matcher.current = null; pad.current = null;
        const d = metricsDelta(roundSnap.current, ctx.metrics.m);
        setReport(d);
        const rc = roundCombos.current;
        if (e.round < cfg.rounds) ctx.coach.say(`Time. ${rc.clean} of ${rc.total} combos clean. Breathe.`, 'essential');
      }
      if (e.type === 'done') finish({ gassed: false });
    }
    setPhase(clock.current.phase);
  };

  useInterval((dt) => {
    if (paused.current || gassed || cfg.fixedCombos) return;
    const ev = clock.current.tick(dt);
    handleClock(ev);
    force((n) => (n + 1) % 1000);
  }, 100, !finished.current);

  // Assessment mode: start immediately after a short ready period.
  useInterval((dt) => {
    if (!cfg.fixedCombos || paused.current || clock.current.phase !== 'ready') return;
    const ev = clock.current.tick(dt);
    if (ev.some((e) => e.type === 'roundStart')) { setPhase('round'); ctx.coach.sfx.bell(1); ctx.coach.say('Here we go.', 'essential'); nextCallAt.current = performance.now() + 1200; }
    force((n) => (n + 1) % 1000);
  }, 100, !!cfg.fixedCombos);

  const call = (now: number) => {
    let combo: ComboToken[];
    let isRedo = false;
    if (redo.current.combo) { combo = redo.current.combo; isRedo = true; }
    else if (ctx.level >= 3 && rand() < pRef.current.incomingRate) combo = parseCombo(DEFENSE_CALLS[Math.floor(rand() * DEFENSE_CALLS.length)]);
    else combo = pickCombo(pRef.current.comboLevel, rand, cfg.weights ?? {}, ctx.level >= 4);
    matcher.current = new ComboMatcher(combo, now, { startWindowMs: pRef.current.startWindowMs, gapMs: pRef.current.gapMs });
    pad.current = { tokens: combo, idx: 0, hits: [], calledAt: now, flashUntil: 0 };
    const spoken = speakCombo(combo, settings.callStyle, settings.stance);
    if (combo.length === 1 && combo[0].kind === 'defense') ctx.coach.sfx.incoming();
    if (!isRedo) ctx.coach.say(spoken, 'essential', 'urgent');
    else ctx.coach.say(`Again. ${spoken}`, 'essential', 'urgent');
  };

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    const now = out.t;
    const dt = lastT.current ? Math.min(200, now - lastT.current) : 0;
    lastT.current = now;
    if (paused.current || gassed || clock.current.phase !== 'round') return;
    ctx.metrics.addActive(dt);
    if (out.ff?.feetVisible && out.form) ctx.metrics.addStance(out.form.stanceWidth === 'ok' && out.form.leadFootForward !== false);
    if (out.guardDropped) { ctx.metrics.addGuardDrop(); api.flag('guard dropped'); }
    const m = matcher.current;
    for (const ev of out.punches) {
      ctx.metrics.addPunch(ev);
      if (ev.verdict.status === 'flawed') api.flag(ev.verdict.reason ?? 'flawed');
      if (m && !m.done) {
        const before = m.idx;
        m.feed(ev);
        if (m.idx > before) {
          const h = m.hits[before];
          if (h === 'clean') ctx.coach.sfx.pop(); else if (h !== 'unclear') ctx.coach.sfx.bad();
          if (pad.current) { pad.current.idx = m.idx; pad.current.hits = [...m.hits]; pad.current.flashUntil = now + 350; }
        }
      }
    }
    if (out.head && m && !m.done) {
      const before = m.idx;
      m.feed(out.head);
      if (m.idx > before) {
        if (m.hits[before] === 'clean') ctx.coach.sfx.good(); else ctx.coach.sfx.bad();
        if (pad.current) { pad.current.idx = m.idx; pad.current.hits = [...m.hits]; pad.current.flashUntil = now + 350; }
      }
    }
    if (m) {
      m.tick(now);
      if (pad.current) { pad.current.idx = m.idx; pad.current.hits = [...m.hits]; }
      if (m.done && m.result) {
        const r = m.result;
        matcher.current = null;
        combosDone.current++;
        const clean = r.verdict.status === 'clean';
        const hasPunch = r.combo.some((t) => t.kind === 'punch');
        if (hasPunch && r.verdict.status !== 'unclear') { ctx.metrics.addCombo(clean); roundCombos.current.total++; if (clean) roundCombos.current.clean++; }
        r.combo.forEach((t, i) => { if (t.kind === 'defense') ctx.metrics.addHeadCall(r.hits[i] === 'clean'); });
        if (clean) {
          redo.current = { combo: null, n: 0 };
          showFb(praise(), 'good');
          if (Math.random() < 0.3) ctx.coach.say(praise(), 'normal');
        } else if (r.verdict.status === 'unclear') {
          redo.current = { combo: null, n: 0 };
          showFb('Unclear', 'accent');
          ctx.coach.say('Didn’t see that one clearly.', 'normal');
        } else {
          const reason = r.verdict.reason ?? 'not clean';
          showFb(reason, 'bad', 1800);
          api.flag(reason);
          if (redo.current.n < MAX_REDOS) { redo.current = { combo: r.combo, n: redo.current.n + 1 }; ctx.coach.say(capital(reason), 'essential'); }
          else { redo.current = { combo: null, n: 0 }; ctx.coach.say(`${capital(reason)}. Moving on.`, 'essential'); }
        }
        setTimeout(() => { if (pad.current && !matcher.current) pad.current = null; }, 500);
        nextCallAt.current = Math.max(now + (redo.current.combo ? 1800 : 900), r.combo.length > 0 ? m.calledAt + pRef.current.callIntervalMs : 0);
        if (cfg.fixedCombos && combosDone.current >= cfg.fixedCombos) { clock.current.phase = 'done'; setPhase('done'); finish({ gassed: false }); }
      }
    } else if (now >= nextCallAt.current) call(now);
  };

  const onGassed = () => {
    if (gassed || finished.current) return;
    const c = clock.current;
    const at = cfg.fixedCombos ? `${combosDone.current}/${cfg.fixedCombos} combos` : `round ${Math.max(1, c.round)}/${cfg.rounds}`;
    ctx.metrics.addGassed('pads', at);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    matcher.current = null; pad.current = null;
    setGassed(`Gassed at ${at}`);
  };

  const afterRecovery = () => {
    setGassed(null);
    const c = clock.current;
    if (cfg.fixedCombos) { finish({ gassed: true }); return; }
    // End the current round, drop one remaining round, continue easier.
    if (c.phase === 'round') handleClock(c.endRoundNow());
    if (c.round >= cfg.rounds - 1 || c.phase === 'done') { finish({ gassed: true }); return; }
    c.setRounds(cfg.rounds - 1);
    ctx.coach.say('Easier pace from here.', 'essential');
  };

  const c = clock.current;
  const st = pad.current;
  return (
    <CameraStage
      boxing
      thresholds={{ guardReturnMs: p.guardReturnMs }}
      onOutput={onOutput}
      onGassed={onGassed}
      onPauseChange={(v) => { paused.current = v; }}
      record={ctx.record ? { title: cfg.title ?? 'Pad work' } : null}
      dim={phase !== 'round'}
      draw={(g, P, out) => { if (phase === 'round') drawPads(g, pad.current, out?.frame?.image ?? null, P, settings.stance, performance.now()); }}
    >
      <div className="hud">
        <div className="hud-top">
          <div className="pill">
            <div className="lbl">{cfg.fixedCombos ? 'Assessment' : phase === 'rest' ? 'Rest' : `Round ${Math.max(1, c.round)}/${c.cfg.rounds}`}</div>
            <div className="big num">{cfg.fixedCombos ? `${combosDone.current}/${cfg.fixedCombos}` : fmtTime(c.remainingSec)}</div>
          </div>
          <div className="pill" style={{ textAlign: 'right' }}>
            <div className="lbl">Clean combos</div>
            <div className="big num">{ctx.metrics.m.combos.clean}<span className="muted" style={{ fontSize: '0.5em' }}>/{ctx.metrics.m.combos.total}</span></div>
          </div>
        </div>
        <div className="hud-mid">
          {phase === 'ready' && <div className="huge xl" style={{ color: 'var(--accent)' }}>{Math.ceil(c.remainingSec)}</div>}
          {phase === 'round' && st && (
            <div className="combo-chips" style={{ marginBottom: '28vh' }}>
              {st.tokens.map((t, i) => (
                <span key={i} className={`c ${t.kind === 'defense' ? 'def' : ''} ${st.hits[i] ?? (i === st.idx ? 'cur' : '')}`}>{displayToken(t)}</span>
              ))}
            </div>
          )}
          {phase === 'round' && feedback && <div className={`callout ${feedback.kind}`} style={{ position: 'absolute', bottom: '16vh', left: 0, right: 0 }}>{feedback.text}</div>}
          {phase === 'rest' && report && (
            <div style={{ pointerEvents: 'auto', background: 'rgba(0,0,0,.85)', borderRadius: 20, padding: 18 }}>
              <div className="huge l" style={{ color: 'var(--good)' }}>{fmtTime(c.remainingSec)}</div>
              <PunchReport m={report} title={`Round ${c.round} report`} />
            </div>
          )}
        </div>
      </div>
      {gassed && <Recovery seconds={Math.round(60 / Math.max(0.6, ctx.intensity))} note={gassed} coach={ctx.coach} onDone={afterRecovery} />}
    </CameraStage>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

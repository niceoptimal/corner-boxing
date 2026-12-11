// Virtual Pad Work with the pad-holder bot. The bot calls a combo, holds up mitts one at a time
// on its rhythm (approach rings show exactly when to land), and now and then shows a tell and
// swings at you: slip, roll or duck. Higher levels add feints. Flawed combos are re-called
// (redo rule). Your camera shows as a small picture-in-picture so you can still see your form.
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { params } from '../engine/adaptive';
import { pickCombo, rng, speakCombo, parseCombo, type ComboToken } from '../engine/combos';
import { BotCombo, botConfig, surpriseAttack, TELL_TEXT, type AttackCue, type Cue } from '../engine/padBot';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import type { PunchBase } from '../engine/types';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { Recovery, PunchReport, metricsDelta, useInterval, type BlockResult, type SessionCtx } from './common';
import { praise } from './coach';
import { BotCanvas } from './BotCanvas';
import { cueLabel, type BotScene } from './botDraw';
import { fmtTime } from '../ui/components';

export interface PadsConfig {
  rounds: number; roundSec: number; restSec: number;
  weights?: Partial<Record<PunchBase, number>>;
  /** assessment mode: fixed number of combos, no clock */
  fixedCombos?: number;
  title?: string;
  /** fixed combo list to cycle through (lessons) */
  combos?: string[];
}

const DEFENSE_CALLS = ['slipL', 'slipR', 'roll', 'duck'];
const MAX_REDOS = 2;

export function PadsRunner({ ctx, cfg, onDone }: { ctx: SessionCtx; cfg: PadsConfig; onDone: (r: BlockResult) => void }) {
  const { settings } = useStore();
  const p = params(ctx.level, ctx.intensity);
  const pRef = useRef(p); pRef.current = p;
  const bcfg = useRef(botConfig(ctx.level, ctx.intensity, settings.stance));
  bcfg.current = botConfig(ctx.level, ctx.intensity, settings.stance);
  const clock = useRef(new RoundClock({ rounds: cfg.rounds, roundSec: cfg.roundSec, restSec: cfg.restSec, warnSec: 10, readySec: cfg.fixedCombos ? 3 : 6 }));
  const rand = useMemo(() => rng(Date.now() & 0xffff), []);
  const scene = useRef<BotScene>({
    stance: settings.stance, beatMs: bcfg.current.beatMs, combo: null,
    tellAmp: Math.max(0.55, 1 - (ctx.level - 1) * 0.05), labelTells: ctx.level < 4,
    taggedAt: -1e9, banner: null, resting: true,
  });
  const combo = useRef<BotCombo | null>(null);
  const kind = useRef<'combo' | 'surprise' | 'feint'>('combo');
  const nextCallAt = useRef(0);
  const redo = useRef({ combo: null as ComboToken[] | null, n: 0 });
  const lastT = useRef(0);
  const paused = useRef(false);
  const combosDone = useRef(0);
  const fixedIdx = useRef(0);
  const roundSnap = useRef(structuredClone(ctx.metrics.m));
  const finished = useRef(false);
  const apiRef = useRef<StageApi | null>(null);
  const lastBeat = useRef(0);
  const [, force] = useState(0);
  const [phase, setPhase] = useState(clock.current.phase);
  const [report, setReport] = useState<ReturnType<typeof metricsDelta> | null>(null);
  const [gassed, setGassed] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'good' | 'bad' | 'accent' } | null>(null);
  const fbTimer = useRef<number>(0);
  const roundCombos = useRef({ total: 0, clean: 0 });

  const showFb = (text: string, k: 'good' | 'bad' | 'accent', ms = 1400) => {
    setFeedback({ text, kind: k });
    clearTimeout(fbTimer.current);
    fbTimer.current = window.setTimeout(() => setFeedback(null), ms);
  };
  const banner = (text: string, color: string) => { scene.current.banner = { text, color, t: performance.now() }; };

  const finish = (r: BlockResult) => {
    if (finished.current) return;
    finished.current = true;
    ctx.coach.say(r.gassed ? 'We’ll ease off from here.' : 'Pads done. Good work.', 'essential');
    onDone(r);
  };

  const setCombo = (b: BotCombo | null) => { combo.current = b; scene.current.combo = b; };

  const handleClock = (evs: ClockEvent[]) => {
    for (const e of evs) {
      if (e.type === 'countdown') ctx.coach.sfx.tick();
      if (e.type === 'roundStart') {
        ctx.coach.sfx.bell(1);
        ctx.coach.say(e.round === cfg.rounds ? 'Last round. Let’s go!' : `Round ${e.round}. Hands up!`, 'essential');
        roundSnap.current = structuredClone(ctx.metrics.m);
        roundCombos.current = { total: 0, clean: 0 };
        setReport(null);
        scene.current.resting = false;
        nextCallAt.current = performance.now() + 1500;
      }
      if (e.type === 'warning') { ctx.coach.sfx.clapper(); ctx.coach.say('Ten seconds! Empty the tank!', 'normal'); }
      if (e.type === 'roundEnd') {
        ctx.coach.sfx.bell(3);
        ctx.metrics.addRound();
        setCombo(null);
        scene.current.resting = true;
        const d = metricsDelta(roundSnap.current, ctx.metrics.m);
        setReport(d);
        const rc = roundCombos.current;
        if (e.round < cfg.rounds) ctx.coach.say(`Time. ${rc.clean} of ${rc.total} combos clean. Breathe.`, 'essential');
      }
      if (e.type === 'done') finish({ gassed: false });
    }
    setPhase(clock.current.phase);
  };

  // Round clock.
  useInterval((dt) => {
    if (paused.current || gassed || cfg.fixedCombos) return;
    handleClock(clock.current.tick(dt));
    force((n) => (n + 1) % 1000);
  }, 100, !finished.current);

  // Assessment mode: start after a short ready period.
  useInterval((dt) => {
    if (!cfg.fixedCombos || paused.current || clock.current.phase !== 'ready') return;
    const ev = clock.current.tick(dt);
    if (ev.some((e) => e.type === 'roundStart')) {
      setPhase('round'); scene.current.resting = false;
      ctx.coach.sfx.bell(1); ctx.coach.say('Here we go.', 'essential'); nextCallAt.current = performance.now() + 1200;
    }
    force((n) => (n + 1) % 1000);
  }, 100, !!cfg.fixedCombos);

  const call = (now: number) => {
    const lvl = ctx.level;
    const c = bcfg.current;
    // Bot-initiated swing or feint between combos (not called out — read the tell).
    if (!redo.current.combo && !cfg.fixedCombos && !cfg.combos && lvl >= 2 && rand() < pRef.current.incomingRate * 0.6) {
      const feint = lvl >= 5 && rand() < 0.3;
      kind.current = feint ? 'feint' : 'surprise';
      setCombo(surpriseAttack(now, c, rand, feint));
      if (lvl < 4) ctx.coach.sfx.incoming();
      return;
    }
    let toks: ComboToken[];
    let isRedo = false;
    if (redo.current.combo) { toks = redo.current.combo; isRedo = true; }
    else if (cfg.combos?.length) toks = parseCombo(cfg.combos[fixedIdx.current++ % cfg.combos.length]);
    else if (lvl >= 3 && rand() < pRef.current.incomingRate) toks = parseCombo(DEFENSE_CALLS[Math.floor(rand() * DEFENSE_CALLS.length)]);
    else toks = pickCombo(pRef.current.comboLevel, rand, cfg.weights ?? {}, lvl >= 4);
    kind.current = 'combo';
    setCombo(new BotCombo(toks, now, c, rand));
    scene.current.beatMs = c.beatMs;
    const spoken = speakCombo(toks, settings.callStyle, settings.stance);
    ctx.coach.say(isRedo ? `Again. ${spoken}` : spoken, 'essential', 'urgent');
  };

  const onCueResolved = (c: Cue, now: number) => {
    if (c.kind === 'mitt') {
      if (c.grade === 'perfect' || c.grade === 'good') ctx.coach.sfx.pop();
      else if (c.grade !== 'unclear') ctx.coach.sfx.bad();
      if (c.grade === 'miss' || c.grade === 'wrong' || c.grade === 'flawed') apiRef.current?.flag(c.reason ?? c.grade);
      return;
    }
    const a = c as AttackCue;
    if (a.grade === 'tagged') {
      ctx.coach.sfx.thud(); scene.current.taggedAt = now; banner('TAGGED', '#ff3b3b');
      apiRef.current?.flag(`tagged (${a.attack})`);
    } else if (a.grade === 'perfect' || a.grade === 'dodged') {
      ctx.coach.sfx.whoosh(); ctx.coach.sfx.good();
      banner(a.move === 'duck' || a.move === 'roll' ? 'UNDER IT!' : a.move === 'pullBack' ? 'MISSED YOU!' : 'SLIPPED!', '#22e07a');
    } else if (a.grade === 'held') banner('DIDN’T BITE', '#22e07a');
    else if (a.grade === 'bit') { ctx.coach.sfx.bad(); banner('FEINT!', '#ffd400'); }
  };

  const onComboDone = (b: BotCombo, now: number) => {
    const r = b.result!;
    setCombo(null);
    const attacks = b.cues.filter((c): c is AttackCue => c.kind === 'attack');
    if (kind.current === 'feint') {
      const a = attacks[0];
      if (a?.grade === 'bit') ctx.coach.say('Feint. Wait for the hips to commit.', 'normal');
      nextCallAt.current = now + 900;
      return;
    }
    for (const a of attacks) ctx.metrics.addHeadCall(a.grade === 'perfect' || a.grade === 'dodged');
    if (kind.current === 'surprise') {
      const a = attacks[0];
      if (a?.grade === 'tagged') ctx.coach.say(`${TELL_TEXT[a.tell].spoken}`, 'normal');
      nextCallAt.current = now + 900;
      return;
    }
    combosDone.current++;
    const clean = r.verdict.status === 'clean';
    const hasPunch = r.combo.some((t) => t.kind === 'punch');
    if (hasPunch && r.verdict.status !== 'unclear') { ctx.metrics.addCombo(clean); roundCombos.current.total++; if (clean) roundCombos.current.clean++; }
    if (clean) {
      redo.current = { combo: null, n: 0 };
      const tm = b.timingMs();
      showFb(tm !== null && tm < bcfg.current.beatMs * 0.2 ? 'On the beat!' : praise(), 'good');
      if (Math.random() < 0.3) ctx.coach.say(praise(), 'normal');
    } else {
      const reason = r.verdict.reason ?? 'not clean';
      showFb(reason, 'bad', 1800);
      apiRef.current?.flag(reason);
      const tagged = attacks.find((a) => a.grade === 'tagged');
      const say = tagged ? `${capital(reason)}. ${TELL_TEXT[tagged.tell].spoken}` : capital(reason);
      if (redo.current.n < MAX_REDOS) { redo.current = { combo: r.combo, n: redo.current.n + 1 }; ctx.coach.say(say, 'essential'); }
      else { redo.current = { combo: null, n: 0 }; ctx.coach.say(`${say}. Moving on.`, 'essential'); }
    }
    nextCallAt.current = now + (redo.current.combo ? 1700 : 700) + Math.max(0, pRef.current.callIntervalMs - 2600) * 0.5;
    if (cfg.fixedCombos && combosDone.current >= cfg.fixedCombos) { clock.current.phase = 'done'; setPhase('done'); finish({ gassed: false }); }
  };

  // Bot clock: resolve timing, start the next call, metronome.
  useInterval(() => {
    const now = performance.now();
    if (paused.current || gassed || clock.current.phase !== 'round' || finished.current) return;
    const b = combo.current;
    const head = apiRef.current?.tracker.head.offset() ?? null;
    if (b) {
      for (const c of b.tick(now, head)) onCueResolved(c, now);
      if (b.done) onComboDone(b, now);
      // soft beat clicks while mitts are up
      const beat = bcfg.current.beatMs;
      const open = b.cues.find((c) => !c.grade);
      if (open && open.kind === 'mitt') {
        for (const k of [2, 1]) {
          const tk = open.at - k * beat;
          if (now >= tk && lastBeat.current < tk) { lastBeat.current = tk; ctx.coach.sfx.beat(k === 1); }
        }
      }
    } else if (now >= nextCallAt.current) call(now);
  }, 30, !finished.current);

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    const now = out.t;
    const dt = lastT.current ? Math.min(200, now - lastT.current) : 0;
    lastT.current = now;
    if (paused.current || gassed || clock.current.phase !== 'round') return;
    ctx.metrics.addActive(dt);
    if (out.ff?.feetVisible && out.form) ctx.metrics.addStance(out.form.stanceWidth === 'ok' && out.form.leadFootForward !== false);
    if (out.guardDropped) { ctx.metrics.addGuardDrop(); api.flag('guard dropped'); }
    const b = combo.current;
    for (const ev of out.impacts) {
      const c = b?.onImpact(ev);
      if (c) onCueResolved(c, now);
    }
    for (const ev of out.punches) {
      ctx.metrics.addPunch(ev);
      const c = b?.onFinal(ev);
      if (c) { ctx.coach.sfx.bad(); showFb(c.reason ?? 'form', 'bad'); }
    }
    if (out.head) b?.onHead(out.head);
  };

  const onGassed = () => {
    if (gassed || finished.current) return;
    const c = clock.current;
    const at = cfg.fixedCombos ? `${combosDone.current}/${cfg.fixedCombos} combos` : `round ${Math.max(1, c.round)}/${cfg.rounds}`;
    ctx.metrics.addGassed('pads', at);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    setCombo(null);
    setGassed(`Gassed at ${at}`);
  };

  const afterRecovery = () => {
    setGassed(null);
    const c = clock.current;
    if (cfg.fixedCombos) { finish({ gassed: true }); return; }
    if (c.phase === 'round') handleClock(c.endRoundNow());
    if (c.round >= cfg.rounds - 1 || c.phase === 'done') { finish({ gassed: true }); return; }
    c.setRounds(cfg.rounds - 1);
    ctx.coach.say('Easier pace from here.', 'essential');
  };

  const c = clock.current;
  const b = combo.current;
  const chips = b && kind.current === 'combo' ? b.cues : null;
  return (
    <CameraStage
      boxing
      thresholds={{ guardReturnMs: p.guardReturnMs }}
      onOutput={onOutput}
      onGassed={onGassed}
      onPauseChange={(v) => { paused.current = v; }}
      record={ctx.record ? { title: cfg.title ?? 'Pad work' } : null}
      apiRef={apiRef}
      background={<BotCanvas scene={scene} />}
    >
      <div className="hud">
        <div className="hud-top">
          <div className="pill">
            <div className="lbl">{cfg.fixedCombos ? 'Assessment' : phase === 'rest' ? 'Rest' : `Round ${Math.max(1, c.round)}/${c.cfg.rounds}`}</div>
            <div className="big num">{cfg.fixedCombos ? `${combosDone.current}/${cfg.fixedCombos}` : fmtTime(c.remainingSec)}</div>
          </div>
          {phase === 'round' && chips && (
            <div className="combo-chips small-chips">
              {chips.map((q, i) => (
                <span key={i} className={`c ${q.kind === 'attack' ? 'def' : ''} ${chipClass(q, chips)}`}>{cueLabel(q)}</span>
              ))}
            </div>
          )}
          <div className="pill" style={{ textAlign: 'right' }}>
            <div className="lbl">Clean combos</div>
            <div className="big num">{ctx.metrics.m.combos.clean}<span className="muted" style={{ fontSize: '0.5em' }}>/{ctx.metrics.m.combos.total}</span></div>
          </div>
        </div>
        <div className="hud-mid">
          {phase === 'ready' && <div className="huge xl" style={{ color: 'var(--accent)' }}>{Math.ceil(c.remainingSec)}</div>}
          {phase === 'round' && feedback && <div className={`callout ${feedback.kind}`} style={{ position: 'absolute', bottom: '30vh', left: 0, right: 0 }}>{feedback.text}</div>}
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

function chipClass(q: Cue, all: Cue[]): string {
  if (!q.grade) return all.find((x) => !x.grade) === q ? 'cur' : '';
  if (q.grade === 'perfect' || q.grade === 'good' || q.grade === 'dodged' || q.grade === 'held') return 'clean';
  if (q.grade === 'unclear') return 'unclear';
  return 'miss';
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

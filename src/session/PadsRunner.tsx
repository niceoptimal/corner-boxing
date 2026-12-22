// Virtual Pad Work with the pad-holder bot. The bot calls a combo, holds up mitts one at a time
// on its rhythm (approach rings show exactly when to land), and now and then shows a tell and
// swings at you: slip, roll or duck. Higher levels add feints. Flawed combos are re-called, then
// broken down (redo rule); clean streaks step the pace up and misses bring it back (PadFlow).
// Your camera shows as a small picture-in-picture so you can still see your form.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { params } from '../engine/adaptive';
import { callText, ComboPicker, comboFor, comboToString, placementCombo, rng, type ComboToken } from '../engine/combos';
import { BotCombo, botConfig, breakDown, ComboShow, PadFlow, repsFor, surpriseAttack, TELL_TEXT, type AttackCue, type BotConfig, type Cue } from '../engine/padBot';
import { RoundClock, type ClockEvent } from '../engine/roundClock';
import { totalPunches } from '../engine/metrics';
import type { PunchBase, PunchEvent } from '../engine/types';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { reviewLog } from './review/moments';
import type { CornerTalk } from './cornerMan';
import { allowAutoPause, CallChips, capital, CornerCard, cornerOf, useTimers, Feedback, GetReady, metricsDelta, PunchReport, Recovery, TopBar, useFeedback, usePauseWhenHidden, useReady, useTick, useInterval, Live, type BlockResult, type SessionCtx } from './common';
import { flawLine, flawShort, praise, vary } from './coachLines';
import { BotCanvas } from './BotCanvas';
import type { BotScene } from './botDraw';
import { PunchPower } from '../engine/punchPower';
import { fmtTime } from '../ui/components';
import { teachCombo } from './personal';
import { FormWatch, fromAttack, fromGuard, fromMitt, fromPunch } from './review/report';

export interface PadsConfig {
  rounds: number; roundSec: number; restSec: number;
  weights?: Partial<Record<PunchBase, number>>;
  /** assessment mode: fixed number of combos, no clock */
  fixedCombos?: number;
  /** the placement test's own list, the same for everybody */
  placement?: boolean;
  title?: string;
  /** fixed combo list to cycle through (lessons) */
  combos?: string[];
}

const MAX_REDOS = 2;
/** From the end of the spoken call to the first mitt: hear it, then go. */
const AFTER_CALL_MS = 420;

export function PadsRunner({ ctx, cfg, onDone }: { ctx: SessionCtx; cfg: PadsConfig; onDone: (r: BlockResult) => void }) {
  const { settings } = useStore();
  const p = params(ctx.level, ctx.intensity);
  const pRef = useRef(p); pRef.current = p;
  const bcfg = useRef(botConfig(ctx.level, ctx.intensity, settings.stance));
  bcfg.current = botConfig(ctx.level, ctx.intensity, settings.stance);
  const thresholds = useMemo(() => ({ guardReturnMs: p.guardReturnMs }), [p.guardReturnMs]);
  const clock = useRef<RoundClock>(null as unknown as RoundClock);
  clock.current ??= new RoundClock({ rounds: cfg.rounds, roundSec: cfg.roundSec, restSec: cfg.restSec, warnSec: 10, readySec: 5 });
  const rand = useMemo(() => rng(Date.now() & 0xffff), []);
  const picker = useMemo(() => new ComboPicker(rand, settings.stance), [rand, settings.stance]);
  const flow = useRef(new PadFlow()).current;
  const power = useRef(new PunchPower()).current;
  const scene = useRef<BotScene>({
    stance: settings.stance, beatMs: bcfg.current.beatMs, combo: null, show: null,
    tellAmp: Math.max(0.55, 1 - (ctx.level - 1) * 0.05), labelTells: ctx.level < 4,
    taggedAt: -1e9, banner: null, resting: true,
  });
  const combo = useRef<BotCombo | null>(null);
  const kind = useRef<'combo' | 'surprise' | 'feint'>('combo');
  const nextCallAt = useRef(0);
  /** he's showing it: what you'll throw once he's done */
  const showing = useRef<{ s: ComboShow; c: BotConfig } | null>(null);
  const lastShown = useRef('');
  /** the combination being worked, and how many more times */
  const work = useRef({ combo: null as ComboToken[] | null, left: 0 });
  const redo = useRef({ combo: null as ComboToken[] | null, n: 0 });
  const lastT = useRef(0);
  const lastTick = useRef(0);
  const paused = useRef(false);
  const combosDone = useRef(0);
  const fixedIdx = useRef(0);
  const closing = useRef(false); // the last ten seconds
  const roundSnap = useRef(structuredClone(ctx.metrics.m));
  const finished = useRef(false);
  const apiRef = useRef<StageApi | null>(null);
  const lastBeat = useRef(0);
  const buzzed = useRef(false);
  const steppedUp = useRef(false);
  const [, force] = useState(0);
  const redraw = () => force((n) => (n + 1) % 100000);
  const [phase, setPhase] = useState(clock.current.phase);
  const [report, setReport] = useState<ReturnType<typeof metricsDelta> | null>(null);
  const [gassed, setGassed] = useState<string | null>(null);
  const gassedRef = useRef(false);
  const [fb, showFb] = useFeedback();
  const ready = useReady(ctx.coach);
  const title = cfg.title ?? 'Pads';
  const corner = cornerOf(ctx.metrics.m, settings.stance);
  const [talk, setTalk] = useState<CornerTalk | null>(null);
  const later = useTimers();
  const coach = ctx.coach;
  /** lessons and the placement test: same conditions for every combo, so no pace changes */
  const fixed = !!cfg.fixedCombos;

  const live = () => !paused.current && !gassedRef.current && !finished.current && ready.ok();
  usePauseWhenHidden(apiRef, coach, () => clock.current.phase === 'round' && !gassedRef.current && !finished.current);

  useEffect(() => {
    coach.say(fixed ? `${cfg.fixedCombos} combos. ${settings.showCombos ? 'Watch me first, then throw it' : 'Throw what I call'}, when the ring closes on the mitt. Step back first.`
      : `Pad work. ${cfg.rounds} round${cfg.rounds === 1 ? '' : 's'}. Step back and get your hands up.`, 'essential');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const banner = (text: string, color: string) => { scene.current.banner = { text, color, t: performance.now() }; };

  const finish = (r: BlockResult) => {
    if (finished.current) return;
    finished.current = true;
    setCombo(null); scene.current.resting = true;
    if (!ctx.last && !cfg.combos) coach.say('Pads done. Good work.', 'essential');
    onDone(r);
  };

  const setCombo = (b: BotCombo | null) => { combo.current = b; scene.current.combo = b; showing.current = null; scene.current.show = null; };

  const startRound = (round: number) => {
    roundSnap.current = structuredClone(ctx.metrics.m);
    setTalk(null);
    redo.current = { combo: null, n: 0 };
    work.current = { combo: null, left: 0 };
    closing.current = false; steppedUp.current = false;
    if (!fixed) flow.roundStart(round);
    setReport(null);
    scene.current.resting = false;
    nextCallAt.current = performance.now() + Math.max(1400, coach.freeInMs() + 300);
  };

  const handleClock = (evs: ClockEvent[]) => {
    for (const e of evs) {
      if (e.type === 'countdown') coach.count(e.n);
      if (e.type === 'roundStart') {
        coach.sfx.bell(1);
        const last = clock.current.cfg.rounds;
        coach.say(fixed ? 'Here we go.' : e.round === last && last > 1 ? vary('last', ['Last round. Leave it all here.', 'Last round. Let’s go.']) : e.round === 1 ? 'Round 1. Eyes on the mitts.' : `Round ${e.round}. Hands up.`, 'essential', 'urgent');
        startRound(e.round);
      }
      if (e.type === 'half') coach.say('Halfway.', 'normal', 'low');
      if (e.type === 'warning') { coach.sfx.clapper(); closing.current = true; redo.current = { combo: null, n: 0 }; work.current = { combo: null, left: 0 }; coach.say(vary('ten', ['Ten seconds! Empty the tank!', 'Ten seconds! Fast hands!']), 'normal'); }
      if (e.type === 'restWarning') coach.say(corner.reminder() ?? 'Ten seconds. Back in your stance.', 'essential');
      if (e.type === 'roundEnd') {
        coach.sfx.bell(3);
        for (const ev of apiRef.current?.tracker.punch.flush() ?? []) ctx.metrics.addPunch(combo.current?.read(ev) ?? ev);
        ctx.metrics.addRound();
        setCombo(null);
        scene.current.resting = true;
        const d = metricsDelta(roundSnap.current, ctx.metrics.m);
        setReport(d);
        if (e.round < clock.current.cfg.rounds) {
          coach.say('Time.', 'essential', 'urgent');
          later(() => { if (clock.current.phase === 'rest') apiRef.current?.personal?.endRound(); }, 1200);
          const t = corner.rest(title, e.round, reviewLog(ctx.metrics.m).roundCounts(title, e.round), d, cfg.restSec);
          setTalk(t);
          // after the bell, with a breath in between
          later(() => { if (clock.current.phase === 'rest' && !gassedRef.current) coach.say(t.say, 'essential'); }, 2200);
        }
      }
      if (e.type === 'done') finish({ gassed: false });
    }
    if (evs.length) setPhase(clock.current.phase);
  };

  // Round clock. With a fixed number of combos only the get-ready countdown uses it.
  useTick((dt) => {
    if (!live() || (fixed && clock.current.phase !== 'ready')) return;
    handleClock(clock.current.tick(dt));
  });

  const call = (now: number) => {
    const lvl = ctx.level;
    const c = { ...bcfg.current, beatMs: Math.round(bcfg.current.beatMs * flow.tempo * (closing.current ? 0.88 : redo.current.n > 1 ? 1.2 : 1)) };
    buzzed.current = false;
    // Bot-initiated swing or feint between combos (not called out — read the tell).
    if (!redo.current.combo && !fixed && !closing.current && combosDone.current >= 2 && kind.current === 'combo' && lvl >= 2 && !flow.noShows && rand() < pRef.current.incomingRate * 0.6) {
      const feint = lvl >= 5 && rand() < 0.3;
      kind.current = feint ? 'feint' : 'surprise';
      setCombo(surpriseAttack(now, c, rand, feint));
      if (lvl < 4) coach.sfx.incoming();
      redraw();
      return;
    }
    let toks: ComboToken[];
    const isRedo = !!redo.current.combo;
    const level = Math.max(1, pRef.current.comboLevel + (fixed ? 0 : flow.offset));
    if (redo.current.combo) toks = redo.current.combo;
    else if (cfg.combos?.length) toks = comboFor(cfg.combos[fixedIdx.current++ % cfg.combos.length], settings.stance);
    else if (cfg.placement) toks = placementCombo(combosDone.current, settings.stance);
    else if (closing.current) toks = picker.finisher(lvl);
    else if (work.current.combo && work.current.left > 0) { toks = work.current.combo; work.current.left--; }
    else if (lvl >= 3 && combosDone.current >= 3 && rand() < pRef.current.incomingRate * 0.7) toks = picker.defense(); // hands first, then the head
    else {
      toks = picker.next(level, cfg.weights ?? {}, lvl >= 4);
      if (!fixed) work.current = { combo: toks, left: repsFor(toks, lvl) - 1 };
    }
    kind.current = 'combo';
    const spoken = callText(toks, settings.callStyle, settings.stance);
    const slower = isRedo && redo.current.n > 1;
    const line = isRedo ? `${slower ? 'Slower.' : 'Again.'} ${spoken}` : spoken;
    coach.say(line, 'essential', 'urgent');
    scene.current.beatMs = c.beatMs;
    // A combination you haven't seen yet: he calls it, then throws it, then it's your turn.
    const key = comboToString(toks);
    if (settings.showCombos && !closing.current && toks.some((t) => t.kind === 'punch') && (slower || key !== lastShown.current)) {
      lastShown.current = key;
      const s = new ComboShow(toks, now + Math.max(0, coach.estimateMs(line) - 450), c.beatMs);
      setCombo(null);
      showing.current = { s, c };
      scene.current.show = s;
    } else yourTurn(toks, now, c, line);
    redraw();
  };

  const yourTurn = (toks: ComboToken[], now: number, c: BotConfig, line: string) => {
    const est = coach.estimateMs(line);
    setCombo(new BotCombo(toks, now, c, rand, { firstAtMs: est ? est + AFTER_CALL_MS : 0 }));
  };

  const round = () => (fixed ? undefined : clock.current.round);
  const watch = useRef<FormWatch>(null as unknown as FormWatch);
  const onCueResolved = (c: Cue, now: number, ev?: PunchEvent) => {
    if (c.kind === 'mitt') {
      if (c.grade === 'perfect' || c.grade === 'good' || c.grade === 'flawed') {
        const hard = ev ? power.rate(ev, c.token.base) : 0.6;
        scene.current.hit = { power: hard, t: c.resolvedAt ?? now };
        coach.sfx.pop({ base: c.token.base, target: c.token.target, speed: hard });
      } else if (c.grade !== 'unclear' && !buzzed.current) { buzzed.current = true; coach.sfx.bad(); } // one buzz per combo is plenty
      if (combo.current) apiRef.current?.mistake(fromMitt(c, ev, combo.current, now, round()));
      redraw();
      return;
    }
    const a = c as AttackCue;
    apiRef.current?.mistake(fromAttack(a, apiRef.current.tracker.head.offset(), round()));
    if (a.grade === 'tagged') {
      coach.sfx.thud(); scene.current.taggedAt = now; banner('TAGGED', '#ff3b3b');
    } else if (a.grade === 'perfect' || a.grade === 'dodged') {
      coach.sfx.whoosh(); coach.sfx.good();
      banner(a.move === 'duck' || a.move === 'roll' ? 'UNDER IT!' : a.move === 'pullBack' ? 'SAFE!' : 'SLIPPED!', '#22e07a');
    } else if (a.grade === 'held') banner('NO BITE!', '#22e07a');
    else if (a.grade === 'bit') { coach.sfx.bad(); banner('FEINT!', '#ffd400'); }
    redraw();
  };

  /** Next call: after `ms`, but never on top of what the coach is still saying. */
  const schedule = (now: number, ms: number) => { nextCallAt.current = now + Math.max(ms * flow.tempo, coach.freeInMs() + 250); };

  const onComboDone = (b: BotCombo, now: number) => {
    const r = b.result!;
    teachCombo(apiRef.current?.personal ?? null, b);
    if (b.noShow) apiRef.current?.takeBack(b); // resting isn't a mistake
    setCombo(null);
    redraw();
    const gap = 550 + Math.max(0, pRef.current.callIntervalMs - 2400) * 0.45;
    const attacks = b.cues.filter((c): c is AttackCue => c.kind === 'attack');
    if (kind.current === 'feint') {
      if (attacks[0]?.grade === 'bit') coach.say('That was a feint. Wait for the hips.', 'normal');
      schedule(now, 700);
      return;
    }
    for (const a of attacks) ctx.metrics.addHeadCall(a.grade === 'perfect' || a.grade === 'dodged');
    if (kind.current === 'surprise') {
      if (attacks[0]?.grade === 'tagged') coach.say(TELL_TEXT[attacks[0].tell].spoken, 'normal');
      schedule(now, 700);
      return;
    }
    combosDone.current++;
    const status = r.verdict.status;
    const clean = status === 'clean';
    const hasPunch = r.combo.some((t) => t.kind === 'punch');
    if (hasPunch && status !== 'unclear') ctx.metrics.addCombo(clean);
    const pace = fixed ? null : flow.record(b.noShow ? 'noShow' : status);
    if (clean) {
      redo.current = { combo: null, n: 0 };
      coach.sfx.good();
      const tm = b.timingMs(), word = praise();
      showFb(tm !== null && tm < b.cfg.beatMs * 0.2 ? 'On the beat!' : word, 'good');
      if (pace === 'up' && !steppedUp.current) { steppedUp.current = true; coach.say(vary('up', ['Good. Stepping it up.', 'Too easy. Bit more.']), 'normal'); }
      else if (flow.streak > 0 && flow.streak % 5 === 0) coach.say(`${flow.streak} in a row!`, 'normal');
      else if (rand() < (coach.verbosity === 'chatty' ? 0.5 : 0.25)) coach.say(word, 'normal', 'low');
    } else if (status === 'unclear') {
      redo.current = { combo: null, n: 0 };
      showFb(r.verdict.reason ?? 'Didn’t catch that', 'accent');
    } else if (b.noShow && flow.noShows > 1) {
      // Nobody's punching: don't nag, wait for them.
      redo.current = { combo: null, n: 0 };
      work.current.left = Math.max(work.current.left, 1); // same one again when you're back
      showFb('Hands up when ready', 'accent', 2500);
      if (flow.noShows % 2 === 0) coach.say(vary('idle', ['Take a breath. Hands up when you’re ready.', 'Whenever you’re ready.']), 'essential');
      schedule(now, 2600);
      return;
    } else {
      const reason = r.verdict.reason ?? 'not clean';
      const f = b.flaw && b.firstFlaw === r.verdict.reason ? b.flaw : null;
      showFb((f && flawShort(f.code, f.hand, settings.stance)) ?? reason, 'bad', 2000);
      const tagged = attacks.find((a) => a.grade === 'tagged');
      const why = f ? flawLine(f.code, f.base, f.hand, settings.stance) : `${capital(reason)}.`;
      const say = tagged && coach.verbosity === 'chatty' ? `${why} ${TELL_TEXT[tagged.tell].spoken}` : why;
      // The placement test measures you: every combo is a fresh one there.
      const mayRedo = !closing.current && !(fixed && !cfg.combos);
      if (mayRedo && redo.current.n < MAX_REDOS) {
        const n = redo.current.n + 1;
        redo.current = { combo: n === MAX_REDOS && !cfg.combos ? breakDown(b) : r.combo, n };
        coach.say(say, 'essential');
      } else {
        const tried = redo.current.n > 0;
        redo.current = { combo: null, n: 0 };
        work.current = { combo: null, left: 0 };
        coach.say(pace === 'down' ? `${why} Let’s slow it down.` : tried ? `${why} Moving on.` : why, 'essential');
      }
    }
    schedule(now, redo.current.combo ? 700 : closing.current ? 250 : gap);
    if (cfg.fixedCombos && combosDone.current >= cfg.fixedCombos) { clock.current.phase = 'done'; setPhase('done'); finish({ gassed: false }); }
  };

  // Bot clock: resolve timing, start the next call, metronome.
  useInterval(() => {
    const now = performance.now();
    const dt = Math.min(200, now - (lastTick.current || now));
    lastTick.current = now;
    if (!live() || clock.current.phase !== 'round') return;
    const b = combo.current, sh = showing.current;
    if (sh) {
      if (now < sh.s.end || coach.freeInMs() > 0 && now < sh.s.end + 1500) return;
      const line = vary('turn', ['Your turn.', 'Now you.', 'You.']);
      coach.say(line, 'essential', 'urgent');
      yourTurn(sh.s.combo, now, sh.c, line);
      redraw();
    } else if (b) {
      // The call is still being spoken: the mitts wait for it.
      const first = b.cues[0];
      if (!b.started && kind.current === 'combo' && coach.talking && (first.kind === 'mitt' ? first.at - now < 360 : first.tellAt - now < 60)) b.delay(dt);
      const head = apiRef.current?.tracker.head.offset() ?? null;
      for (const c of b.tick(now, head)) onCueResolved(c, now);
      if (b.done) { onComboDone(b, now); return; }
      // soft beat clicks while mitts are up
      const open = b.current();
      if (open?.kind === 'mitt') {
        for (const k of [2, 1]) {
          const tk = open.at - k * b.cfg.beatMs;
          if (now >= tk && now < tk + 200 && lastBeat.current < tk - 60) { lastBeat.current = now; coach.sfx.beat(k === 1); }
        }
      }
    // A call cuts in on whatever is being said, so it waits for a line that came up meanwhile ("Ten seconds!").
    } else if (now >= nextCallAt.current && (!coach.talking || now > nextCallAt.current + 2200)) call(now);
  }, 30, !finished.current);

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    const inRound = clock.current.phase === 'round';
    allowAutoPause(api, inRound && !gassedRef.current && ready.ok());
    const now = out.t;
    const dt = lastT.current ? Math.min(200, now - lastT.current) : 0;
    lastT.current = now;
    if (paused.current || gassedRef.current || finished.current) return;
    if (!ready.ok() || clock.current.phase === 'ready') {
      const ev = ready.feed(out);
      if (ev === 'lost') clock.current.restartReady();
      if (ev === 'found') nextCallAt.current = performance.now() + 1500;
      return;
    }
    if (!inRound) return;
    ctx.metrics.addActive(dt);
    if (out.ff?.feetVisible && out.form) ctx.metrics.addStance(out.form.stanceWidth === 'ok' && out.form.leadFootForward !== false, dt);
    if (out.guardDropped) { ctx.metrics.addGuardDrop(); api.mistake(fromGuard(out, api.tracker, round())); }
    watch.current ??= new FormWatch(api.tracker.opts.calib);
    api.mistake(watch.current.feed(out, round()));
    const b = combo.current;
    for (const ev of out.impacts) {
      const c = b?.onImpact(ev);
      if (c) onCueResolved(c, now, ev);
    }
    for (const seen of out.punches) {
      const ev = b?.read(seen) ?? seen;
      ctx.metrics.addPunch(ev);
      api.mistake(fromPunch(ev, out, api.tracker, round()));
      if (b?.onFinal(ev)) redraw(); // the chip turns red; the reason comes once, when the combo ends
    }
    if (out.head) b?.onHead(out.head);
  };

  const onPause = (v: boolean) => {
    paused.current = v;
    if (v) return;
    // Nothing that was in the air when you left counts against you.
    setCombo(null);
    ready.hold();
    nextCallAt.current = performance.now() + 2500;
    redraw();
  };

  const onGassed = () => {
    if (gassedRef.current || finished.current) return;
    const c = clock.current;
    const at = cfg.fixedCombos ? `${combosDone.current}/${cfg.fixedCombos} combos` : `round ${Math.max(1, c.round)}/${cfg.rounds}`;
    ctx.metrics.addGassed('pads', at);
    ctx.setIntensity(Math.max(0.6, ctx.intensity * 0.8));
    gassedRef.current = true;
    setCombo(null); scene.current.resting = true;
    setGassed(`Stopped at ${at}`);
  };

  const afterRecovery = () => {
    setGassed(null); gassedRef.current = false;
    const c = clock.current;
    if (fixed || c.easeOff(6) === 'resume') {
      scene.current.resting = c.phase !== 'round';
      ready.hold();
      nextCallAt.current = performance.now() + 2500;
      coach.say('Carrying on where you stopped. Easy pace.', 'essential', 'urgent');
      return;
    }
    setReport(null); setPhase(c.phase);
    coach.say('Easier pace now. Hands up.', 'essential', 'urgent');
  };

  const c = clock.current;
  const b = combo.current;
  const chips = phase === 'round' && b && kind.current === 'combo' ? b : null;
  const holding = !ready.ok();
  return (
    <CameraStage
      boxing
      thresholds={thresholds}
      onOutput={onOutput}
      onGassed={onGassed}
      onPauseChange={onPause}
      review={{ metrics: ctx.metrics.m, title }} record={ctx.record ? { title: cfg.title ?? 'Pad work' } : null}
      apiRef={apiRef}
      background={<BotCanvas scene={scene} />}
    >
      <div className="hud">
        {cfg.fixedCombos
          ? <div className="s-top"><div><div className="s-lbl">Combo</div><Live className="s-clock" get={() => `${Math.min(combosDone.current + (phase === 'round' ? 1 : 0), cfg.fixedCombos!)}/${cfg.fixedCombos}`} /></div>
              <div className="r"><div className="s-lbl">Clean</div><Live className="s-clock good" get={() => ctx.metrics.m.combos.clean} /></div></div>
          : phase !== 'rest' && <TopBar label={`Round ${Math.max(1, c.round)}/${c.cfg.rounds}`} time={() => (c.phase === 'ready' ? cfg.roundSec : c.remainingSec)} warn={() => c.phase === 'round' && c.remainingSec <= 10}
              statLabel={<>Punches</>} stat={() => Math.max(0, totalPunches(ctx.metrics.m) - totalPunches(roundSnap.current))} />}
        <div className="hud-mid">
          {(phase === 'ready' || holding) && !gassed && <GetReady ready={ready} sec={phase === 'ready' ? () => c.remainingSec : undefined} />}
          {phase === 'rest' && !holding && (
            <div className="s-panel">
              <Live className="s-count" get={() => fmtTime(c.remainingSec)} />
              {report && talk && <CornerCard talk={talk} />}
              {report ? <PunchReport m={report} pads brief={!!talk} title={`Round ${c.round} of ${c.cfg.rounds} done`} /> : <div className="s-sub">Round {c.round + 1} next</div>}
            </div>
          )}
        </div>
      </div>
      {phase === 'round' && !holding && <div className="s-low">
        <Feedback fb={fb} />
        {chips && <CallChips combo={chips.combo} states={chips.cues.map((q) => chipClass(q, chips.cues))} stance={settings.stance} />}
        {phase === 'round' && showing.current && <ShowChips show={showing.current.s} stance={settings.stance} />}
      </div>}
      {gassed && <Recovery seconds={Math.round(60 / Math.max(0.6, ctx.intensity))} note={gassed} coach={coach} onDone={afterRecovery} />}
    </CameraStage>
  );
}

/** The combination while he shows it: the chip of the move he's on lights up. */
function ShowChips({ show, stance }: { show: ComboShow; stance: 'orthodox' | 'southpaw' }) {
  const [i, setI] = useState(-1);
  useInterval(() => setI(show.index(performance.now())), 60);
  return <CallChips combo={show.combo} states={show.combo.map((_, k) => (k === i ? 'cur' : ''))} stance={stance} />;
}

function chipClass(q: Cue, all: Cue[]): string {
  if (!q.grade) return all.find((x) => !x.grade) === q ? 'cur' : '';
  if (q.grade === 'perfect' || q.grade === 'good' || q.grade === 'dodged' || q.grade === 'held') return 'clean';
  if (q.grade === 'unclear') return 'unclear';
  return 'miss';
}

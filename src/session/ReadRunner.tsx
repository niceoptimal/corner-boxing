// "Read the punch" drill: the bot shows a tell, then throws (or feints). Get off the line on real
// punches, stay calm on feints. Trains the eyes, not the fists.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { botConfig, surpriseAttack, TELL_TEXT, type AttackCue, type BotCombo, type TellKind } from '../engine/padBot';
import { rng } from '../engine/combos';
import type { HeadMoveType } from '../engine/types';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { allowAutoPause, GetReady, useInterval, usePauseWhenHidden, useReady, type SessionCtx } from './common';
import { vary } from './coachLines';
import { BotCanvas } from './BotCanvas';
import type { BotScene } from './botDraw';
import { fromAttack } from './review/report';

export interface ReadConfig {
  reps: number;
  /** 0..1 share of feints */
  feintRate: number;
  tells?: TellKind[];
  moves?: HeadMoveType[];
  /** 1 = big obvious tells (learning), 0.5 = subtle */
  tellAmp: number;
  /** show the tell's name on screen */
  label: boolean;
  /** tell duration multiplier (>1 = slower) */
  slow?: number;
}

export interface ReadResult { dodged: number; tagged: number; held: number; bit: number; total: number; byTell: Record<string, { ok: number; n: number }> }

export function ReadRunner({ ctx, cfg, onDone }: { ctx: SessionCtx; cfg: ReadConfig; onDone: (r: ReadResult) => void }) {
  const { settings } = useStore();
  const rand = useMemo(() => rng(Date.now() & 0xffff), []);
  const base = botConfig(ctx.level, ctx.intensity, settings.stance);
  const bcfg = { ...base, tellMs: Math.round(base.tellMs * (cfg.slow ?? 1)) };
  const scene = useRef<BotScene>({ stance: settings.stance, beatMs: bcfg.beatMs, combo: null, tellAmp: cfg.tellAmp, labelTells: cfg.label, taggedAt: -1e9, banner: null, resting: true });
  const cur = useRef<BotCombo | null>(null);
  const next = useRef(Infinity);
  const paused = useRef(false);
  const apiRef = useRef<StageApi | null>(null);
  const res = useRef<ReadResult>({ dodged: 0, tagged: 0, held: 0, bit: 0, total: 0, byTell: {} });
  const done = useRef(false);
  const streak = useRef(0);
  const [, force] = useState(0);
  const coach = ctx.coach;
  const ready = useReady(coach);
  const banner = (text: string, color: string) => { scene.current.banner = { text, color, t: performance.now() }; };
  const set = (b: BotCombo | null) => { cur.current = b; scene.current.combo = b; };
  usePauseWhenHidden(apiRef, coach, () => !done.current && ready.ok());

  useEffect(() => {
    coach.say(`Read the punch. Don’t throw, just watch and move your head.${cfg.feintRate > 0 ? ' Some are fakes: stay still on those.' : ''}`, 'essential');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useInterval(() => {
    if (paused.current || done.current || !ready.ok()) return;
    const now = performance.now();
    const b = cur.current;
    if (!b) {
      if (now < next.current) return;
      const r = res.current;
      if (r.total >= cfg.reps) {
        done.current = true;
        coach.sfx.bell(1);
        coach.say(`That’s the set. You read ${r.dodged + r.held} of ${r.total}.`, 'essential', 'urgent');
        onDone(r);
        return;
      }
      const feint = rand() < cfg.feintRate;
      const tell = cfg.tells ? cfg.tells[Math.floor(rand() * cfg.tells.length)] : undefined;
      set(surpriseAttack(now, bcfg, rand, feint, tell, cfg.moves));
      return;
    }
    for (const c of b.tick(now, apiRef.current?.tracker.head.offset() ?? null)) {
      if (c.kind !== 'attack') continue;
      const a = c as AttackCue;
      apiRef.current?.mistake(fromAttack(a, apiRef.current.tracker.head.offset()));
      const r = res.current;
      r.total++;
      const t = (r.byTell[a.tell] ??= { ok: 0, n: 0 });
      t.n++;
      const ok = a.grade !== 'tagged' && a.grade !== 'bit';
      if (!a.feint) ctx.metrics.addHeadCall(ok);
      streak.current = ok ? streak.current + 1 : 0;
      if (a.grade === 'perfect' || a.grade === 'dodged') { r.dodged++; t.ok++; coach.sfx.whoosh(); coach.sfx.good(); banner(a.move === 'duck' || a.move === 'roll' ? 'UNDER IT!' : a.move === 'pullBack' ? 'SAFE!' : 'SLIPPED!', '#22e07a'); }
      else if (a.grade === 'tagged') { r.tagged++; coach.sfx.thud(); scene.current.taggedAt = now; banner('TAGGED', '#ff3b3b'); coach.say(a.move && a.attack.includes('Hook') ? 'That was a hook. Go under it.' : TELL_TEXT[a.tell].spoken, 'essential'); }
      else if (a.grade === 'held') { r.held++; t.ok++; coach.sfx.good(); banner('NO BITE!', '#22e07a'); }
      else if (a.grade === 'bit') { r.bit++; coach.sfx.bad(); banner('FEINT!', '#ffd400'); coach.say('Feint. The hips didn’t commit.', 'normal'); }
      if (streak.current === 4) coach.say(vary('read', ['Good eyes.', 'You’re reading him.']), 'normal');
      force((n) => n + 1);
    }
    if (b.done) { set(null); next.current = now + Math.max(1000 + rand() * 1600, coach.freeInMs() + 500); }
  }, 30, true);

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    allowAutoPause(api, ready.ok() && !done.current);
    if (paused.current || done.current) return;
    if (!ready.ok()) {
      if (ready.feed(out) === 'found') { scene.current.resting = false; next.current = performance.now() + 2200; }
      return;
    }
    if (out.head) cur.current?.onHead(out.head);
  };

  const r = res.current;
  return (
    <CameraStage boxing review={{ metrics: ctx.metrics.m, title: 'Reading punches' }} record={ctx.record ? { title: 'Reading punches' } : null} onOutput={onOutput} apiRef={apiRef} gassedButton={false} background={<BotCanvas scene={scene} />}
      onPauseChange={(v) => { paused.current = v; if (!v) { set(null); ready.hold(); } }}>
      <div className="hud">
        <div className="s-top">
          <div><div className="s-lbl">Punch</div><span className="s-clock">{Math.min(r.total + (ready.waiting ? 0 : 1), cfg.reps)}/{cfg.reps}</span></div>
          <div className="r"><div className="s-lbl">Read right</div><span className="s-clock good">{r.dodged + r.held}</span></div>
        </div>
        <div className="hud-mid">{ready.waiting && <GetReady ready={ready} />}</div>
      </div>
    </CameraStage>
  );
}

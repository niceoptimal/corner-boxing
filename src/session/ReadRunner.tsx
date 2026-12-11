// "Read the punch" drill: the bot shows a tell, then throws (or feints). Get off the line on real
// punches, stay calm on feints. Trains the eyes, not the fists.
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../app/store';
import { botConfig, surpriseAttack, TELL_TEXT, type AttackCue, type BotCombo, type TellKind } from '../engine/padBot';
import { rng } from '../engine/combos';
import type { HeadMoveType } from '../engine/types';
import type { TrackerOutput } from '../engine/tracker';
import { CameraStage, type StageApi } from './CameraStage';
import { useInterval, type SessionCtx } from './common';
import { BotCanvas } from './BotCanvas';
import type { BotScene } from './botDraw';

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
  const scene = useRef<BotScene>({ stance: settings.stance, beatMs: bcfg.beatMs, combo: null, tellAmp: cfg.tellAmp, labelTells: cfg.label, taggedAt: -1e9, banner: null, resting: false });
  const cur = useRef<BotCombo | null>(null);
  const next = useRef(performance.now() + 2500);
  const paused = useRef(false);
  const apiRef = useRef<StageApi | null>(null);
  const res = useRef<ReadResult>({ dodged: 0, tagged: 0, held: 0, bit: 0, total: 0, byTell: {} });
  const done = useRef(false);
  const [, force] = useState(0);
  const banner = (text: string, color: string) => { scene.current.banner = { text, color, t: performance.now() }; };

  useInterval(() => {
    if (paused.current || done.current) return;
    const now = performance.now();
    const b = cur.current;
    if (!b) {
      if (now < next.current) return;
      if (res.current.total >= cfg.reps) {
        done.current = true;
        ctx.coach.say('That’s the set.', 'essential');
        onDone(res.current);
        return;
      }
      const feint = rand() < cfg.feintRate;
      const tell = cfg.tells ? cfg.tells[Math.floor(rand() * cfg.tells.length)] : undefined;
      const nb = surpriseAttack(now, bcfg, rand, feint, tell, cfg.moves);
      cur.current = nb; scene.current.combo = nb;
      return;
    }
    for (const c of b.tick(now, apiRef.current?.tracker.head.offset() ?? null)) {
      if (c.kind !== 'attack') continue;
      const a = c as AttackCue;
      const r = res.current;
      r.total++;
      const t = (r.byTell[a.tell] ??= { ok: 0, n: 0 });
      t.n++;
      if (a.grade === 'perfect' || a.grade === 'dodged') { r.dodged++; t.ok++; ctx.coach.sfx.whoosh(); ctx.coach.sfx.good(); banner(a.move === 'duck' || a.move === 'roll' ? 'UNDER IT!' : 'SLIPPED!', '#22e07a'); }
      else if (a.grade === 'tagged') { r.tagged++; ctx.coach.sfx.thud(); scene.current.taggedAt = now; banner('TAGGED', '#ff3b3b'); ctx.coach.say(TELL_TEXT[a.tell].spoken, 'essential'); }
      else if (a.grade === 'held') { r.held++; t.ok++; banner('DIDN’T BITE', '#22e07a'); }
      else if (a.grade === 'bit') { r.bit++; ctx.coach.sfx.bad(); banner('FEINT!', '#ffd400'); ctx.coach.say('Feint. The hips didn’t commit.', 'normal'); }
      force((n) => n + 1);
    }
    if (b.done) { cur.current = null; scene.current.combo = null; next.current = now + 1200 + rand() * 1600; }
  }, 30, true);

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    apiRef.current = api;
    if (out.head) cur.current?.onHead(out.head);
  };

  const r = res.current;
  return (
    <CameraStage boxing onOutput={onOutput} apiRef={apiRef} onPauseChange={(v) => { paused.current = v; }} gassedButton={false} background={<BotCanvas scene={scene} />}>
      <div className="hud">
        <div className="hud-top">
          <div className="pill"><div className="lbl">Read the punch</div><div className="big num">{Math.min(r.total, cfg.reps)}/{cfg.reps}</div></div>
          <div className="pill" style={{ textAlign: 'right' }}><div className="lbl">Read right</div><div className="big num">{r.dodged + r.held}</div></div>
        </div>
      </div>
    </CameraStage>
  );
}

// Tracking Check: the coach calls 18 punches (3 of each); you throw each one. Scores how well
// the tracker reads YOU in THIS spot (light, distance, phone angle), and can export the session
// (pose landmarks only, never video) so the detector can be tuned on real punches.
import { useMemo, useRef, useState } from 'react';
import { Check, Lightbulb, Minus, RotateCcw, Send, X } from 'lucide-react';
import { useStore } from '../app/store';
import { CameraStage, type StageApi } from '../session/CameraStage';
import { StartGate } from '../session/StartGate';
import { Coach } from '../session/coach';
import { makeCalls, scoreCheck, WINDOW_MS, type Call, type CheckScore } from '../engine/trackCheck';
import { rng } from '../engine/combos';
import { PUNCH_LABELS, PUNCH_NAME, PUNCH_NUMBER, sideName } from '../engine/punchDetector';
import type { TrackerOutput } from '../engine/tracker';
import type { PoseFrame, PunchEvent } from '../engine/types';
import { CountUp, Page, Stat } from '../ui/components';
import { toast } from '../ui/sheet';
import { setKV } from '../data/db';
import { useCoachData } from '../data/coachData';
import { distance } from '../data/settings';
import { Live } from './Live';
import { shareText } from '../lib/shareFile';
import { haptic } from '../lib/native';

interface Result { before: number | null; score: CheckScore; fps: number; delegate: string; fixture: string }

export function TrackCheck() {
  const { back, settings } = useStore();
  const { lastCheck } = useCoachData();
  const before = useRef(lastCheck?.score ?? null);
  const [result, setResult] = useState<Result | null>(null);
  const [run, setRun] = useState(0);
  const done = (r: Omit<Result, 'before'>) => {
    setResult({ ...r, before: before.current });
    before.current = r.score.score;
    setKV('lastCheck', { score: r.score.score, date: Date.now() }).catch(() => {});
  };
  if (result) return <CheckResult r={result} onAgain={() => { setResult(null); setRun((n) => n + 1); }} />;
  return (
    <Live key={run} what="check" onLeave={back}>
      <StartGate title="Tracking check" sub={`Stand where you train, about ${distance(2.5, settings.units)} from the phone. The coach calls 18 punches. Throw each one once, then back to guard. About a minute.`} onCancel={back}>
        <CheckRunner onDone={done} onCancel={back} />
      </StartGate>
    </Live>
  );
}

const SETTLE_MS = 4000;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

function CheckRunner({ onDone, onCancel }: { onDone: (r: Omit<Result, 'before'>) => void; onCancel: () => void }) {
  const { settings, calib } = useStore();
  const coach = useRef(new Coach(settings.verbosity)).current;
  const calls = useRef<Call[] | null>(null);
  const events = useRef<PunchEvent[]>([]);
  const frames = useRef<PoseFrame[]>([]);
  const fpsSamples = useRef<number[]>([]);
  const said = useRef(-1);
  const done = useRef(false);
  const [ui, setUi] = useState({ idx: -1, last: null as null | 'hit' | 'wrong' | 'miss', ready: false });
  const rand = useMemo(() => rng(Date.now() & 0xffff), []);

  const onRaw = (f: PoseFrame | null, t: number, fps: number) => {
    if (fps > 0) fpsSamples.current.push(fps);
    if (!f) return;
    frames.current.push({ t: Math.round(t * 10) / 10, aspect: f.aspect,
      image: f.image.map((p) => ({ x: r4(p.x), y: r4(p.y), z: r4(p.z), visibility: Math.round((p.visibility ?? 1) * 100) / 100 })),
      world: f.world.map((p) => ({ x: r4(p.x), y: r4(p.y), z: r4(p.z), visibility: Math.round((p.visibility ?? 1) * 100) / 100 })) });
  };

  const onOutput = (out: TrackerOutput, api: StageApi) => {
    if (done.current) return;
    if (!calls.current) {
      if (!out.quality.upperBodyOk) return;
      calls.current = makeCalls(out.t + SETTLE_MS, rand);
      coach.say('Tracking check. Guard up. Throw each punch I call, once, then back to guard.', 'essential', 'urgent');
    }
    const cs = calls.current;
    events.current.push(...out.punches);
    // Call the next punch on time.
    const next = cs.findIndex((c) => c.t > out.t) - 1;
    const idx = next === -2 ? cs.length - 1 : next;
    if (idx >= 0 && idx !== said.current && out.t >= cs[idx].t) {
      said.current = idx;
      api.personal?.called(cs[idx].base, cs[idx].t, 'check');
      coach.sfx.beep();
      coach.say(sideName(cs[idx].base, settings.stance), 'essential', 'urgent');
    }
    // Live feedback on the current call.
    if (idx >= 0) {
      const c = cs[idx];
      const ev = events.current.find((e) => e.tPeak >= c.t + 120 && e.tPeak <= c.t + WINDOW_MS);
      const last: typeof ui.last = ev ? (ev.base === c.base ? 'hit' : 'wrong') : out.t > c.t + WINDOW_MS ? 'miss' : null;
      if (last !== ui.last || idx !== ui.idx) {
        if (last === 'hit' && ui.last !== 'hit') { coach.sfx.good(); haptic.success(); }
        if (last === 'wrong' && ui.last !== 'wrong') haptic.warn();
        setUi({ idx, last, ready: true });
      }
    } else if (!ui.ready) setUi((u) => ({ ...u, ready: true }));
    // Finished: last window closed (+ time for its final event).
    if (out.t > cs[cs.length - 1].t + WINDOW_MS + 1500) {
      done.current = true;
      coach.sfx.bell(1);
      const score = scoreCheck(cs, events.current);
      const f = fpsSamples.current.slice(10);
      const fps = f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0;
      const delegate = (window as unknown as { __delegate?: string }).__delegate ?? '?';
      const fixture = JSON.stringify({
        app: 'corner-fixture', version: 2, kind: 'trackcheck', stance: settings.stance, calib,
        meta: { fps: Math.round(fps * 10) / 10, delegate, model: settings.model, date: new Date().toISOString(), score: score.score },
        calls: cs, frames: frames.current,
      });
      coach.say(`Done. ${score.score} out of 100.`, 'essential', 'urgent');
      setTimeout(() => onDone({ score, fps, delegate, fixture }), 900);
    }
  };

  const cs = calls.current;
  const cur = cs && ui.idx >= 0 ? cs[ui.idx] : null;
  return (
    <CameraStage boxing gassedButton={false} onOutput={onOutput} onRaw={onRaw}>
      <div className="hud">
        <div className="hud-top">
          <button className="btn small-btn" onClick={onCancel}>Stop</button>
          <div className="pill"><div className="lbl">Call</div><div className="big">{Math.max(0, ui.idx + 1)}/{cs?.length ?? 18}</div></div>
        </div>
        <div className="hud-mid">
          {!cs && <div className="callout">Step in · guard up</div>}
          {cs && !cur && <div className="callout accent">Get ready</div>}
          {cur && (<>
            <div className="eyebrow accent" style={{ fontSize: 14 }}>Throw</div>
            <div className={`callout ${ui.last === 'hit' ? 'good' : ui.last === 'wrong' || ui.last === 'miss' ? 'bad' : ''}`}>{PUNCH_NUMBER[cur.base] ? `${PUNCH_NUMBER[cur.base]} · ` : ''}{sideName(cur.base, settings.stance)}</div>
            <div className="check-mark">{ui.last === 'hit' ? <Check size={56} /> : ui.last === 'wrong' ? <Minus size={56} /> : ui.last === 'miss' ? <X size={56} /> : null}</div>
            <div className="check-say" role="status">{ui.last === 'wrong' ? 'Seen as another punch' : ui.last === 'miss' ? 'Not seen' : ''}</div>
          </>)}
        </div>
        <div className="hud-bot"><span className="muted small">Only your joint positions are kept, never video.</span></div>
      </div>
    </CameraStage>
  );
}

function CheckResult({ r, onAgain }: { r: Result; onAgain: () => void }) {
  const { settings, calib, go } = useStore();
  const { score: s } = r;
  const n = s.calls.length;
  const grade = s.score >= 90 ? 'Reads you very well here' : s.score >= 75 ? 'Reads you well here' : s.score >= 55 ? 'Misses some of your punches' : 'Struggles to read you here';
  const tips: string[] = [];
  if (!calib || calib.stance !== settings.stance) tips.push('You haven’t calibrated for this stance yet. Do that first.');
  if (r.fps && r.fps < 20) tips.push(`Tracking ran at ${r.fps.toFixed(0)} frames a second, which is slow. Close other apps${settings.model === 'full' ? ' and switch the tracking model to Fast in Settings' : ''}.`);
  const missed = PUNCH_LABELS.filter((p) => s.perType[p].counted < s.perType[p].calls);
  const mixed = PUNCH_LABELS.filter((p) => s.perType[p].counted > s.perType[p].hits);
  if (missed.length) tips.push(`Missed: ${missed.map((p) => PUNCH_NAME[p]).join(', ')}. Turn slightly side-on to the phone and keep both elbows in view.`);
  if (mixed.length) tips.push(`Seen, but taken for another punch: ${mixed.map((p) => PUNCH_NAME[p]).join(', ')}. Throw them fully and come back to guard in between.`);
  if (s.falsePunches > 1) tips.push(`${s.falsePunches} extra punches were counted that nobody called. Keep your guard still between calls, or move the phone back a little.`);
  if (!tips.length) tips.push('Nothing to fix. This spot works.');
  const diff = r.before === null ? null : s.score - r.before;
  const send = async () => {
    try { if (await shareText(r.fixture, `corner-trackcheck-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`) === 'saved') toast('Saved to your downloads', 'good'); }
    catch { toast('Couldn’t share it. Try again.', 'bad'); }
  };
  return (
    <Page title="Tracking check" footer={<button className="btn primary big block" onClick={onAgain}><RotateCcw size={18} /> Run again</button>}>
      <div className="level-hero"><span className="n"><CountUp value={s.score} /></span><span className="muted">out of 100</span></div>
      <p className="lead center">{grade}.{diff !== null && <span className="muted"> {diff === 0 ? 'Same as last time.' : `${Math.abs(diff)} ${diff > 0 ? 'better' : 'worse'} than last time.`}</span>}</p>
      <div className="card kpis three"><Stat v={`${s.counted}/${n}`} k="Seen" /><Stat v={`${s.hits}/${n}`} k="Right punch" /><Stat v={s.falsePunches} k="Extra" /></div>
      <section className="card sec plain"><h3 className="sec-h"><Lightbulb size={16} /> What to change</h3><ul>{tips.map((t, i) => <li key={i}>{t}</li>)}</ul>{(!calib || calib.stance !== settings.stance) && <button className="btn block" style={{ marginTop: 14 }} onClick={() => go({ name: 'calibrate' })}>Calibrate now</button>}</section>
      <section className="card">
        <h3 className="sec-h">By punch</h3>
        {PUNCH_LABELS.map((p) => {
          const t = s.perType[p];
          return (
            <div key={p} className="check-row">
              <span className="num">{PUNCH_NUMBER[p]}</span>
              <span className="name">{PUNCH_NAME[p]}</span>
              <span className="dots" role="img" aria-label={`${t.hits} right, ${t.counted - t.hits} wrong punch, ${t.calls - t.counted} missed`}>{Array.from({ length: t.calls }, (_, i) => i < t.hits ? <i key={i} className="hit"><Check size={13} strokeWidth={3.5} /></i> : i < t.counted ? <i key={i} className="part"><Minus size={13} strokeWidth={3.5} /></i> : <i key={i} className="miss"><X size={13} strokeWidth={3.5} /></i>)}</span>
            </div>
          );
        })}
        <div className="small muted" style={{ marginTop: 12 }}><Check size={13} strokeWidth={3} /> right, <Minus size={13} strokeWidth={3} /> taken for another punch, <X size={13} strokeWidth={3} /> missed.{r.fps ? ` Ran at ${r.fps.toFixed(0)} frames a second${r.delegate === 'CPU' ? ' without the graphics chip, so slower than it could be' : ''}.` : ''}</div>
      </section>
      <section className="card">
        <b>Help improve the tracking</b>
        <p className="small muted" style={{ margin: '4px 0 12px' }}>Share the joint positions from this check, never video, with whoever works on the app. You choose where it goes.</p>
        <button className="btn block" onClick={send}><Send size={18} /> Share this check</button>
      </section>
    </Page>
  );
}

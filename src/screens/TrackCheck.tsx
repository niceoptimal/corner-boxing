// Tracking Check: the coach calls 18 punches (3 of each); you throw each one. Scores how well
// the tracker reads YOU in THIS spot (light, distance, phone angle), and can export the session
// (pose landmarks only, never video) so the detector can be tuned on real punches.
import { useMemo, useRef, useState } from 'react';
import { Activity, Gauge, Send, RotateCcw, Check, X, Minus } from 'lucide-react';
import { useStore } from '../app/store';
import { CameraStage } from '../session/CameraStage';
import { StartGate } from '../session/StartGate';
import { Coach } from '../session/coach';
import { makeCalls, scoreCheck, WINDOW_MS, type Call, type CheckScore } from '../engine/trackCheck';
import { rng } from '../engine/combos';
import { PUNCH_LABELS, PUNCH_NAME, PUNCH_NUMBER } from '../engine/punchDetector';
import type { TrackerOutput } from '../engine/tracker';
import type { PoseFrame, PunchEvent } from '../engine/types';
import { Page } from '../ui/components';
import { shareText } from '../lib/shareFile';
import { haptic } from '../lib/native';

interface Result { score: CheckScore; fps: number; delegate: string; fixture: string }

export function TrackCheck() {
  const { back } = useStore();
  const [result, setResult] = useState<Result | null>(null);
  const [run, setRun] = useState(0);
  if (result) return <CheckResult r={result} onAgain={() => { setResult(null); setRun((n) => n + 1); }} />;
  return (
    <StartGate key={run} title="Tracking check" sub="Stand where you train. I’ll call 18 punches — throw each one once, back to guard. About a minute." onCancel={back}>
      <CheckRunner onDone={setResult} onCancel={back} />
    </StartGate>
  );
}

const SETTLE_MS = 4000;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

function CheckRunner({ onDone, onCancel }: { onDone: (r: Result) => void; onCancel: () => void }) {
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

  const onOutput = (out: TrackerOutput) => {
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
      coach.sfx.beep();
      coach.say(`${PUNCH_NAME[cs[idx].base]}`, 'essential', 'urgent');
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
          <button className="btn ghost" onClick={onCancel}>‹ Stop</button>
          <div className="pill"><div className="lbl">Call</div><div className="big">{Math.max(0, ui.idx + 1)}/{cs?.length ?? 18}</div></div>
        </div>
        <div className="hud-mid">
          {!cs && <div className="callout">Step in · guard up</div>}
          {cs && !cur && <div className="callout accent">Get ready</div>}
          {cur && (<>
            <div className="eyebrow accent" style={{ fontSize: 14 }}>Throw</div>
            <div className={`callout ${ui.last === 'hit' ? 'good' : ui.last === 'wrong' || ui.last === 'miss' ? 'bad' : ''}`}>{PUNCH_NUMBER[cur.base]} · {PUNCH_NAME[cur.base]}</div>
            <div className="check-mark">{ui.last === 'hit' ? <Check size={56} /> : ui.last === 'wrong' ? <Minus size={56} /> : ui.last === 'miss' ? <X size={56} /> : null}</div>
          </>)}
        </div>
        <div className="hud-bot"><span className="muted small">Pose landmarks only are kept for the report — no video.</span></div>
      </div>
    </CameraStage>
  );
}

function CheckResult({ r, onAgain }: { r: Result; onAgain: () => void }) {
  const { back } = useStore();
  const { score: s } = r;
  const n = s.calls.length;
  const grade = s.score >= 90 ? 'Locked in' : s.score >= 75 ? 'Good' : s.score >= 55 ? 'Patchy' : 'Struggling';
  const tips: string[] = [];
  if (r.fps && r.fps < 20) tips.push(`Tracking ran at ${r.fps.toFixed(0)} fps — close other apps; if it stays low, switch the model to Lite in Settings.`);
  if (r.delegate === 'CPU') tips.push('Tracking is running on the CPU, not the graphics chip — it will be slower on this device.');
  const missed = PUNCH_LABELS.filter((p) => s.perType[p].counted < s.perType[p].calls);
  if (missed.length) tips.push(`Missed most: ${missed.map((p) => PUNCH_NAME[p]).join(', ')}. Turn slightly side-on to the phone and make sure both elbows stay in shot.`);
  if (s.falsePunches > 1) tips.push(`${s.falsePunches} punches were read that you didn’t throw — keep the guard still between calls, or move the phone a little further back.`);
  if (!tips.length) tips.push('Nothing to fix — this spot works well.');
  return (
    <Page title="Tracking check" onBack={back}>
      <div className="card summary-hero">
        <div className="eyebrow accent">{grade}</div>
        <div className="huge l" style={{ textShadow: 'none' }}>{s.score}</div>
        <div className="muted">out of 100</div>
      </div>
      <div className="card kpis">
        <div className="stat"><span className="v">{s.counted}/{n}</span><span className="k">counted</span></div>
        <div className="stat"><span className="v">{s.hits}/{n}</span><span className="k">right type</span></div>
        <div className="stat"><span className="v">{s.falsePunches}</span><span className="k">false</span></div>
      </div>
      <div className="card">
        <div className="eyebrow" style={{ marginBottom: 10 }}>By punch</div>
        {PUNCH_LABELS.map((p) => {
          const t = s.perType[p];
          return (
            <div key={p} className="check-row">
              <span className="num">{PUNCH_NUMBER[p]}</span>
              <span className="name">{PUNCH_NAME[p]}</span>
              <span className="dots">{Array.from({ length: t.calls }, (_, i) => <i key={i} className={i < t.hits ? 'hit' : i < t.counted ? 'part' : 'miss'} />)}</span>
            </div>
          );
        })}
        <div className="muted small" style={{ marginTop: 8 }}>Green: read right · amber: counted, wrong type · red: missed</div>
      </div>
      <div className="card">
        <div className="eyebrow" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}><Gauge size={14} /> Tracking</div>
        <div className="row" style={{ gap: 18 }}>
          <span><b>{r.fps ? r.fps.toFixed(0) : '–'}</b> <span className="muted small">fps</span></span>
          <span><b>{r.delegate}</b> <span className="muted small">processor</span></span>
        </div>
      </div>
      <div className="card">
        <div className="eyebrow" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}><Activity size={14} /> What to change</div>
        {tips.map((t, i) => <p key={i} style={{ margin: '6px 0' }}>{t}</p>)}
      </div>
      <div className="sticky-cta">
        <button className="btn block" onClick={() => shareText(r.fixture, `corner-trackcheck-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`)}><Send size={18} /> Send recording</button>
        <button className="btn primary block" onClick={onAgain}><RotateCcw size={18} /> Run again</button>
      </div>
      <p className="muted small" style={{ textAlign: 'center' }}>“Send recording” shares the pose landmarks (no video) so the punch detector can be tuned on your real punches.</p>
    </Page>
  );
}

// The test round: about three minutes of called punches, combinations, bouncing and rolling. It scores
// itself, and its one file (joint positions, never video) lets the tracking be tuned on real punches.
import { useRef, useState } from 'react';
import { RotateCcw, Send } from 'lucide-react';
import { useStore } from '../app/store';
import { distance } from '../data/settings';
import { rng } from '../engine/combos';
import { STEP_BACK, tooTight } from '../engine/frameQuality';
import { PosePacker } from '../engine/poseFile';
import { PUNCH_LABELS, PUNCH_NAME } from '../engine/punchDetector';
import { makeRound, scoreRound, sureAnswers, wait, type RoundScore, type Section, type Step, type Tally } from '../engine/testRound';
import type { TrackerOutput } from '../engine/tracker';
import type { PoseFrame, PunchBase, PunchEvent } from '../engine/types';
import { shareText } from '../lib/shareFile';
import { CameraStage, type StageApi } from '../session/CameraStage';
import { Coach } from '../session/coach';
import { StartGate } from '../session/StartGate';
import { CountUp, Page, Stat } from '../ui/components';
import { askSheet, toast } from '../ui/sheet';
import { Live } from './Live';

interface Result { /** punches this phone learned from */ learned: number; score: RoundScore; fps: number; file: string; name: string }
const SECTION: Record<Section, string> = { bounce: 'Bouncing', singles: 'Single punches', combos: 'Combinations', rolls: 'Slipping and rolling', side: 'Side-on' };

export function TestRound() {
  const { back, settings } = useStore();
  const [result, setResult] = useState<Result | null>(null);
  const [run, setRun] = useState(0);
  const [sent, setSent] = useState(false);
  const page = result && <TestResult r={result} sent={sent} onSent={() => setSent(true)} onAgain={() => { setResult(null); setSent(false); setRun((n) => n + 1); }} />;
  if (page && sent) return page;
  // until the file is sent, leaving asks first: three minutes of work would be gone
  return (
    <Live key={run} what="test round" onLeave={back}>
      {page || (
        <StartGate title="Test round" sub={`About 3 minutes, ${distance(2.5, settings.units)} from the phone. The coach calls every punch and combination, and tells you when to only bounce or roll. Throw them the way you really do.`} onCancel={back}>
          <Runner onDone={setResult} onCancel={back} />
        </StartGate>
      )}
    </Live>
  );
}

/** Out of the picture, or the phone was put away: the round waits. */
const LOST_MS = 700;
/** Away for longer than this (a phone call, say): time to get back into place before the next call. */
const AWAY_MS = 2500, BACK_IN_MS = 3500, BACK_IN_MAX_MS = 20_000;

function Runner({ onDone, onCancel }: { onDone: (r: Result) => void; onCancel: () => void }) {
  const { settings, calib } = useStore();
  const coach = useRef(new Coach(settings.verbosity)).current;
  const st = useRef({ steps: null as Step[] | null, idx: -1, last: 0, seen: false, done: false, events: [] as PunchEvent[], poses: new PosePacker(), tight: 0, told: -1e9, back: 0, fps: [] as number[] }).current;
  const [ui, setUi] = useState({ idx: -1, left: 0, lost: false });
  const [close, setClose] = useState(false);
  const show = (idx: number, left: number, lost: boolean) => setUi((u) => (u.idx === idx && u.left === left && u.lost === lost ? u : { idx, left, lost }));

  const stage = useRef<StageApi | null>(null);
  /** The round waits while it asks; a minute or two of punches shouldn't go with one tap. */
  const stop = async () => {
    if (!st.steps || st.done) { if (!st.done) onCancel(); return; }
    stage.current?.setPaused(true);
    const a = await askSheet({ title: 'Stop the test round?', body: <p>There’s no file until the round is finished, so this one would be lost.</p>, actions: [{ value: 'stop', label: 'Stop', tone: 'danger' }], cancel: 'Keep going' });
    if (a) onCancel(); else stage.current?.setPaused(false);
  };

  const onRaw = (f: PoseFrame | null, t: number, fps: number) => {
    st.seen = !!f;
    if (st.done) return;
    if (f) { if (fps > 0) st.fps.push(fps); if (st.steps) st.poses.add({ ...f, t }); }
    else if (st.steps && t - st.last > LOST_MS) setUi((u) => (u.lost ? u : { ...u, lost: true }));
  };

  const onOutput = (out: TrackerOutput) => {
    if (st.done || !st.seen || out.gesture.paused) return; // the round waits: the steps move by the gap below
    if (!st.steps) {
      if (!out.quality.upperBodyOk) return;
      // too close and the hands leave the picture: that would be measured as missed punches
      if (tooTight(out.frame?.image, out.frame?.aspect) && out.t - (st.tight ||= out.t) < 15000) {
        if (out.t - st.told > 6000 && coach.freeInMs() < 250) { st.told = out.t; coach.say(STEP_BACK, 'essential'); }
        setClose(true);
        return;
      }
      setClose(false);
      st.steps = makeRound(out.t + 600, rng(Date.now() & 0xffff), settings.stance);
      st.last = out.t;
    }
    const steps = st.steps, gap = out.t - st.last;
    if (gap > AWAY_MS) {
      // seen again, but maybe still right at the phone: it goes on once you're in place
      st.back ||= out.t;
      if ((!out.quality.upperBodyOk || tooTight(out.frame?.image, out.frame?.aspect)) && out.t - st.back < BACK_IN_MAX_MS) { setUi((u) => (u.lost ? u : { ...u, lost: true })); return; }
      wait(steps, st.last, gap + BACK_IN_MS);
      coach.say('Got you. Hands up, we carry on.', 'essential', 'urgent');
    } else if (gap > LOST_MS) wait(steps, st.last, gap);
    st.back = 0;
    st.last = out.t;
    st.events.push(...out.punches);
    let i = st.idx;
    while (i + 1 < steps.length && steps[i + 1].t <= out.t) i++;
    if (i !== st.idx) {
      st.idx = i;
      const s = steps[i];
      if (s.kind === 'punch') coach.sfx.beep(); else if (s.kind === 'still') coach.sfx.bell(1);
      if (s.say) coach.say(s.say, 'essential', 'urgent');
    }
    const end = steps[steps.length - 1].until;
    show(i, i >= 0 && steps[i].kind === 'still' ? Math.max(0, Math.ceil((steps[i].until - out.t) / 1000)) : 0, false);
    if (out.t <= end + 900) return; // the last punch is only counted once it's back
    st.done = true;
    coach.sfx.bell(1);
    coach.say('Done. Thank you.', 'essential', 'urgent');
    const f = st.fps.slice(10), fps = f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0;
    // the calls are known, so this phone learns how its owner punches from them too
    const pm = stage.current?.personal, sure = pm ? sureAnswers(steps, st.events) : [];
    for (const x of sure) pm!.label(x.ev, x.base, 'check');
    const score = scoreRound(steps, st.events), date = new Date().toISOString();
    const file = JSON.stringify({
      app: 'corner-fixture', version: 3, kind: 'testround', stance: settings.stance, calib,
      meta: { fps: Math.round(fps * 10) / 10, delegate: (window as unknown as { __delegate?: string }).__delegate ?? '?', model: settings.model, date, total: score.total, falsePerMin: score.falsePerMin },
      steps, seen: st.events.map((e) => ({ t: Math.round(e.tPeak), base: e.base, hand: e.hand })), poses: st.poses.pack(),
    });
    setTimeout(() => onDone({ learned: sure.length, score, fps, file, name: `corner-testround-${date.slice(0, 16).replace(/[:T]/g, '-')}.json` }), 900);
  };

  const steps = st.steps, cur = steps && ui.idx >= 0 ? steps[ui.idx] : null;
  const of = steps?.filter((s) => s.kind === 'punch') ?? [], at = steps ? steps.slice(0, ui.idx + 1).filter((s) => s.kind === 'punch').length : 0;
  return (
    <CameraStage boxing gassedButton={false} apiRef={stage} onOutput={onOutput} onRaw={onRaw}>
      <div className="hud">
        <div className="hud-top">
          <button className="btn small-btn" onClick={stop}>Stop</button>
          <div className="pill"><div className="lbl">Call</div><div className="big">{at}/{of.length || 49}</div></div>
        </div>
        <div className="hud-mid">
          {ui.lost ? <div className="callout accent">Step back in</div> : !steps ? <div className="callout">{close ? 'One more step back' : 'Step in · guard up'}</div> : cur && (<>
            <div className="eyebrow accent" style={{ fontSize: 14 }}>{cur.kind === 'talk' ? 'Next' : cur.kind === 'punch' ? 'Throw' : 'Keep going'}</div>
            <div className={cur.kind === 'punch' ? 's-big' : 'callout accent'}>{cur.show}</div>
            {ui.left > 0 && <div className="callout" style={{ marginTop: 16 }}>{ui.left}</div>}
          </>)}
        </div>
        <div className="hud-bot"><span className="muted small">Only your joint positions are kept, never video.</span></div>
      </div>
    </CameraStage>
  );
}

const pct = (t: Tally, k: 'found' | 'named') => (t.called ? `${Math.round((t[k] / t.called) * 100)}%` : '–');

function TestResult({ r, sent, onSent, onAgain }: { r: Result; sent: boolean; onSent: () => void; onAgain: () => void }) {
  const { score: s } = r, still = s.bySection.bounce.extra + s.bySection.rolls.extra;
  const mix = Object.entries(s.mixups).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const send = async () => {
    try {
      const how = await shareText(r.file, r.name);
      if (how === 'saved') toast('Saved to your downloads', 'good');
      if (how !== 'cancelled') onSent();
    } catch { toast('Couldn’t share it. Try again.', 'bad'); }
  };
  return (
    <Page title="Test round" footer={<button className="btn primary big block" onClick={send}><Send size={18} /> {sent ? 'Send it again' : 'Send the file'}</button>}>
      <div className="level-hero"><span className="n"><CountUp value={Math.round((s.total.named / Math.max(1, s.total.called)) * 100)} /></span><span className="muted">% read right</span></div>
      <p className="lead center">{s.total.found} of {s.total.called} punches seen, {s.total.named} of them with the right name.</p>
      <div className="card kpis three"><Stat v={pct(s.total, 'found')} k="Seen" /><Stat v={s.total.extra - still} k="Extra while punching" /><Stat v={still} k="Counted without a punch" /></div>
      <section className="card">
        <h3 className="sec-h">By part</h3>
        {(['singles', 'combos', 'side'] as const).map((k) => <Line key={k} name={SECTION[k]} v={`${s.bySection[k].found}/${s.bySection[k].called} seen, ${s.bySection[k].named} right`} />)}
        {(['bounce', 'rolls'] as const).map((k) => <Line key={k} name={SECTION[k]} v={s.bySection[k].extra ? `${s.bySection[k].extra} counted by mistake` : 'Nothing counted'} />)}
      </section>
      <section className="card">
        <h3 className="sec-h">By punch</h3>
        {PUNCH_LABELS.map((p) => <Line key={p} name={PUNCH_NAME[p]} v={`${s.byPunch[p].found}/${s.byPunch[p].called} seen, ${s.byPunch[p].named} right`} />)}
        {mix.length > 0 && <p className="small muted" style={{ margin: '12px 0 0' }}>Mixed up: {mix.map(([k, n]) => { const [a, b] = k.split('>'); return `${PUNCH_NAME[a as PunchBase]} read as ${PUNCH_NAME[b as PunchBase]?.toLowerCase() ?? 'unclear'} (${n})`; }).join(', ')}.</p>}
      </section>
      {r.learned >= 6 && <p className="small muted">This phone also learned from {r.learned} of these punches, so it gets better at telling yours apart. That stays here.</p>}
      <p className="small muted">The file holds your joint positions and what was called, never video. You choose where it goes.{r.fps ? ` Tracking ran at ${r.fps.toFixed(0)} frames a second.` : ''}</p>
      <button className="btn ghost block" onClick={onAgain}><RotateCcw size={18} /> Do it again</button>
    </Page>
  );
}

const Line = ({ name, v }: { name: string; v: string }) => <div className="check-row"><span className="name">{name}</span><span className="small muted">{v}</span></div>;

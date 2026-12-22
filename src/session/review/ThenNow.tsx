// "You then and now": the same punch from your first sessions and from your latest, side by side.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { ArrowDown, ArrowUp, Equal, History, Pause, Play } from 'lucide-react';
import { useStore } from '../../app/store';
import { useCoachData } from '../../data/coachData';
import { db } from '../../data/db';
import { PUNCH_NAME } from '../../engine/punchDetector';
import type { PunchBase } from '../../engine/types';
import { Figure3D } from '../../three/figure';
import { Empty, Page, plural } from '../../ui/components';
import { useScreen, useSeen } from '../../ui/screen';
import { Clip } from './clip';
import { grounded, SpeedPick, type Speed } from './ClipPlayer';
import type { PunchSample } from './samples';
import { changes, facing, numbers, pairs, readyFrom, turned, type Line, type Pair } from './pairs';
import '../session.css';

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const name = (b: PunchBase) => { const n = PUNCH_NAME[b]; return n.charAt(0).toUpperCase() + n.slice(1); };
const LINE: Record<Line['key'], { label: string; fmt: (v: number) => string }> = {
  clean: { label: 'Clean punches', fmt: (v) => `${Math.round(v * 100)}%` },
  return: { label: 'Hand back home', fmt: (v) => `${(v / 1000).toFixed(2)} s` },
  hands: { label: 'Other hand drops', fmt: (v) => `${Math.round(v * 100)}%` },
};

export function ThenNow({ onClose }: { onClose: () => void }) {
  const { settings, go } = useStore();
  const { sessions } = useCoachData();
  const { settled } = useScreen();
  const [all, setAll] = useState<PunchSample[] | null>(null);
  const [pick, setPick] = useState<PunchBase | null>(null);
  useEffect(() => { let on = true; db.samples.toArray().then((l) => { if (on) setAll(l); }, () => { if (on) setAll([]); }); return () => { on = false; }; }, []);
  const list = useMemo(() => pairs(all ?? [], settings.stance).filter((p) => Clip.read(p.then.clip) && Clip.read(p.now.clip)), [all, settings.stance]);
  const num = useMemo(() => numbers(sessions), [sessions]);
  const cur = list.find((p) => p.base === pick) ?? list[0] ?? null;
  const from = all ? readyFrom(all, settings.stance) : null;
  if (!all) return <Page title="You then and now" onBack={onClose}><div /></Page>;
  return (
    <Page title="You then and now" onBack={onClose}>
      {cur ? (<>
        <div className="chip-row" role="radiogroup" aria-label="Punch">
          {list.map((p) => <button key={p.base} role="radio" aria-checked={p === cur} className={`chip tap ${p === cur ? 'on' : ''}`} onClick={() => setPick(p.base)}>{name(p.base)}</button>)}
        </div>
        {settled ? <Duo key={`${cur.then.at}|${cur.now.at}|${cur.base}`} pair={cur} /> : <div style={{ height: 330 }} />}
        <div className="card tn-changes">
          {changes(cur).map((c) => <p key={c.text} className={c.good === null ? '' : c.good ? 'good-text' : 'bad-text'}>{c.good === null ? <Equal size={16} /> : c.good ? <ArrowUp size={16} /> : <ArrowDown size={16} />}{c.text}</p>)}
          <p className="small muted">Both are typical punches from their session, not your best ones: picked from {cur.then.of} then and {cur.now.of} now.</p>
        </div>
      </>) : (
        <Empty icon={<History size={30} />} title={from ? 'Your starting point is saved' : 'No punches saved yet'}>
          {from ? (from > Date.now() ? <p>From {day(from)} on you can watch your first punches next to your new ones here.</p> : <p>Do one more session, and you can watch your first punches next to your new ones here.</p>)
            : <p>Your next session with the camera saves a typical punch of each kind. A week later you can watch then and now side by side.</p>}
          <button className="btn primary" onClick={() => go({ name: 'shadow' })}>Shadowbox now</button>
        </Empty>
      )}
      {num && (<>
        <h2>In numbers</h2>
        <section className="card">
          <div className="tn-row small muted"><span /><span>{day(num.then.from)}</span><span>{day(num.now.to)}</span></div>
          {num.lines.map((l) => <div key={l.key} className="tn-row"><span>{LINE[l.key].label}</span><b className="num muted">{LINE[l.key].fmt(l.then)}</b><b className={`num ${l.better === null ? '' : l.better ? 'good-text' : 'bad-text'}`}>{LINE[l.key].fmt(l.now)}</b></div>)}
          <p className="small muted">Your first {plural(num.then.sessions, 'session')} against your last {num.now.sessions}. App updates change how punches are measured too, so small differences don’t mean much.</p>
        </section>
      </>)}
    </Page>
  );
}

const PAUSE_MS = 700;
/** Both figures land at the same moment and are turned by the same drag. */
function Duo({ pair }: { pair: Pair }) {
  const a = useRef<HTMLCanvasElement>(null), b = useRef<HTMLCanvasElement>(null);
  const seen = useSeen();
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<Speed>(0.5);
  const [failed, setFailed] = useState(false);
  const s = useRef({ t: 0, hold: 0, az: 28, playing, speed, drag: null as null | { x: number; az: number } });
  s.current.playing = playing; s.current.speed = speed;
  useEffect(() => {
    const A = Clip.read(pair.then.clip)!, B = Clip.read(pair.now.clip)!, st = s.current;
    // as long before and after the landing as both have
    const before = Math.min(pair.then.hit, pair.now.hit), after = Math.max(A.durationMs - pair.then.hit, B.durationMs - pair.now.hit);
    const by = facing(B) - facing(A);
    const figs: Figure3D[] = [];
    try { for (const cv of [a.current!, b.current!]) figs.push(new Figure3D(cv, { mirror: true, lowPower: true })); } catch { figs.forEach((f) => f.dispose()); setFailed(true); return; }
    st.t = 0; st.hold = 0;
    let raf = 0, last = performance.now(), drawn = '';
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(100, now - last), len = before + after; last = now;
      if (!seen.current) return;
      if (st.playing) { if (st.t >= len) { st.hold += dt; if (st.hold > PAUSE_MS) { st.t = 0; st.hold = 0; } } else st.t = Math.min(len, st.t + dt * st.speed); }
      const cv = a.current, key = `${st.t.toFixed(0)}|${st.az}|${cv?.clientWidth}|${cv?.clientHeight}`;
      if (!cv || (key === drawn && figs.every((f) => f.rig))) return;
      [A, B].forEach((c, i) => {
        const hit = i ? pair.now.hit : pair.then.hit, w = c.world(Math.max(0, Math.min(c.durationMs, hit - before + st.t)));
        figs[i].resize(cv.clientWidth, cv.clientHeight);
        figs[i].setView(st.az, 3.7, 1.2, 0.95);
        figs[i].setPose(grounded(i ? w : turned(w, by)) as never);
        figs[i].render();
      });
      drawn = key;
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); figs.forEach((f) => f.dispose()); };
  }, [pair, seen]);
  const turn = {
    onPointerDown: (e: PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); s.current.drag = { x: e.clientX, az: s.current.az }; },
    onPointerMove: (e: PointerEvent) => { const d = s.current.drag; if (d) s.current.az = d.az + (e.clientX - d.x) * 0.5; },
    onPointerUp: () => { s.current.drag = null; }, onPointerCancel: () => { s.current.drag = null; },
  };
  const side = (p: PunchSample, label: string, cv: typeof a, good = false) => (
    <div>
      <div className={`eyebrow ${good ? 'good-text' : ''}`}>{label} · {day(p.at)}</div>
      <div className="mr-view" style={{ height: 300 }}><canvas ref={cv} /></div>
      <div className="tn-time"><b className="num">{p.returnMs ? `${(p.returnMs / 1000).toFixed(2)} s` : 'Not home'}</b><span className="small muted">{p.returnMs ? 'back at the chin' : 'the hand stayed out'}</span></div>
    </div>
  );
  if (failed) return <div className="card muted small">The 3D view couldn’t start on this phone.</div>;
  return (
    <div className="mr-player" {...turn}>
      <div className="mr-compare">{side(pair.then, 'Then', a)}{side(pair.now, 'Now', b, true)}</div>
      <div className="mr-ctl">
        <button className="play-btn" aria-label={playing ? 'Pause' : 'Play'} onPointerDown={(e) => e.stopPropagation()} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}</button>
        <span onPointerDown={(e) => e.stopPropagation()}><SpeedPick speed={speed} onChange={setSpeed} /></span>
      </div>
    </div>
  );
}

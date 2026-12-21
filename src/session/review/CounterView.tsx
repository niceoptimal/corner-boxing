// "How you get punished": his counter to your punch, told step by step, and the same with the
// mistake fixed. The 3D scene itself is src/ui/CounterReplay.tsx. Until that file is there, a
// plain replay of your own movement runs through the same phases.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import type { CounterStory } from '../../engine/counters';
import { voice } from '../../lib/speech';
import { sfx } from '../../lib/sfx';
import type { CounterFilm, CounterPhase, CounterReplayProps, CounterView as View } from '../../three/counterTypes';
import { Figure3D } from '../../three/figure';
import { Seg } from '../../ui/components';
import { lazyView } from '../../ui/lazyView';
import { SpeedPick, grounded, type Film, type Speed } from './ClipPlayer';
import type { Clip } from './clip';

const scene = import.meta.glob<{ CounterReplay: React.ComponentType<CounterReplayProps> }>('../../ui/CounterReplay.tsx');
const load = Object.values(scene)[0];
export const hasScene = !!load;
const Replay = lazyView<CounterReplayProps>(() => (load ? load().then((m) => m.CounterReplay) : Promise.resolve(Placeholder)));

const ORDER: CounterPhase[] = ['punch', 'defence', 'opening', 'counter', 'freeze'];
let muted = false;

/** Your video as the stage for the opponent. The script's clock starts somewhere inside the clip. */
export function counterFilm(film: Film, clip: Clip, story: CounterStory): CounterFilm {
  const zero = -(story.script.clip[0]?.t ?? 0);
  return { url: film.url, startMs: film.startMs, aspect: clip.aspect, image: (t) => clip.image(t + zero) };
}

export function CounterView({ story, mode, height, onEnd, film = null, clip = null }: { story: CounterStory; mode: 'mistake' | 'fixed'; height: number; onEnd?: () => void; /** your video of this moment: only the mistake was filmed, never the fixed version */ film?: Film | null; clip?: Clip | null }) {
  const [phase, setPhase] = useState<CounterPhase | null>(null);
  const [playing, setPlaying] = useState(true);
  const [ended, setEnded] = useState(false);
  const [speed, setSpeed] = useState<Speed>(0.5);
  const [broken, setBroken] = useState(false);
  const stage = useMemo(() => (film && clip && mode === 'mistake' && !broken ? counterFilm(film, clip, story) : null), [film, clip, mode, broken, story]);
  const [picked, setView] = useState<View>('film');
  const view: View = picked === 'film' && !stage ? 'side' : picked;
  const [quiet, setQuiet] = useState(muted);
  const [run, setRun] = useState(0);
  const lines = mode === 'fixed' ? story.fixedLines : story.lines;
  const said = useRef(new Set<CounterPhase>());
  const toSay = useRef<CounterPhase[]>([]);
  useEffect(() => { said.current.clear(); toSay.current = []; setPhase(null); setEnded(false); setPlaying(true); }, [story, mode, run]);
  // The action is quicker than the talking: lines wait for each other, they never cut each other off.
  useEffect(() => {
    const id = setInterval(() => {
      if (!toSay.current.length || voice.busy) return;
      voice.say(lines[toSay.current.shift()!], 'urgent');
    }, 80);
    return () => { clearInterval(id); voice.cancel(); };
  }, [lines]);
  const onPhase = useCallback((p: CounterPhase) => {
    setPhase(p);
    if (said.current.has(p)) return; // loops aren't told twice
    said.current.add(p);
    if (muted) return;
    // his defence is the one line you can do without if there's no time for it
    if (p === 'opening') toSay.current = toSay.current.filter((x) => x !== 'defence');
    toSay.current.push(p);
  }, []);
  const end = useCallback(() => { setEnded(true); setPlaying(false); onEnd?.(); }, [onEnd]);
  const at = phase ? ORDER.indexOf(phase) : -1;
  return (
    <div className="mr-player">
      <div className="mr-view" style={{ height }}>
        <Replay key={run} script={mode === 'fixed' ? story.fixedScript : story.script} mode={mode} speed={speed} playing={playing} view={view} film={stage} onFilmError={() => setBroken(true)} onHit={(h) => { if (!muted) sfx.pop({ base: h.punch, target: h.target, speed: h.blocked ? 0.2 : 0.4 + 0.6 * h.power }); }} onPhase={onPhase} onEnd={end} height={height} />
        {phase && <div key={phase} className={`mr-line ${phase === 'opening' ? (mode === 'fixed' ? 'good' : 'bad') : ''}`} aria-live="polite">{lines[phase]}</div>}
      </div>
      <div className="mr-ctl">
        <button className="icon-btn" aria-label="From the start" onClick={() => { voice.cancel(); setRun(run + 1); }}><RotateCcw size={20} /></button>
        <button className="play-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={() => (ended ? setRun(run + 1) : setPlaying(!playing))}>{playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}</button>
        <button className="icon-btn" aria-label={quiet ? 'Voice on' : 'Voice off'} onClick={() => { muted = !quiet; setQuiet(muted); if (muted) { toSay.current = []; voice.cancel(); } }}>{quiet ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>
        <SpeedPick speed={speed} onChange={setSpeed} />
      </div>
      {hasScene && <Seg label="View" value={view} options={[...(stage ? [{ v: 'film' as View, l: 'Video' }] : []), { v: 'side', l: 'Side' }, { v: 'pov', l: 'Your eyes' }, { v: 'opponent', l: 'His eyes' }]} onChange={setView} />}
      <ol className="mr-steps">{ORDER.map((p, i) => <li key={p} className={i === at ? 'on' : i < at ? 'past' : ''}>{lines[p]}</li>)}</ol>
    </div>
  );
}

/** Your own movement with the phases of the story. No opponent in the picture. */
function Placeholder({ script, speed, playing, onPhase, onEnd }: CounterReplayProps) {
  const cv = useRef<HTMLCanvasElement>(null);
  const live = useRef({ speed, playing, onPhase, onEnd });
  live.current = { speed, playing, onPhase, onEnd };
  const red = useMemo(() => new Set({ leftArm: [11, 13, 15], rightArm: [12, 14, 16], head: [0, 7, 8], torso: [11, 12], legs: [25, 26, 27, 28] }[script.guiltyPart]), [script]);
  useEffect(() => {
    let fig: Figure3D;
    try { fig = new Figure3D(cv.current!, { mirror: true }); } catch { live.current.onEnd?.(); return; }
    fig['markerMat'].color.set(0xff3b3b);
    const f = script.clip, start = Math.max(f[0].t, Math.min(script.defenceAtMs, 0) - 900), hit = script.openFromMs + (script.reactionMs ?? 250);
    const marks: [number, CounterPhase][] = [[start, 'punch'], [script.defenceAtMs - 150, 'defence'], [Math.max(script.openFromMs, script.defenceAtMs + 60), 'opening'], [hit, 'counter'], [hit + 300, 'freeze']];
    let t = start, raf = 0, last = performance.now(), k = 0, i = 0, since = 1e9, done = false;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(100, now - last); last = now;
      const c = live.current;
      if (c.playing) {
        since += dt;
        // each line stays long enough to be read and said
        const wait = k > 0 && since < 1500;
        if (!(wait && marks[k] && t >= marks[k][0])) t += dt * c.speed;
        if (k < marks.length && t >= marks[k][0] && !wait) { c.onPhase?.(marks[k][1]); k++; since = 0; }
        if (k === marks.length && since > 1600 && !done) { done = true; c.onEnd?.(); }
      }
      const tt = Math.min(t, hit + 300);
      while (i < f.length - 1 && f[i + 1].t <= tt) i++;
      const el = cv.current!;
      fig.resize(el.clientWidth, el.clientHeight); fig.setView(40, 3.4, 1.2, 0.95);
      fig.setPose(grounded(f[i].world as never) as never, undefined, k >= 3 ? red : undefined);
      fig.render();
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); fig.dispose(); };
  }, [script, red]);
  return <canvas ref={cv} />;
}

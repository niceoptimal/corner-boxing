// Your mistakes after a session: the list, most important first, and one moment at a time with the
// replay, how he punishes it, what it looks like fixed, why it matters and how to train it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Dumbbell, ShieldCheck, Swords, ThumbsUp, TriangleAlert, Wrench } from 'lucide-react';
import { useStore, type Route } from '../../app/store';
import { dataChanged, db } from '../../data/db';
import { Demo3D } from '../../ui/Demo3D';
import type { DemoMove } from '../../ui/StickFigure';
import { Empty, Page, Seg, plural } from '../../ui/components';
import type { PunchBase } from '../../engine/types';
import { addFix, dropFix } from '../personal';
import { dismissAsk, sheetIsOpen, toast } from '../../ui/sheet';
import { askWrongCall, fixFor } from './wrongCall';
import { useScreen } from '../../ui/screen';
import { analyse, groupMoments, spreadText, type Group } from './analyse';
import { Clip } from './clip';
import { ClipPlayer, type Film } from './ClipPlayer';
import { sessionStories, tellingFirst } from './counter';
import { CounterView } from './CounterView';
import type { Moment, WrongCall } from './moments';
import '../session.css';

export function MistakeReview({ moments, onClose, inSession = false }: { moments: Moment[]; onClose: () => void; /** opened from the summary of a running session */ inSession?: boolean }) {
  const { go, replace, holdBack, settings } = useStore();
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => groupMoments(moments), [moments, version]);
  const hidden = moments.filter((m) => m.dismissed).length;
  const group = groups.find((g) => g.key === open) ?? null;
  const back = useRef(() => {});
  back.current = () => (group ? setOpen(null) : onClose());
  // The session underneath would ask "Leave this session?", but this is only a step back.
  useEffect(() => (inSession ? holdBack(() => { if (sheetIsOpen()) dismissAsk(); else back.current(); }) : undefined), [inSession, holdBack]);
  const mark = async (list: Moment[], on: boolean, why?: WrongCall, really?: PunchBase) => {
    for (const m of list) {
      delete m.why; delete m.really; delete m.dismissed;
      if (on) { m.dismissed = 1; if (why) m.why = why; if (really) m.really = really; }
      const fix = on ? fixFor(m) : null;
      if (fix) addFix(m.stance, fix).catch(() => {}); else dropFix(m.stance, m.at).catch(() => {});
      if (m.id !== undefined) await db.moments.update(m.id, { dismissed: m.dismissed, why: m.why, really: m.really }).catch(() => toast('Couldn’t save that. Try again.', 'bad'));
    }
    setVersion((v) => v + 1);
    dataChanged();
  };
  const leave = (to: Route) => { if (inSession) replace(to); else go(to); };

  if (group) return <MomentView key={group.key} group={group} all={moments} onBack={() => setOpen(null)} onDismiss={async (m) => {
    const a = await askWrongCall(m);
    if (!a) return false;
    await mark([m], true, a.why, a.really);
    toast(fixFor(m) && settings.learnStyle ? 'Removed. The app learns from it.' : 'Removed. Kept on this phone as a wrong call.');
    return true;
  }} onGo={leave} />;
  return (
    <Page title="Your mistakes" onBack={onClose}>
      {!groups.length ? (
        <Empty icon={<ShieldCheck size={30} />} title={hidden ? 'Nothing left to review' : 'No mistakes caught'}>
          {hidden ? 'You marked the rest as not a mistake.' : 'The camera saw nothing worth showing you here. It doesn’t see everything, but that’s a clean session.'}
        </Empty>
      ) : (<>
        <p className="lead">{groups[0].unsure ? 'Nothing here is certain. Have a look and decide for yourself.' : 'Start at the top: that’s the one that would cost you the most.'}</p>
        <div className="mr-list">
          {groups.map((g, i) => (
            <button key={g.key} className={`card mr-card ${i === 0 && !g.unsure ? 'first' : ''}`} onClick={() => setOpen(g.key)}>
              <span className="mr-n num">{g.count}<small>×</small></span>
              <span className="grow">
                {i === 0 && !g.unsure && <span className="eyebrow accent">Fix this first</span>}
                <b>{g.title}</b>
                <span className="small muted">{[spreadText(g), g.count > g.moments.length ? `${plural(g.moments.length, 'clear example')} kept` : null, g.unsure ? 'not certain' : null].filter(Boolean).join(' · ') || (g.rounds[0]?.[0] ?? g.moments[0].block)}</span>
                {g.rounds.length > 1 && <Rounds g={g} />}
              </span>
              <ChevronRight size={18} className="chev" />
            </button>
          ))}
        </div>
      </>)}
      {hidden > 0 && <button className="btn ghost block" onClick={() => mark(moments.filter((m) => m.dismissed), false)}>Bring back {plural(hidden, 'removed one', 'removed ones')}</button>}
      <p className="small muted">Saved on this phone only.</p>
    </Page>
  );
}

function Rounds({ g }: { g: Group }) {
  const max = Math.max(...g.rounds.map((r) => r[1]));
  return <span className="mr-rounds" role="img" aria-label={g.rounds.map(([l, n]) => `${l}: ${n}`).join(', ')}>{g.rounds.map(([l, n]) => <i key={l} style={{ height: `${20 + (n / max) * 80}%` }} title={`${l}: ${n}`} />)}</span>;
}

type Tab = 'you' | 'punished' | 'fixed' | 'compare';
const heightNow = () => (innerWidth > innerHeight ? Math.max(200, innerHeight - 190) : Math.min(380, Math.round(innerHeight * 0.42)));

function MomentView({ group: found, all, onBack, onDismiss, onGo }: { group: Group; all: Moment[]; onBack: () => void; onDismiss: (m: Moment) => Promise<boolean>; onGo: (r: Route) => void }) {
  const [i, setI] = useState(0);
  // decided once, so asking for another answer doesn't shuffle them
  const [order] = useState(() => tellingFirst(found.moments, sessionStories(all)));
  const group = useMemo(() => ({ ...found, moments: order.filter((m) => found.moments.includes(m)) }), [found, order]);
  const [tab, setTab] = useState<Tab>('you');
  const [again, setAgain] = useState<Record<number, number>>({});
  const [height, setHeight] = useState(heightNow);
  const { settled } = useScreen();
  useEffect(() => { const f = () => setHeight(heightNow()); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  const n = group.moments.length, m = group.moments[Math.min(i, n - 1)];
  const a = useMemo(() => analyse(m), [m]);
  const clip = useMemo(() => Clip.read(m.clip), [m]);
  const stories = useMemo(() => sessionStories(all, again), [all, again, m]);
  const story = stories.get(m) ?? null;
  const film = useFilm(m);
  const demo = useMemo<DemoMove[]>(() => [a.demo ?? 'guard'], [a.demo]);
  const move = (d: number) => { setI((i + d + n) % n); setTab('you'); };
  const top = useRef<HTMLDivElement>(null);
  const show = useCallback((t: Tab) => { setTab(t); top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, []);
  const tabs = [{ v: 'you' as Tab, l: 'You' }, ...(story ? [{ v: 'punished' as Tab, l: 'Punished' }, { v: 'fixed' as Tab, l: 'Fixed' }] : []), ...(a.demo && clip ? [{ v: 'compare' as Tab, l: 'Compare' }] : [])];
  const when = new Date(m.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return (
    <Page title="Review" onBack={onBack}>
      <h2 className="mr-title">{a.title}</h2>
      <div className="mr-two" ref={top}>
        <div className="mr-left">
          <div className="mr-nav">
            <button className="icon-btn" aria-label="Previous one" disabled={n < 2} onClick={() => move(-1)}><ChevronLeft size={20} /></button>
            <div><b className="num">{Math.min(i, n - 1) + 1} of {n}</b><span className="small muted">{[m.block, m.round ? `round ${m.round}` : null, when].filter(Boolean).join(' · ')}</span></div>
            <button className="icon-btn" aria-label="Next one" disabled={n < 2} onClick={() => move(1)}><ChevronRight size={20} /></button>
          </div>
          {tabs.length > 1 && <Seg label="What to show" value={tab} options={tabs} onChange={setTab} />}
          {!clip ? <div className="card muted small">The movement of older mistakes is removed to save space. The analysis stays.</div>
            : !settled ? <div style={{ height }} />
              : tab === 'punished' && story ? <CounterView key={`${m.at}p${again[m.at] ?? 0}`} story={story} mode="mistake" height={height} film={film} clip={clip} />
                : tab === 'fixed' && story ? <CounterView key={`${m.at}f`} story={story} mode="fixed" height={height} />
                  : tab === 'compare' && a.demo ? (
                    <div className="mr-compare">
                      <div><div className="eyebrow">You</div><ClipPlayer clip={clip} parts={a.parts} badFrom={m.badFrom} badTo={m.badTo} film={null} height={Math.min(height, 300)} compact /></div>
                      <div><div className="eyebrow good-text">Correct</div><Demo3D moves={demo} southpaw={m.stance === 'southpaw'} height={Math.min(height, 300)} compact /></div>
                    </div>
                  ) : <ClipPlayer key={`${m.at}${film ? 'v' : ''}`} clip={clip} parts={a.parts} badFrom={m.badFrom} badTo={m.badTo} film={film} height={height} />}
          {tab === 'you' && clip && story && <button className="btn primary block" onClick={() => show('punished')}><Swords size={18} /> How you get punished</button>}
          {tab === 'punished' && story && (<>
            <p className="small mr-note">{story.note}</p>
            {!film && <p className="small muted">Want to see him hit you in your own video? Turn on “Film my session” before you start.</p>}
            <div className="row two">
              <button className="btn" onClick={() => setAgain({ ...again, [m.at]: (again[m.at] ?? 0) + 1 })}>Another answer</button>
              <button className="btn primary" onClick={() => show('fixed')}>What if you’d fixed it</button>
            </div>
          </>)}
          {tab === 'fixed' && story && <button className="btn block" onClick={() => onGo({ name: 'lesson', id: story.defend === 'hook' ? 'd-roll' : 'd-slip' })}><Swords size={18} /> Dodge it yourself</button>}
        </div>
        <div className="mr-right">
          {a.doubt && <div className="card tight note-card"><TriangleAlert size={18} className="ic" style={{ color: 'var(--warn)' }} /><div>{a.doubt}</div></div>}
          {a.measure && <div className="card mr-measure"><div><span className="small muted">{a.measure.label}</span><b className="num bad-text">{a.measure.value}</b></div><div><span className="small muted">Target</span><b className="num good-text">{a.measure.target}</b></div></div>}
          <div className="card mr-text">
            <h3>What happened</h3><p>{a.what}</p>
            <p className="small muted">Watch: {a.look}</p>
            <h3>Why it matters</h3><p>{a.why}</p>
            <h3><Wrench size={15} /> How to fix it</h3><p>{a.fix}</p>
            <h3><Dumbbell size={15} /> Drill: {a.drill.name}</h3><p>{a.drill.how}</p>
          </div>
          <button className="btn primary block" onClick={() => onGo(a.practise.to)}>{a.practise.label}</button>
          <button className="btn ghost block" onClick={async () => { if (await onDismiss(m)) { setTab('you'); if (i >= n - 1) setI(0); } }}><ThumbsUp size={17} /> This wasn’t a mistake</button>
        </div>
      </div>
    </Page>
  );
}

// One video at a time: several moments usually come from the same one.
let open: { key: string; url: string; offsetMs: number } | null = null;
function useFilm(m: Moment): Film | null {
  const [film, setFilm] = useState<Film | null>(null);
  useEffect(() => {
    let on = true;
    setFilm(null);
    if (!m.recKey || m.recMs === undefined) return;
    const at = m.recMs, use = (o: NonNullable<typeof open>) => { if (on) setFilm({ url: o.url, startMs: at - o.offsetMs }); };
    if (open?.key === m.recKey) { use(open); return () => { on = false; }; }
    // Straight after a session the video is still being written: look again for a little while.
    let tries = 0, timer = 0;
    const look = () => db.recordings.where('key').equals(m.recKey!).first().then((r) => {
      if (!on) return;
      if (!r) { if (++tries < 5 && Date.now() - m.at < 3 * 3600_000) timer = window.setTimeout(look, 2000); return; }
      if (open) URL.revokeObjectURL(open.url);
      open = { key: m.recKey!, url: URL.createObjectURL(r.blob), offsetMs: r.offsetMs ?? 0 };
      use(open);
    }, () => {});
    look();
    return () => { on = false; clearTimeout(timer); };
  }, [m]);
  return film;
}

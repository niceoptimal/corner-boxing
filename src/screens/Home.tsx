import { useMemo, type CSSProperties } from 'react';
import { Activity, ArrowRight, BookOpen, Check, ChevronRight, Dumbbell, Flag, Flame, Lock, ScanLine, Settings as SettingsIcon, HandFist, Timer, Video, type LucideIcon } from 'lucide-react';
import { useStore, type Route } from '../app/store';
import { useCoachData } from '../data/coachData';
import { sameDay, streak, weekSummary } from '../data/progress';
import { campDay, PHASE } from '../engine/fightCamp';
import type { SessionType } from '../data/db';
import { fmtAgo, fmtDur, plural } from '../ui/components';
import { PadHolder } from './lazy';
import { nextLesson } from './nextStep';
import { weakName } from './progressStats';

const TILES: { r: Route; t: string; d: string; icon: LucideIcon; hue: string }[] = [
  { r: { name: 'shadow' }, t: 'Shadowboxing', hue: '#ff7a5c', d: 'Free rounds, every punch counted', icon: HandFist },
  { r: { name: 'lessons' }, t: 'Lessons', hue: '#7ab2ff', d: 'Technique, defence, fixing faults', icon: BookOpen },
  { r: { name: 'conditioning' }, t: 'Conditioning', hue: '#2ee68a', d: 'Push-ups, squats, burpees, rope', icon: Dumbbell },
  { r: { name: 'timer' }, t: 'Round timer', hue: '#ffd400', d: 'Bell and rest, no camera', icon: Timer },
  { r: { name: 'progress' }, t: 'Progress', hue: '#c79bff', d: 'Trends, records, history', icon: Activity },
  { r: { name: 'recordings' }, t: 'Recordings', hue: '#ff7ab8', d: 'Watch your form back', icon: Video },
];
const AGAIN: Partial<Record<SessionType, Route>> = { pads: { name: 'pads' }, shadow: { name: 'shadow' }, conditioning: { name: 'conditioning' }, timer: { name: 'timer' } };

export function Home() {
  const { go, settings, calib } = useStore();
  const d = useCoachData();
  const now = Date.now(), today = new Date(now).toDateString();
  const st = useMemo(() => streak(d.sessions.map((s) => s.date)), [d.sessions, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const wk = useMemo(() => weekSummary(d.sessions), [d.sessions, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = useMemo(() => nextLesson(d.lessons, d.placement, d.openedTracks), [d.lessons, d.placement, d.openedTracks]);
  const last = d.sessions.at(-1);
  const doneToday = d.sessions.some((s) => sameDay(s.date, now));
  const workoutToday = d.sessions.some((s) => s.type === 'workout' && sameDay(s.date, now));
  const again = last && AGAIN[last.type] ? { route: AGAIN[last.type]!, s: last } : null;
  const camp = d.camp ? campDay(d.camp, now) : null;
  const light = camp?.phase === 'taper' || camp?.phase === 'eve';
  const left = settings.weeklyGoal - wk.sessions;
  const weekText = !d.sessions.length ? 'Your first session starts the count'
    : st.current > 1 && !doneToday ? `Train today to keep your ${st.current}-day streak`
      : left <= 0 ? 'Weekly goal reached' : `${plural(left, 'session')} to your weekly goal`;

  return (
    <div className="page ui home">
      <div className="page-inner">
        <header className="home-head">
          <div className="grow">
            <h1 className="wordmark">CORNER<i>.</i></h1>
            <div className="muted small">{settings.stance === 'orthodox' ? 'Orthodox' : 'Southpaw'} · Level {d.difficulty.level.toFixed(1)}</div>
          </div>
          <button className="back" aria-label="Settings" onClick={() => go({ name: 'settings' })}><SettingsIcon size={20} /></button>
        </header>

        {!calib && (
          <button className="notice" onClick={() => go({ name: 'calibrate' })}>
            <span className="icon-tile"><ScanLine size={19} /></span>
            <span className="grow"><b>First, calibrate the camera</b><span className="small muted">2 minutes. It learns your reach and your guard.</span></span>
            <ChevronRight size={18} className="chev" />
          </button>
        )}

        <button className={`hero ${workoutToday ? 'done' : ''}`} onClick={() => go({ name: 'today' })}>
          <span className="rings" aria-hidden="true" />
          <span className="kicker">{workoutToday ? <><Check size={14} strokeWidth={3} /> Today’s workout done</> : camp?.phase === 'night' ? <>Fight night · {d.camp!.rounds} × {d.camp!.roundSec / 60} min</> : light ? <>Today’s workout · short</> : <>Today’s workout · {settings.sessionMinutes} min</>}</span>
          <span className="title">{workoutToday ? <>Good<br />work</> : <>Get in<br />the ring</>}</span>
          <span className="meta">{workoutToday ? 'Rest up, or go again if you’ve got more in you.' : camp?.phase === 'night' ? PHASE.night.text : light ? PHASE[camp!.phase].text : d.weak.length ? `Focus: ${weakName(d.weak[0].id, d.weak[0].label)}` : 'Rope, drills, pads, shadowboxing, conditioning, stretch'}</span>
          <span className="go"><ArrowRight size={24} strokeWidth={2.5} /></span>
        </button>

        {camp && (
          <button className="notice camp-strip" onClick={() => go({ name: 'camp' })}>
            <span className="icon-tile"><Flag size={19} /></span>
            <span className="grow"><b>{camp.phase === 'over' ? 'Your camp is over' : camp.phase === 'night' ? 'Fight night' : `${plural(camp.daysLeft, 'day')} to fight night`}</b>
              <span className="small muted">{camp.phase === 'over' ? 'See what it did for you' : camp.phase === 'night' ? 'See how the camp went' : `Week ${camp.week} of ${camp.weeks} · ${PHASE[camp.phase].name}`}</span></span>
            <ChevronRight size={18} className="chev" />
          </button>
        )}

        <button className="card week-strip" onClick={() => go({ name: 'progress' })} aria-label={`This week: ${wk.sessions} of ${settings.weeklyGoal} sessions. ${st.current}-day streak. Open progress.`}>
          <span className="row">
            <b className="grow">{weekText}</b>
            {st.current > 0 && <span className="chip accent"><Flame size={13} /> {st.current}</span>}
          </span>
          <span className="week-dots">
            {wk.days.map((x, i) => (
              <span key={i} className={`wd ${x.sessions ? 'done' : ''} ${x.isToday ? 'today' : ''}`}><i>{x.sessions > 0 && <Check size={14} strokeWidth={3.2} />}</i>{new Date(x.date).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
            ))}
          </span>
        </button>

        {(next || again) && d.sessions.length > 0 && (
          <div className="card list">
            {next && <button className="list-row" onClick={() => go({ name: 'lesson', id: next.lesson.id })}><span className="icon-tile plain"><BookOpen size={17} /></span><span className="grow"><b className="clip">{next.lesson.title}</b><span className="small muted">Next lesson · {next.track.title}</span></span><ChevronRight size={18} className="chev" /></button>}
            {again && <button className="list-row" onClick={() => go(again.route)}><span className="icon-tile plain"><ArrowRight size={17} /></span><span className="grow"><b className="clip">{again.s.title} again</b><span className="small muted">{fmtAgo(again.s.date)} · {fmtDur(again.s.durationSec)}</span></span><ChevronRight size={18} className="chev" /></button>}
          </div>
        )}

        <button className="pads-card" onClick={() => go({ name: 'pads' })}>
          <PadHolder stance={settings.stance} height={200} />
          <span className="pads-copy">
            <span className="kicker">Virtual pads</span>
            <span className="t">Your pad holder</span>
            <span className="d">Calls combos, holds the mitts, swings back.</span>
            <span className="cta">Glove up <ChevronRight size={16} /></span>
          </span>
        </button>

        <nav className="grid2" aria-label="More training">
          {TILES.map(({ r, t, d: text, icon: Icon, hue }) => (
            <button key={t} className="tile" style={{ '--hue': hue } as CSSProperties} onClick={() => go(r)}>
              <span className="icon-tile"><Icon size={20} strokeWidth={2.1} /></span>
              <span><span className="t">{t}</span><span className="d">{text}</span></span>
            </button>
          ))}
          {!camp && (
            <button className="tile wide" style={{ '--hue': '#ff9f43' } as CSSProperties} onClick={() => go({ name: 'camp' })}>
              <span className="icon-tile"><Flag size={20} strokeWidth={2.1} /></span>
              <span><span className="t">Fight camp</span><span className="d">Pick a date and build up to fight night</span></span>
            </button>
          )}
        </nav>
        <div className="foot-note"><Lock size={13} /> Everything stays on this phone</div>
      </div>
    </div>
  );
}

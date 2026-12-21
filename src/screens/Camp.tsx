// Fight camp: pick a date, see where you are, and what changed when it's over.
import { useMemo, useState } from 'react';
import { CalendarDays, Check, Flag, Swords } from 'lucide-react';
import { useStore } from '../app/store';
import { useCoachData } from '../data/coachData';
import { setKV } from '../data/db';
import { campDay, daysBetween, FORMATS, MAX_DAYS, MIN_DAYS, midnight, PHASE, phaseStarts, plusDays, type Camp as CampT } from '../engine/fightCamp';
import { totalPunches } from '../engine/metrics';
import { numbers } from '../session/review/pairs';
import { Page, Row, Seg, Stat } from '../ui/components';
import { askSheet, toast } from '../ui/sheet';

const long = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const short = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const iso = (t: number) => { const d = new Date(t), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const fromIso = (s: string) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN; };

export function Camp() {
  const { camp } = useCoachData();
  return camp ? <Running camp={camp} /> : <Setup />;
}

function Setup() {
  const { settings, updateSettings } = useStore();
  const today = midnight(Date.now());
  const [fight, setFight] = useState(() => plusDays(today, 42));
  const [format, setFormat] = useState(0);
  const days = daysBetween(today, fight), ok = days >= MIN_DAYS && days <= MAX_DAYS;
  const weeks = [4, 6, 8, 12].find((w) => days === w * 7) ?? 0;
  const start = async () => {
    const f = FORMATS[format], c: CampT = { start: today, fight, rounds: f.rounds, roundSec: f.roundSec, restSec: f.restSec };
    try { await setKV('camp', c); toast(`Camp started. ${days} days to go.`); } catch { toast('Couldn’t save the camp. Try again.', 'bad'); }
  };
  return (
    <Page title="Fight camp" footer={<button className="btn primary big block" disabled={!ok} onClick={start}><Flag size={20} /> Start camp</button>}>
      <p className="lead">Pick the night you want to be at your best. Today’s workout then builds towards it, week by week.</p>
      <div className="card">
        <Row label="How long" stack><Seg label="How long" value={weeks} options={[4, 6, 8, 12].map((w) => ({ v: w, l: `${w} weeks` }))} onChange={(w) => setFight(plusDays(today, w * 7))} /></Row>
        <Row label="Fight night" hint={ok ? long(fight) : days < MIN_DAYS ? 'Give it at least two weeks' : 'Twelve weeks at most'}>
          <input type="date" className="date" aria-label="Fight night" value={iso(fight)} min={iso(plusDays(today, MIN_DAYS))} max={iso(plusDays(today, MAX_DAYS))} onChange={(e) => { const t = fromIso(e.target.value); if (Number.isFinite(t)) setFight(t); }} />
        </Row>
        <Row label="Sessions a week" stack><Seg label="Sessions a week" value={settings.weeklyGoal} options={[2, 3, 4, 5].map((n) => ({ v: n, l: String(n) }))} onChange={(v) => updateSettings({ weeklyGoal: v })} /></Row>
      </div>
      <h2>Your rounds</h2>
      <div className="card list" role="radiogroup" aria-label="Your rounds">
        {FORMATS.map((f, i) => <button key={f.l} role="radio" aria-checked={i === format} className="list-row" onClick={() => setFormat(i)}><span className="grow"><b>{f.l}</b></span>{i === format && <Check size={20} className="accent" />}</button>)}
      </div>
      <p className="small muted">No real fight? Pick a date anyway: on fight night you do all your rounds with the pad holder. If you do have one, your own coach has the last word.</p>
    </Page>
  );
}

function Running({ camp }: { camp: CampT }) {
  const { go, back, settings } = useStore();
  const { sessions } = useCoachData();
  const now = Date.now(), d = campDay(camp, now), over = d.phase === 'over';
  const mine = useMemo(() => sessions.filter((s) => s.date >= camp.start && s.date < plusDays(camp.fight, 1)), [sessions, camp]);
  const punches = mine.reduce((n, s) => n + totalPunches(s.metrics), 0), num = useMemo(() => numbers(mine), [mine]);
  const planned = Math.max(1, Math.round((daysBetween(camp.start, camp.fight) / 7) * settings.weeklyGoal));
  const steps = phaseStarts(camp).filter((p) => p.phase !== 'over' && p.phase !== 'eve');
  const stop = async () => {
    if (!over) {
      const a = await askSheet({ title: 'End this camp?', body: <p>Today’s workout goes back to normal. Your sessions stay in your history.</p>, actions: [{ value: 'yes', label: 'End camp', tone: 'danger' }], cancel: 'Keep going' });
      if (a !== 'yes') return;
    }
    try { await setKV('camp', null); } catch { toast('Couldn’t save that. Try again.', 'bad'); }
  };
  return (
    <Page title="Fight camp" footer={over ? <button className="btn primary big block" onClick={stop}>Start another camp</button> : <button className="btn primary big block" onClick={() => go({ name: 'today' })}><Swords size={20} /> {d.phase === 'night' ? 'To the ring' : 'Today’s workout'}</button>}>
      <section className="card camp-top">
        <div className="eyebrow">{over ? 'Finished' : `Week ${d.week} of ${d.weeks} · ${PHASE[d.phase].name}`}</div>
        <div className="week-total">{over ? 'Camp done' : d.daysLeft === 0 ? 'Tonight' : d.daysLeft === 1 ? 'Tomorrow' : `${d.daysLeft} days to go`}</div>
        <div className="bar"><i style={{ width: `${Math.max(2, d.done * 100)}%`, background: 'var(--accent)' }} /></div>
        <p>{PHASE[d.phase].text}</p>
        <div className="small muted"><CalendarDays size={14} /> {long(camp.fight)} · {camp.rounds} × {camp.roundSec / 60} min</div>
      </section>
      <div className="card kpis three"><Stat v={mine.length} k={`of about ${planned} sessions`} /><Stat v={punches.toLocaleString()} k="Punches" /><Stat v={new Set(mine.map((s) => midnight(s.date))).size} k="Days trained" /></div>
      {num && <section className="card">
        <h3 className="camp-h">{over ? 'From the first days to the last' : 'Since the camp started'}</h3>
        {num.lines.map((l) => <div key={l.key} className="kv"><span>{l.key === 'clean' ? 'Clean punches' : l.key === 'return' ? 'Hand back home' : 'Other hand drops'}</span>
          <b className={`num ${l.better === null ? '' : l.better ? 'good-text' : 'bad-text'}`}>{l.key === 'return' ? `${(l.then / 1000).toFixed(2)} → ${(l.now / 1000).toFixed(2)} s` : `${Math.round(l.then * 100)} → ${Math.round(l.now * 100)}%`}</b></div>)}
      </section>}
      <h2>The road</h2>
      <ol className="camp-road">
        {steps.map((p, i) => {
          const next = steps[i + 1]?.from ?? Infinity, on = !over && midnight(now) >= p.from && midnight(now) < next, past = over || midnight(now) >= next;
          return <li key={p.phase} className={on ? 'on' : past ? 'past' : ''} aria-current={on ? 'step' : undefined}><i>{past && <Check size={13} strokeWidth={3.2} />}</i><div className="grow"><b>{PHASE[p.phase].name}</b><span className="small muted">{PHASE[p.phase].text}</span></div><span className="small muted num">{short(p.from)}</span></li>;
        })}
      </ol>
      {over ? <button className="btn ghost block" onClick={async () => { await stop(); back(); }}>Put this camp away</button> : <button className="btn ghost block bad-text" onClick={stop}>End this camp</button>}
    </Page>
  );
}

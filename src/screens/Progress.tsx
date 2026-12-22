import { useMemo, useState, type ReactNode } from 'react';
import { Activity, BookOpen, Check, ChevronRight, Crosshair, Dumbbell, Flame, Gauge, Hand, History, Minus, HandFist, Target, Timer as TimerIcon, Trash2, TrendingDown, TrendingUp, Zap, type LucideIcon } from 'lucide-react';
import { useStore } from '../app/store';
import { handDrops, avgGuardReturn, cleanPct, overallCleanPct, totalPunches } from '../engine/metrics';
import { EXERCISES, type ExerciseId } from '../engine/repCounters';
import { SKILL_KEYS, SKILL_LABEL } from '../engine/skillModel';
import type { PunchBase } from '../engine/types';
import type { SessionRecord, SessionType } from '../data/db';
import { deleteSession, personalBests, streak, weekSummary, type RecordKey } from '../data/progress';
import { useCoachData } from '../data/coachData';
import { BarChart, LineChart, Spark } from '../ui/charts';
import { CountUp, Empty, Page, Seg, Stat, fmtAgo, fmtDate, fmtDur, fmtTime, pct, plural } from '../ui/components';
import { Sheet, askSheet, toast } from '../ui/sheet';
import { MistakeReview, ReviewButton, ThenNow, useMistakes } from '../session/review/entry';
import { CornerStory } from '../session/CornerStory';
import type { Moment } from '../session/review/moments';
import { PUNCH_LABEL, byMonth, cleanPoints, cleanReps, inRange, punches, returnPoints, trend, weakName, weakNow, weakShort, weekBars, type Range } from './progressStats';

export const TYPE_ICON: Record<SessionType, LucideIcon> = { workout: Flame, pads: Crosshair, shadow: HandFist, lesson: BookOpen, conditioning: Dumbbell, drill: Target, timer: TimerIcon, placement: Gauge, calibration: Gauge };
const PUNCHES: PunchBase[] = ['jab', 'cross', 'leadHook', 'rearHook', 'leadUppercut', 'rearUppercut'];
const sec = (v: number) => `${v.toFixed(2)} s`;

function Delta({ v, fmt, lowerIsBetter }: { v: number | null; fmt: (v: number) => string; lowerIsBetter?: boolean }) {
  if (v === null) return null;
  const text = fmt(Math.abs(v)), flat = Number.parseFloat(text) === 0;
  if (flat) return <span className="chip"><Minus size={12} /> Steady</span>;
  const good = lowerIsBetter ? v < 0 : v > 0, I = v > 0 ? TrendingUp : TrendingDown;
  return <span className={`chip ${good ? 'good' : 'bad'}`}><I size={12} /> {v > 0 ? '+' : '−'}{text}</span>;
}

function ChartCard({ icon: Icon, title, sub, children }: { icon: LucideIcon; title: string; sub?: string; children: ReactNode }) {
  return <section className="card chart-card"><h3><Icon size={16} /> {title}</h3>{sub && <div className="sub">{sub}</div>}{children}</section>;
}

const RECORDS: Record<RecordKey, { icon: LucideIcon; label: string; fmt: (v: number) => string }> = {
  punches: { icon: Zap, label: 'Most punches', fmt: (v) => String(v) },
  clean: { icon: Target, label: 'Best clean rate', fmt: pct },
  combo: { icon: Crosshair, label: 'Best combo rate', fmt: pct },
  return: { icon: TimerIcon, label: 'Fastest guard return', fmt: (v) => sec(v / 1000) },
  pushups: { icon: Dumbbell, label: 'Most clean push-ups', fmt: (v) => String(v) },
  plank: { icon: Hand, label: 'Longest plank', fmt: (v) => (v < 60 ? `${Math.round(v)} s` : fmtTime(v)) },
  jumps: { icon: Activity, label: 'Most rope jumps', fmt: (v) => String(v) },
};

export function Progress() {
  const { go, settings } = useStore();
  const d = useCoachData();
  const [range, setRange] = useState<Range>('4w');
  const [punch, setPunch] = useState<PunchBase | 'all'>('all');
  const [openId, setOpenId] = useState<SessionRecord | null>(null);
  const [review, setReview] = useState<Moment[] | null>(null);
  const [duo, setDuo] = useState(false);
  const [limit, setLimit] = useState(12);
  const [allWeak, setAllWeak] = useState(false);
  const s = d.sessions;
  const st = useMemo(() => streak(s.map((x) => x.date)), [s]);
  const wk = useMemo(() => weekSummary(s), [s]);
  const bests = useMemo(() => personalBests(s), [s]);
  const view = useMemo(() => inRange(s, range), [s, range]);
  const clean = useMemo(() => cleanPoints(view, punch), [view, punch]);
  const ret = useMemo(() => returnPoints(view), [view]);
  const vol = useMemo(() => weekBars(view, punches, range), [view, range]);
  const reps = useMemo(() => weekBars(view, cleanReps, range), [view, range]);
  const months = useMemo(() => byMonth([...s].reverse().slice(0, limit)), [s, limit]);

  if (d.failed) return <Page title="Progress"><Empty icon={<Activity size={30} />} title="Couldn’t read your history">Your phone’s storage didn’t answer. Close the app fully and open it again.</Empty></Page>;
  if (review) return <MistakeReview moments={review} onClose={() => setReview(null)} />;
  if (duo) return <ThenNow onClose={() => setDuo(false)} />;
  if (!s.length) return (
    <Page title="Progress">
      <Empty icon={<Activity size={30} />} title="Nothing here yet">
        <p>After your first session you’ll see how clean your punches are, how fast your guard comes back, and what to work on next.</p>
        <button className="btn primary" onClick={() => go({ name: 'today' })}>Start today’s workout</button>
      </Empty>
    </Page>
  );

  const weak = Object.entries(d.weakHistory).sort((a, b) => Number(!!a[1].resolved) - Number(!!b[1].resolved) || (b[1].points.at(-1)?.date ?? 0) - (a[1].points.at(-1)?.date ?? 0));
  const weakShown = allWeak ? weak : weak.slice(0, 4);
  const skills = SKILL_KEYS.filter((k) => d.skills[k].n > 0).sort((a, b) => d.skills[b].rating - d.skills[a].rating);
  const unrated = SKILL_KEYS.filter((k) => d.skills[k].n === 0);
  const maxSec = Math.max(...wk.days.map((x) => x.sec), 1);
  const left = settings.weeklyGoal - wk.sessions;
  const emptyRange = range === 'all' ? 'Nothing measured yet.' : 'Nothing measured in this period. Try a longer one.';

  return (
    <Page title="Progress">
      <section className="card week-card">
        <div className="row">
          <div className="grow"><div className="eyebrow">This week</div><div className="week-total">{wk.sec ? fmtDur(wk.sec) : 'No training yet'}</div></div>
          <span className={`chip ${left <= 0 ? 'good' : ''}`}>{left <= 0 && <Check size={12} strokeWidth={3} />}{wk.sessions > settings.weeklyGoal ? `${wk.sessions} sessions, goal ${settings.weeklyGoal}` : `${wk.sessions} of ${settings.weeklyGoal} sessions`}</span>
        </div>
        <div className="week-bars" role="img" aria-label={wk.days.filter((x) => x.sessions).map((x) => `${new Date(x.date).toLocaleDateString(undefined, { weekday: 'long' })} ${fmtDur(x.sec)}`).join(', ') || 'No sessions this week'}>
          {wk.days.map((x, i) => (
            <div key={i} className={`wb ${x.isToday ? 'today' : ''}`}>
              <div className="wb-track">{x.sec > 0 && <i className="bar-fill" style={{ height: `${Math.max(8, (x.sec / maxSec) * 100)}%`, animationDelay: `${i * 40}ms` }} />}</div>
              <span>{new Date(x.date).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
            </div>
          ))}
        </div>
        <div className="small muted">{compareWeek(wk.sec, wk.prevSec)}{left > 0 && wk.sessions > 0 ? ` ${plural(left, 'session')} to your goal.` : ''}</div>
      </section>

      <div className="card kpis">
        <Stat v={<CountUp value={st.current} />} k="Day streak" /><Stat v={<CountUp value={st.best} />} k="Best streak" /><Stat v={<CountUp value={s.length} />} k="Sessions" /><Stat v={<CountUp value={d.difficulty.level} fmt={(v) => v.toFixed(1)} />} k="Level" />
      </div>

      <h2>{weak.length && weak.every(([, h]) => h.resolved) ? 'Weak points' : 'Work on'}</h2>
      <section className="card">
        {weak.length === 0 && <div className="muted small">{s.length < 3 ? 'No weak points yet. It takes about three sessions with punches to find patterns.' : 'No weak points right now. Keep it clean.'}</div>}
        {weakShown.map(([id, h]) => {
          const first = h.points[0]?.rate ?? 0, last = h.points.at(-1)?.rate ?? 0, better = last <= first;
          return (
            <div key={id} className="weak-row">
              <div className="grow">
                <b>{weakName(id, h.label)}</b>
                <div className="small muted">{h.resolved ? <span className="good-text"><Check size={13} strokeWidth={3} /> Fixed</span>
                  : <>{weakNow(id, last)}{h.points.length > 1 && weakShort(id, first) !== weakShort(id, last) && <> · <span className={better ? 'good-text' : 'bad-text'}>was {weakShort(id, first)}</span></>}</>}</div>
              </div>
              <Spark ys={h.points.map((p) => p.rate)} good={better || !!h.resolved} />
            </div>
          );
        })}
        {weak.length > weakShown.length && <button className="btn ghost block" onClick={() => setAllWeak(true)}>Show all {weak.length}</button>}
        {weak.some(([, h]) => !h.resolved) && <button className="btn block" style={{ marginTop: 10 }} onClick={() => go({ name: 'today' })}>Train these today</button>}
      </section>

      <button className="notice" onClick={() => setDuo(true)}>
        <span className="icon-tile"><History size={19} /></span>
        <span className="grow"><b>You then and now</b><span className="small muted">Your first punches next to your latest</span></span>
        <ChevronRight size={18} className="chev" />
      </button>

      <h2>Trends</h2>
      <Seg label="Period" value={range} options={[{ v: '4w', l: '4 weeks' }, { v: '3m', l: '3 months' }, { v: 'all', l: 'All time' }]} onChange={setRange} />
      <ChartCard icon={Target} title="Clean punches" sub="How many of the punches we could grade had no fault">
        <div className="chip-row" role="radiogroup" aria-label="Punch">
          {(['all', ...PUNCHES] as const).map((k) => <button key={k} role="radio" aria-checked={punch === k} className={`chip tap ${punch === k ? 'on' : ''}`} onClick={() => setPunch(k)}>{k === 'all' ? 'All punches' : PUNCH_LABEL(k)}</button>)}
        </div>
        <LineChart name="Clean punches" points={clean} yMin={0} yMax={100} fmt={(v) => `${Math.round(v)}%`} extra={<Delta v={trend(clean)} fmt={(v) => `${Math.round(v)} pts`} />} empty={punch === 'all' ? emptyRange : `Not enough ${PUNCH_LABEL(punch).toLowerCase()}s in this period. A session needs at least 5.`} />
      </ChartCard>
      <ChartCard icon={Gauge} title="Guard return" sub="Time from landing to hand back home. Lower is better">
        <LineChart name="Guard return" points={ret} minSpan={0.15} fmt={sec} extra={<Delta v={trend(ret)} fmt={sec} lowerIsBetter />} empty={emptyRange} />
      </ChartCard>
      <ChartCard icon={Zap} title="Punches per week"><BarChart name="Punches per week" bars={vol} fmt={(v) => v.toLocaleString()} empty={emptyRange} /></ChartCard>
      <ChartCard icon={Dumbbell} title="Conditioning per week" sub="Clean reps, rope not included"><BarChart name="Conditioning reps per week" bars={reps} fmt={(v) => `${v.toLocaleString()} reps`} empty={emptyRange} /></ChartCard>

      <h2>Skills</h2>
      <section className="card">
        {skills.map((k) => {
          const r = d.skills[k].rating;
          return (
            <div key={k} className="skill-row">
              <span className="small">{SKILL_LABEL[k]}</span>
              <div className="bar"><i style={{ width: `${r}%`, background: r < 45 ? 'var(--bad)' : r < 68 ? 'var(--warn)' : 'var(--good)' }} /></div>
              <span className="num small">{Math.round(r)}</span>
            </div>
          );
        })}
        {unrated.length > 0 && <div className="small muted" style={{ marginTop: skills.length ? 10 : 0 }}>Not rated yet: {unrated.map((k) => SKILL_LABEL[k].toLowerCase().replace(' / ', ' and ')).join(', ')}.</div>}
      </section>

      <h2>Personal records</h2>
      {bests.length ? (
        <div className="grid2">
          {bests.map((b) => { const R = RECORDS[b.key]; return (
            <div key={b.key} className="card tight pr-tile"><div className="k"><R.icon size={14} /> {R.label}</div><div className="v num">{R.fmt(b.value)}</div><div className="small muted">{fmtAgo(b.date)}</div></div>
          ); })}
        </div>
      ) : <section className="card muted small">Records start once a session has enough punches or reps to count.</section>}

      <h2>History</h2>
      {months.map((m) => (
        <section key={m.key}>
          <div className="eyebrow list-head">{m.label}</div>
          <div className="card list">
            {m.items.map((x) => <HistoryRow key={x.id} x={x} onOpen={() => setOpenId(x)} />)}
          </div>
        </section>
      ))}
      {s.length > limit && <button className="btn block" style={{ marginTop: 12 }} onClick={() => setLimit((n) => n + 25)}>Show older sessions</button>}
      {openId && <SessionSheet x={openId} onClose={() => setOpenId(null)} onReview={setReview} />}
    </Page>
  );
}

function compareWeek(now: number, before: number) {
  if (!before) return now ? 'Nothing logged last week, so you’re already ahead.' : 'One short session gets it moving.';
  const diff = Math.round((now - before) / 60);
  if (Math.abs(diff) < 3) return 'Level with last week’s total.';
  return diff > 0 ? `${fmtDur(diff * 60)} more than all of last week.` : `Last week’s total was ${fmtDur(before)}.`;
}

function HistoryRow({ x, onOpen }: { x: SessionRecord; onOpen: () => void }) {
  const Icon = TYPE_ICON[x.type] ?? Activity, tp = totalPunches(x.metrics), c = overallCleanPct(x.metrics), r = cleanReps(x);
  return (
    <button className="list-row" onClick={onOpen}>
      <span className="icon-tile plain"><Icon size={17} /></span>
      <span className="grow"><b className="clip">{x.title}</b><span className="small muted">{fmtDate(x.date)} · {fmtDur(x.durationSec)}</span></span>
      {tp > 0 ? <span className="row-end"><b className="num">{c === null ? tp : pct(c)}</b><span className="small muted">{c === null ? 'punches' : 'clean'}</span></span> : r > 0 ? <span className="row-end"><b className="num">{r}</b><span className="small muted">reps</span></span> : null}
      <ChevronRight size={18} className="chev" />
    </button>
  );
}

function SessionSheet({ x, onClose, onReview }: { x: SessionRecord; onClose: () => void; onReview: (m: Moment[]) => void }) {
  const source = useMemo(() => (x.id === undefined ? null : { sessionId: x.id }), [x.id]);
  const mistakes = useMistakes(source);
  const m = x.metrics, tp = totalPunches(m), g = avgGuardReturn(m);
  const types = PUNCHES.filter((k) => m.punches[k].total > 0);
  const reps = Object.entries(m.reps) as [ExerciseId, { clean: number; flawed: number }][];
  const remove = async (close: () => void) => {
    close();
    const a = await askSheet({ title: 'Delete this session?', body: <p>It disappears from your history, charts and streak. Your level and skill ratings stay as they are. This can’t be undone.</p>, actions: [{ value: 'yes', label: 'Delete session', tone: 'danger' }] });
    if (a && x.id !== undefined) { try { await deleteSession(x.id); toast('Session deleted'); } catch { toast('Couldn’t delete it. Try again.', 'bad'); } }
  };
  return (
    <Sheet title={x.title} onClose={onClose} footer={(close) => (<><button className="btn big block primary" onClick={close}>Done</button>{x.id !== undefined && <button className="btn ghost block bad-text" onClick={() => remove(close)}><Trash2 size={16} /> Delete session</button>}</>)}>
      <p className="muted" style={{ marginTop: 0 }}>{new Date(x.date).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })} · {fmtDur(x.durationSec)}</p>
      <ReviewButton quiet moments={mistakes} onOpen={() => { onClose(); onReview(mistakes!); }} />
      {tp > 0 && <div className="kpis flat"><Stat v={tp} k="Punches" /><Stat v={pct(overallCleanPct(m))} k="Clean" /><Stat v={g === null ? '—' : (g / 1000).toFixed(2)} k="Return, s" /><Stat v={m.combos.total ? `${m.combos.clean}/${m.combos.total}` : handDrops(m)} k={m.combos.total ? 'Combos' : 'Hand drops'} /></div>}
      {types.map((k) => {
        const c = cleanPct(m.punches[k]);
        return <div key={k} className="skill-row"><span className="small">{PUNCH_LABEL(k)}</span><div className="bar"><i style={{ width: `${(c ?? 0) * 100}%`, background: c === null ? 'transparent' : c < 0.6 ? 'var(--bad)' : c < 0.75 ? 'var(--warn)' : 'var(--good)' }} /></div><span className="num small">{pct(c)}</span></div>;
      })}
      {reps.map(([id, r]) => <div key={id} className="kv"><span>{EXERCISES[id]?.name ?? id}</span><b className="num">{r.clean} clean{r.flawed ? `, ${r.flawed} redone` : ''}</b></div>)}
      {m.plankSec > 0 && <div className="kv"><span>Plank</span><b className="num">{fmtDur(m.plankSec)}</b></div>}
      {!!x.corner?.length && <CornerStory notes={x.corner} />}
      {x.notes.map((n, i) => <p key={i} className="small muted">{n}</p>)}
      {!tp && !reps.length && !m.plankSec && !x.notes.length && <p className="muted">Time only: nothing was tracked with the camera.</p>}
    </Sheet>
  );
}

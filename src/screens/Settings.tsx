import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronRight, Download, Upload } from 'lucide-react';
import { useStore, type Route } from '../app/store';
import { useCoachData } from '../data/coachData';
import { db } from '../data/db';
import { exportAll, parseBackup, resetAll, restoreBackup, type Backup } from '../data/backup';
import { loadPersonal, resetPersonal, styleLine } from '../session/personal';
import { VIDEO_LIMITS } from '../data/settings';
import { shareBlob } from '../lib/shareFile';
import { voice } from '../lib/speech';
import { Page, Row, Seg, Toggle, fmtDate, plural } from '../ui/components';
import { askSheet, toast } from '../ui/sheet';

const LENGTHS = [30, 35, 40, 45] as const;

function Link({ label, hint, to, value }: { label: string; hint?: string; to: Route; value?: string }) {
  const { go } = useStore();
  return <button className="setting link" onClick={() => go(to)}><span className="label"><b>{label}</b>{hint && <span>{hint}</span>}</span>{value && <span className="muted small nowrap">{value}</span>}<ChevronRight size={18} className="chev" /></button>;
}

export function Settings() {
  const { settings: s, updateSettings: u, calib } = useStore();
  const d = useCoachData();
  const taps = useRef(0);
  const [videos, setVideos] = useState(false);
  const [recs, setRecs] = useState<{ n: number; size: number } | null>(null);
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let on = true, n = 0, size = 0;
    db.recordings.orderBy('[date+size]').eachKey((k) => { n++; size += (k as unknown as number[])[1]; }).then(() => { if (on) setRecs({ n, size }); }, () => {});
    return () => { on = false; };
  }, []);
  const sample = () => voice.say(s.callStyle === 'names' ? 'Jab, cross, lead hook!' : 'One, two, three!', 'urgent');

  const doExport = async () => {
    setBusy('export');
    try {
      const r = await shareBlob(await exportAll(videos && !!recs?.n), `corner-backup-${new Date().toISOString().slice(0, 10)}.json`);
      if (r !== 'cancelled') toast(r === 'saved' ? 'Backup saved to your downloads' : 'Backup ready', 'good');
    } catch (e) { console.error(e); toast(videos ? 'Couldn’t make the backup. Try it without videos.' : 'Couldn’t make the backup. Try again.', 'bad'); }
    setBusy(null);
  };

  const doImport = async (f: File) => {
    setBusy('import');
    try {
      let b: Backup;
      try { b = parseBackup(await f.text()); } catch (e) { toast((e as Error).message, 'bad'); return; }
      const what = [plural(b.sessions.length, 'session'), ...(b.recordings.length ? [plural(b.recordings.length, 'recording')] : [])].join(' and ');
      const mode = await askSheet({
        title: 'Restore this backup?',
        body: <><p>{b.exportedAt ? `Made ${fmtDate(b.exportedAt)}. ` : ''}Contains {what}.{b.skipped ? ` ${plural(b.skipped, 'damaged entry', 'damaged entries')} will be left out.` : ''}</p>
          <p className="muted"><b>Add</b> keeps everything here and brings in what’s missing. <b>Replace</b> deletes what’s on this phone first.</p></>,
        actions: [{ value: 'merge', label: 'Add to this phone' }, { value: 'replace', label: 'Replace everything', tone: 'danger' }],
      });
      if (!mode) return;
      const r = await restoreBackup(b, mode);
      toast(mode === 'merge' && !r.sessions && !r.recordings ? 'Nothing new in that backup' : `Restored ${plural(r.sessions, 'session')}${r.recordings ? ` and ${plural(r.recordings, 'recording')}` : ''}`, 'good');
      // Settings and calibration are read at start-up.
      setTimeout(() => location.reload(), 1400);
    } catch (e) { console.error(e); toast('Couldn’t restore it. Nothing on this phone was changed.', 'bad'); } finally { setBusy(null); }
  };

  const [style, setStyle] = useState<Awaited<ReturnType<typeof loadPersonal>> | null>(null);
  useEffect(() => { let on = true; loadPersonal(s.stance).then((x) => { if (on) setStyle(x); }, () => {}); return () => { on = false; }; }, [s.stance]);
  const forget = async () => {
    const a = await askSheet({ title: 'Forget your style?', body: <p>The app goes back to its general punch recognition and starts learning again. Your calibration and history stay.</p>, actions: [{ value: 'yes', label: 'Forget my style', tone: 'danger' }] });
    if (!a) return;
    try { await resetPersonal(); setStyle(await loadPersonal(s.stance)); toast('Forgotten'); } catch { toast('Couldn’t do that. Try again.', 'bad'); }
  };
  const reset = async () => {
    const a = await askSheet({ title: 'Delete everything?', body: <p>This erases {plural(d.sessions.length, 'session')}{recs?.n ? `, ${plural(recs.n, 'recording')}` : ''}, your saved mistakes, learned style, calibration, lessons and settings. There is no copy anywhere else.</p>, actions: [{ value: 'export', label: 'Save a backup first', tone: 'plain' }, { value: 'go', label: 'Continue', tone: 'danger' }] });
    if (a === 'export') { doExport(); return; }
    if (a !== 'go') return;
    const b = await askSheet({ title: 'Last check', body: <p>Your training history will be gone for good.</p>, actions: [{ value: 'yes', label: 'Delete everything', tone: 'danger' }], cancel: 'Keep my data' });
    if (!b) return;
    try { await resetAll(); location.reload(); } catch { toast('Couldn’t delete the data. Try again.', 'bad'); }
  };

  return (
    <Page title="Settings">
      <h2>You</h2>
      <div className="card">
        <Row stack label="Stance" hint={s.stance === 'orthodox' ? 'Left foot forward, right hand is the power hand' : 'Right foot forward, left hand is the power hand'}>
          <Seg label="Stance" value={s.stance} options={[{ v: 'orthodox', l: 'Orthodox' }, { v: 'southpaw', l: 'Southpaw' }]} onChange={(v) => { u({ stance: v }); if (calib && calib.stance !== v) toast('Calibrate again for your new stance'); }} /></Row>
        <Row stack label="Weekly goal" hint="Sessions per week"><Seg label="Weekly goal" value={s.weeklyGoal} options={[1, 2, 3, 4, 5, 6, 7].map((n) => ({ v: n, l: String(n) }))} onChange={(v) => u({ weeklyGoal: v })} /></Row>
        <Row stack label="Workout length"><Seg label="Workout length" value={s.sessionMinutes} options={LENGTHS.map((m) => ({ v: m, l: `${m} min` }))} onChange={(v) => u({ sessionMinutes: v })} /></Row>
      </div>

      <h2>Coach</h2>
      <div className="card">
        <Row label="Voice" hint={s.voice ? undefined : 'You’ll only see the calls on screen'}><Toggle label="Voice" on={s.voice} onChange={(v) => u({ voice: v })} /></Row>
        {s.voice && (<>
          <Row stack label="Voice speed" hint={`${s.voiceRate.toFixed(2)}×. Let go to hear it`}><input type="range" aria-label="Voice speed" min={0.8} max={1.6} step={0.05} value={s.voiceRate} style={{ '--p': `${((s.voiceRate - 0.8) / 0.8) * 100}%` } as CSSProperties} onChange={(e) => u({ voiceRate: +e.target.value })} onPointerUp={sample} onKeyUp={sample} /></Row>
          <Row stack label="How much the coach talks" hint={{ minimal: 'Calls and safety only', normal: 'Calls, counts and corrections', chatty: 'All that, plus encouragement' }[s.verbosity]}>
            <Seg label="How much the coach talks" value={s.verbosity} options={[{ v: 'minimal', l: 'Little' }, { v: 'normal', l: 'Normal' }, { v: 'chatty', l: 'A lot' }]} onChange={(v) => u({ verbosity: v })} /></Row>
        </>)}
        <Row stack label="Punch calls" hint={s.callStyle === 'numbers' ? '“One, two, three!”' : '“Jab, cross, lead hook!”'}><Seg label="Punch calls" value={s.callStyle} options={[{ v: 'numbers', l: 'Numbers' }, { v: 'names', l: 'Names' }]} onChange={(v) => u({ callStyle: v })} /></Row>
        <Row label="Sound effects" hint="Bell, ticks, mitt pops"><Toggle label="Sound effects" on={s.sfx} onChange={(v) => u({ sfx: v })} /></Row>
      </div>

      <h2>Camera tracking</h2>
      <div className="card">
        <Link label="Calibration" hint={!calib ? 'Teaches the app your reach and guard' : calib.stance !== s.stance ? 'Made for your other stance: do it again' : undefined} to={{ name: 'calibrate' }} value={calib ? fmtDate(calib.createdAt) : 'Not done'} />
        <Link label="Tracking check" hint="18 called punches: how well does it read you here?" to={{ name: 'trackcheck' }} value={d.lastCheck ? `${d.lastCheck.score}/100` : undefined} />
        <Link label="Test round" hint="3 minutes, every punch and combination. Makes one file you can send to improve the tracking" to={{ name: 'testround' }} />
        <Link label="Placement test" hint="Sets your level and skips lessons you know" to={{ name: 'onboarding' }} value={`Level ${d.difficulty.level.toFixed(1)}`} />
        <Row label="Learns your style" hint={styleLine(s.learnStyle, s.stance, style)}><Toggle label="Learns your style" on={s.learnStyle} onChange={(v) => u({ learnStyle: v })} /></Row>
        <p className="small muted" style={{ margin: '0 0 10px' }}>Helps the app tell your punches apart, mostly if you throw them in an unusual way. For an average style it changes little. Your form is judged just as strictly. Stays on this phone.</p>
        {!!style && (style.status.examples > 0 || style.waiting > 0) && <button className="btn ghost block" style={{ marginBottom: 10 }} onClick={forget}>Forget my style</button>}
        <Row label="Show skeleton" hint="Green is good, red is the part to fix"><Toggle label="Show skeleton" on={s.overlay} onChange={(v) => u({ overlay: v })} /></Row>
        <Row stack label="Tracking model" hint={s.model === 'lite' ? 'Smoothest. Best for most phones' : 'More precise, but slower and uses more battery'}><Seg label="Tracking model" value={s.model} options={[{ v: 'lite', l: 'Fast' }, { v: 'full', l: 'Precise' }]} onChange={(v) => u({ model: v })} /></Row>
        <Row stack label="Distances in"><Seg label="Distances in" value={s.units} options={[{ v: 'metric', l: 'Metres' }, { v: 'imperial', l: 'Feet' }]} onChange={(v) => u({ units: v })} /></Row>
        {s.debug && <Row label="Debug mode" hint="Live readouts and fixture recording"><Toggle label="Debug mode" on={s.debug} onChange={(v) => u({ debug: v })} /></Row>}
      </div>

      <h2>Video</h2>
      <div className="card">
        <Row label="Film my sessions" hint="Puts the opponent into your own video in the mistake review. Without it, you’re a 3D figure"><Toggle label="Film my sessions" on={s.recordDrills} onChange={(v) => u({ recordDrills: v })} /></Row>
        <Row stack label="Room for videos" hint="About 9 MB a minute. When it’s full, the oldest go first, never the ones you marked to keep"><Seg label="Room for videos" value={VIDEO_LIMITS.find((x) => x === s.videoLimitMB) ?? 1000} options={VIDEO_LIMITS.map((v) => ({ v, l: v < 1000 ? `${v} MB` : `${v / 1000} GB` }))} onChange={(v) => u({ videoLimitMB: v })} /></Row>
        <p className="small muted" style={{ marginBottom: 0 }}>Videos stay on this phone. They’re never uploaded. Filming uses more battery, and if the phone gets too slow, tracking goes first and the filming stops.</p>
        {!!recs?.n && <Link label="Recordings" to={{ name: 'recordings' }} value={`${recs.n} · ${(recs.size / 1e6).toFixed(0)} MB`} />}
      </div>

      <h2>Your data</h2>
      <div className="card">
        <p className="small muted" style={{ marginTop: 0 }}>Everything is stored on this phone only. If you delete the app or change phones, a backup is the only way to keep it.</p>
        {!!recs?.n && <Row label="Include videos" hint={`${plural(recs.n, 'recording')}, adds about ${Math.max(1, Math.round((recs.size * 1.34) / 1e6))} MB`}><Toggle label="Include videos in the backup" on={videos} onChange={setVideos} /></Row>}
        <div className="row two">
          <button className="btn" disabled={busy !== null} onClick={doExport}><Upload size={18} /> {busy === 'export' ? 'Saving…' : 'Back up'}</button>
          <button className="btn" disabled={busy !== null} onClick={() => fileRef.current?.click()}><Download size={18} /> {busy === 'import' ? 'Reading…' : 'Restore'}</button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden aria-label="Backup file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) doImport(f); }} />
      </div>
      <button className="btn ghost block bad-text" onClick={reset}>Delete everything</button>
      <p className="small muted" style={{ textAlign: 'center', margin: '18px 0 0' }}>Boxing movement adapted from the Carnegie Mellon University Motion Capture Database (mocap.cs.cmu.edu). Character based on MakeHuman assets (CC0).</p>
      <button className="about" onClick={() => { if (++taps.current >= 7) { taps.current = 0; u({ debug: !s.debug }); toast(`Debug mode ${s.debug ? 'off' : 'on'}`); } }}>Corner {__APP_VERSION__}</button>
    </Page>
  );
}

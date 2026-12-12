import { useRef, useState } from 'react';
import { useStore } from '../app/store';
import { download, exportAll, importAll, resetAll } from '../data/backup';
import { voice } from '../lib/speech';
import { Page, Seg, Toggle, useToast } from '../ui/components';

export function Settings() {
  const { settings: s, updateSettings: u, go, calib } = useStore();
  const [taps, setTaps] = useState(0);
  const [videos, setVideos] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [toast, show] = useToast();
  return (
    <Page title="Settings">
      <h2>Boxer</h2>
      <div className="card">
        <div className="setting"><div className="label"><b>Stance</b><span>Lead hand / foot</span></div>
          <Seg value={s.stance} options={[{ v: 'orthodox', l: 'Orthodox' }, { v: 'southpaw', l: 'Southpaw' }]} onChange={(v) => { u({ stance: v }); if (calib && calib.stance !== v) show('Recalibrate for the new stance'); }} /></div>
        <div className="setting"><div className="label"><b>Calibration</b><span>{calib ? `Done ${new Date(calib.createdAt).toLocaleDateString()}` : 'Not calibrated'}</span></div><button className="btn" onClick={() => go({ name: 'calibrate' })}>Recalibrate</button></div>
        <div className="setting"><div className="label"><b>Tracking check</b><span>18 called punches: see how well it reads you here</span></div><button className="btn" onClick={() => go({ name: 'trackcheck' })}>Run</button></div>
        <div className="setting"><div className="label"><b>Placement assessment</b><span>Sets level and skips lessons you own</span></div><button className="btn" onClick={() => go({ name: 'onboarding' })}>Run</button></div>
      </div>
      <h2>Coach</h2>
      <div className="card">
        <div className="setting"><div className="label"><b>Voice</b></div><Toggle on={s.voice} onChange={(v) => u({ voice: v })} /></div>
        <div className="setting"><div className="label"><b>Voice speed</b><span>{s.voiceRate.toFixed(2)}×</span></div><input type="range" min={0.8} max={1.6} step={0.05} value={s.voiceRate} onChange={(e) => u({ voiceRate: +e.target.value })} onPointerUp={() => voice.say('Jab, cross, hook!', 'urgent')} /></div>
        <div className="setting"><div className="label"><b>Callouts</b><span>How much the coach talks</span></div>
          <Seg value={s.verbosity} options={[{ v: 'minimal', l: 'Minimal' }, { v: 'normal', l: 'Normal' }, { v: 'chatty', l: 'Chatty' }]} onChange={(v) => u({ verbosity: v })} /></div>
        <div className="setting"><div className="label"><b>Combo calls</b></div><Seg value={s.callStyle} options={[{ v: 'numbers', l: '1-2-3' }, { v: 'names', l: 'Names' }]} onChange={(v) => u({ callStyle: v })} /></div>
        <div className="setting"><div className="label"><b>Sound effects</b><span>Bell, ticks, pad pops</span></div><Toggle on={s.sfx} onChange={(v) => u({ sfx: v })} /></div>
      </div>
      <h2>Tracking</h2>
      <div className="card">
        <div className="setting"><div className="label"><b>Skeleton overlay</b><span>Green = good, red = the part that’s wrong</span></div><Toggle on={s.overlay} onChange={(v) => u({ overlay: v })} /></div>
        <div className="setting"><div className="label"><b>Model</b><span>Lite is fastest; Full is more accurate but slower</span></div><Seg value={s.model} options={[{ v: 'lite', l: 'Lite' }, { v: 'full', l: 'Full' }]} onChange={(v) => u({ model: v })} /></div>
        <div className="setting"><div className="label"><b>Units</b></div><Seg value={s.units} options={[{ v: 'metric', l: 'Metres' }, { v: 'imperial', l: 'Feet' }]} onChange={(v) => u({ units: v })} /></div>
        {s.debug && <div className="setting"><div className="label"><b>Debug mode</b><span>Live readouts + fixture recording</span></div><Toggle on={s.debug} onChange={(v) => u({ debug: v })} /></div>}
      </div>
      <h2>Data</h2>
      <div className="card">
        <div className="setting"><div className="label"><b>Include videos in backup</b><span>Makes the file much larger</span></div><Toggle on={videos} onChange={setVideos} /></div>
        <div className="row wrap" style={{ paddingTop: 8 }}>
          <button className="btn" onClick={async () => download(await exportAll(videos), `corner-backup-${new Date().toISOString().slice(0, 10)}.json`)}>Export</button>
          <button className="btn" onClick={() => fileRef.current?.click()}>Import</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            const replace = confirm('Replace all current data with this backup? (Cancel = merge into current data)');
            try { const r = await importAll(f, replace ? 'replace' : 'merge'); show(`Imported ${r.sessions} sessions, ${r.recordings} recordings`); setTimeout(() => location.reload(), 1200); }
            catch (err) { show((err as Error).message); }
          }} />
          <button className="btn danger" onClick={async () => { if (confirm('Delete ALL data on this phone (history, calibration, recordings)? This can’t be undone.') && confirm('Really delete everything?')) { await resetAll(); location.reload(); } }}>Reset everything</button>
        </div>
      </div>
      <p className="muted small" style={{ textAlign: 'center', marginTop: 24 }} onClick={() => { const n = taps + 1; setTaps(n); if (n >= 7) { u({ debug: !s.debug }); setTaps(0); show(`Debug mode ${!s.debug ? 'on' : 'off'}`); } }}>
        Corner v{__APP_VERSION__} · on-device · no accounts
      </p>
      {toast}
    </Page>
  );
}

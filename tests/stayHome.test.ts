import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isOurs, stayHome } from '../src/lib/stayHome';

describe('nothing leaves the phone', () => {
  it('knows its own files on the website and in the iPhone app', () => {
    for (const base of ['https://example.github.io/corner-boxing/', 'capacitor://localhost/', 'http://localhost:5174/?sim']) {
      for (const u of ['/models/a.task', 'mediapipe/wasm/x.wasm', new URL('models/b.task', base).href, 'data:text/plain,hi', 'blob:abc']) expect(isOurs(u, base), u + base).toBe(true);
      for (const u of ['https://odml.pa.googleapis.com/v1/log', '//elsewhere.test/x', 'http://localhost:9999/x']) expect(isOurs(u, base), u + base).toBe(false);
    }
  });
  it('refuses fetch, beacon and XHR to anywhere else, and lets its own through', async () => {
    const sent: string[] = [];
    class X { open(_m: string, u: string) { sent.push(u); } }
    const g = { location: { href: 'https://a.test/app/' }, fetch: async (u: unknown) => { sent.push(String(u)); return 'ok'; }, navigator: { sendBeacon: (u: string) => { sent.push(u); return true; } }, XMLHttpRequest: X };
    stayHome(g as never);
    await expect(g.fetch('https://odml.pa.googleapis.com/v1/log')).rejects.toThrow('Blocked');
    await expect(g.fetch({ url: 'https://b.test/' })).rejects.toThrow('Blocked');
    expect(g.navigator.sendBeacon('https://b.test/')).toBe(false);
    expect(() => new X().open('GET', 'https://b.test/')).toThrow('Blocked');
    expect(sent).toEqual([]);
    await g.fetch('models/x.task'); new X().open('GET', '/y');
    expect(sent).toEqual(['models/x.task', '/y']);
  });
  it('is the first thing loaded, on the page and in the worker', () => {
    for (const f of ['src/main.tsx', 'src/lib/poseWorker.ts']) expect(readFileSync(f, 'utf8').split('\n').find((l) => l.startsWith('import')), f).toContain('stayHome');
  });
});

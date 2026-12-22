// "Nothing leaves this phone" has to hold for the libraries too: MediaPipe reports usage statistics to
// Google once a minute. So requests to anywhere but the app itself are refused, here and in the
// tracking worker. Import this before anything else.
interface Scope { location: { href: string }; fetch: typeof fetch; navigator?: { sendBeacon?: Navigator['sendBeacon'] }; XMLHttpRequest?: { prototype: { open: (...a: never[]) => void } } }

export function isOurs(url: string, base: string): boolean {
  try {
    const u = new URL(url, base), b = new URL(base);
    // compared piece by piece: the iPhone app's own scheme has no origin
    return u.protocol === 'blob:' || u.protocol === 'data:' || (u.protocol === b.protocol && u.host === b.host);
  } catch { return false; }
}

export function stayHome(g: Scope) {
  const ours = (u: unknown) => isOurs(typeof u === 'string' ? u : u instanceof URL ? u.href : String((u as { url?: string })?.url ?? u), g.location.href);
  const get = g.fetch;
  if (get) g.fetch = ((input: RequestInfo | URL, init?: RequestInit) => (ours(input) ? get.call(g as never, input, init) : Promise.reject(new TypeError('Blocked: nothing leaves this phone')))) as typeof fetch;
  const nav = g.navigator, beacon = nav?.sendBeacon;
  if (nav && beacon) nav.sendBeacon = (url, data) => ours(url) && beacon.call(nav as Navigator, url, data);
  const x = g.XMLHttpRequest?.prototype, open = x?.open;
  if (x && open) x.open = function (this: unknown, ...a: never[]) { if (!ours(a[1])) throw new TypeError('Blocked: nothing leaves this phone'); return open.apply(this as never, a); };
}

if (typeof self !== 'undefined' && (self as unknown as Scope).location) stayHome(self as unknown as Scope);

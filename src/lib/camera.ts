// Front camera with ref-counting so consecutive workout blocks reuse one stream.
import { isNative } from './native';

export type CameraError = 'denied' | 'notFound' | 'insecure' | 'inUse' | 'unknown';

let stream: MediaStream | null = null;
let opening: Promise<MediaStream> | null = null;
let refs = 0;
let stopTimer: ReturnType<typeof setTimeout> | undefined;

export function cameraErrorMessage(e: CameraError): string {
  switch (e) {
    case 'denied': return isNative ? 'Corner isn’t allowed to use the camera. Open Settings → Apps → Corner, switch Camera on, then come back.'
      : 'The camera is blocked for this site. On iPhone: Settings → Apps → Safari → Camera → Allow, then open this page again.';
    case 'notFound': return 'No camera found on this device.';
    case 'insecure': return 'The camera only works on a secure page. Open the address that starts with https://.';
    case 'inUse': return 'The camera is busy in another app. Close it and try again.';
    default: return 'The camera could not start. Close other apps using it and try again.';
  }
}

const live = (s: MediaStream | null): s is MediaStream => !!s && s.getVideoTracks().some((t) => t.readyState === 'live');

function toError(e: unknown): CameraError {
  const name = (e as DOMException)?.name;
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
    : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'notFound'
    : name === 'NotReadableError' || name === 'AbortError' ? 'inUse' : 'unknown';
}

async function open(): Promise<MediaStream> {
  // 640x480 is all the tracker uses; 60 fps roughly halves how stale each frame is and how blurred a fist gets.
  const ask = () => navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
  });
  try { return await ask(); } catch (e) {
    if (toError(e) !== 'inUse') throw toError(e);
    // Often just the previous session (or app) still letting go of the camera.
    await new Promise((r) => setTimeout(r, 600));
    try { return await ask(); } catch (e2) { throw toError(e2); }
  }
}

async function ensure(force = false): Promise<MediaStream> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw 'insecure' as CameraError;
  if (!force && live(stream)) return stream;
  if (!opening) {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    opening = open().then((s) => { stream = s; return s; }).finally(() => { opening = null; });
  }
  return opening;
}

/** Open (or share) the camera. Pair every successful call with releaseCamera(). */
export async function acquireCamera(): Promise<MediaStream> {
  clearTimeout(stopTimer);
  const s = await ensure();
  clearTimeout(stopTimer);
  refs++;
  return s;
}

/** For someone already holding the camera: a working stream, reopened if iOS ended it.
 * `force` reopens even if the track claims to be live but delivers nothing. */
export async function reviveCamera(force = false): Promise<MediaStream> {
  const s = await ensure(force);
  if (refs === 0) releaseCamera(); // the session ended while it was reopening
  return s;
}

export function releaseCamera(delayMs = 2500) {
  refs = Math.max(0, refs - 1);
  if (refs > 0) return;
  clearTimeout(stopTimer);
  stopTimer = setTimeout(() => {
    if (refs === 0 && stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  }, delayMs);
}

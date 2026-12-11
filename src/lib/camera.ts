// Front camera with ref-counting so consecutive workout blocks reuse one stream.
export type CameraError = 'denied' | 'notFound' | 'insecure' | 'inUse' | 'unknown';

let stream: MediaStream | null = null;
let refs = 0;
let stopTimer: number | undefined;

export function cameraErrorMessage(e: CameraError): string {
  switch (e) {
    case 'denied': return 'Camera access was denied. On iPhone: Settings → Safari → Camera → Allow (or Settings → Corner if installed), then reopen the app.';
    case 'notFound': return 'No camera found on this device.';
    case 'insecure': return 'The camera needs HTTPS. Open the https:// address (see README).';
    case 'inUse': return 'The camera is busy in another app. Close it and try again.';
    default: return 'The camera could not start. Close other apps using it and try again.';
  }
}

export async function acquireCamera(): Promise<MediaStream> {
  clearTimeout(stopTimer);
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw 'insecure' as CameraError;
  if (!stream || stream.getVideoTracks().every((t) => t.readyState === 'ended')) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
      });
    } catch (e) {
      const name = (e as DOMException)?.name;
      throw (name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'notFound'
        : name === 'NotReadableError' ? 'inUse' : 'unknown') as CameraError;
    }
  }
  refs++;
  return stream;
}

export function releaseCamera(delayMs = 2500) {
  refs = Math.max(0, refs - 1);
  if (refs > 0) return;
  clearTimeout(stopTimer);
  stopTimer = window.setTimeout(() => {
    if (refs === 0 && stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  }, delayMs);
}

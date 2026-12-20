// Save / share a file. In the iPhone app: write it to the cache and open the native share sheet
// (AirDrop, Messages, Save to Files...). In the browser: the web share sheet or a download.
import { isNative } from './native';
import { blobToBase64, download, type SaveResult } from '../data/backup';

export async function shareBlob(blob: Blob, name: string): Promise<SaveResult> {
  if (!isNative) return download(blob, name);
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  // In pieces, so a long video never has to fit in one bridge message. 3 MB divides by 3: no padding mid-file.
  const STEP = 3 * 1024 * 1024;
  let uri = (await Filesystem.writeFile({ path: name, data: await blobToBase64(blob.slice(0, STEP)), directory: Directory.Cache })).uri;
  for (let i = STEP; i < blob.size; i += STEP) await Filesystem.appendFile({ path: name, data: await blobToBase64(blob.slice(i, i + STEP)), directory: Directory.Cache });
  if (!uri) uri = (await Filesystem.getUri({ path: name, directory: Directory.Cache })).uri;
  try { await Share.share({ title: name, files: [uri] }); return 'shared'; }
  catch (e) { if (/cancel/i.test(String((e as Error)?.message ?? e))) return 'cancelled'; throw e; }
}

export const shareText = (text: string, name: string, mime = 'application/json') => shareBlob(new Blob([text], { type: mime }), name);

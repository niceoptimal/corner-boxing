// Save / share a file. In the iPhone app: write it to the cache and open the native share sheet
// (AirDrop, Messages, Save to Files...). In the browser: the web share sheet or a download.
import { isNative } from './native';
import { download } from '../data/backup';

export async function shareText(text: string, name: string, mime = 'application/json') {
  if (isNative) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const w = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: name, files: [w.uri] }).catch(() => {});
    return;
  }
  download(new Blob([text], { type: mime }), name);
}

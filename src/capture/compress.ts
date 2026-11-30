// Client-side resize before upload: 1080 px wide (same as the iOS Shortcut), WebP q0.8 where the
// browser can encode WebP, else JPEG q0.8. Older iOS Safari silently writes PNG when asked for WebP,
// so we feature-detect instead of trusting the requested type.
import imageCompression from 'browser-image-compression';

export const TARGET_WIDTH = 1080;
const QUALITY = 0.8;

let webpOk: boolean | null = null;
function canEncodeWebp(): boolean {
  if (webpOk === null) {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      webpOk = c.toDataURL('image/webp').startsWith('data:image/webp');
    } catch { webpOk = false; }
  }
  return webpOk;
}

async function dimensions(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bmp = await createImageBitmap(file);
    const d = { width: bmp.width, height: bmp.height };
    bmp.close();
    return d;
  } catch { return null; }
}

/** Resizes one picked image to 1080 px wide and re-encodes it. Never upscales. */
export async function compressForUpload(file: File): Promise<File> {
  const d = await dimensions(file);
  // browser-image-compression caps the LONG side, so translate "1080 wide" into a long-side cap.
  const longSide = d ? Math.max(d.width, d.height) : 2400;
  const maxWidthOrHeight = d && d.width > TARGET_WIDTH ? Math.round(longSide * TARGET_WIDTH / d.width) : longSide;
  const fileType = canEncodeWebp() ? 'image/webp' : 'image/jpeg';
  const out = await imageCompression(file, {
    maxWidthOrHeight,
    fileType,
    initialQuality: QUALITY,
    maxSizeMB: 7, // under ingest's 8 MB cap; high so the lib doesn't loop lowering quality
    useWebWorker: true,
  });
  const ext = fileType === 'image/webp' ? 'webp' : 'jpg';
  return new File([out], `${file.name.replace(/\.[^.]+$/, '') || 'screenshot'}.${ext}`, { type: fileType });
}

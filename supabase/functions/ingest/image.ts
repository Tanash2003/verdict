// Image helpers for the pipeline (Deno, shared by ingest and link).
// Codecs: jsquash (libjpeg-turbo/mozjpeg, libwebp, png as wasm). Verified on hosted Supabase:
// decodes JPEG, PNG and WebP; warm cost per 1080 px screenshot is ~35 ms decode + ~12 ms resize
// + ~15 ms thumb encode. imagescript (npm) does not load on hosted ("unsupported arch/platform")
// and cannot decode WebP, so it is not used. Resizing is a plain JS area average (downscale only),
// ~20x faster than @jsquash/resize's default Lanczos for this job.
import decodeJpeg from 'npm:@jsquash/jpeg@1.6.0/decode.js';
import encodeJpegWasm from 'npm:@jsquash/jpeg@1.6.0/encode.js';
import decodeWebp from 'npm:@jsquash/webp@1.5.0/decode.js';
import decodePng from 'npm:@jsquash/png@3.1.1/decode.js';

export type ImageKind = 'jpeg' | 'png' | 'webp';
export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

/** Sniffs the real format from magic bytes (content-type from Shortcuts is unreliable). */
export function sniff(b: Uint8Array): ImageKind | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}

export async function decodeImage(bytes: Uint8Array, kind: ImageKind): Promise<Pixels> {
  // jsquash wants an ArrayBuffer holding exactly the file.
  const buf = (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer : bytes.slice().buffer) as ArrayBuffer;
  const d = kind === 'jpeg' ? await decodeJpeg(buf) : kind === 'webp' ? await decodeWebp(buf) : await decodePng(buf);
  return { width: d.width, height: d.height, data: d.data as Uint8ClampedArray };
}

/** Area-average downscale to `w` x `h` (alpha flattened to opaque). */
export function resize(src: Pixels, w: number, h: number): Pixels {
  const sx = src.width / w, sy = src.height / h, s = src.data, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * src.width + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) { r += s[i]; g += s[i + 1]; b += s[i + 2]; n++; }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** At most `width` px wide, aspect kept. Never upscales (returns the input as-is then). */
export function fitWidth(img: Pixels, width: number): Pixels {
  if (img.width <= width) return img;
  return resize(img, width, Math.max(1, Math.round(img.height * width / img.width)));
}

/** 64-bit difference hash as 16 hex chars: 9x8 greyscale, compare horizontal neighbours. */
export function dHash(img: Pixels): string {
  const px = resize(img, 9, 8).data;
  let hex = '', nibble = 0, bits = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i = (y * 9 + x) * 4, j = i + 4;
      const l = px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114;
      const r = px[j] * 299 + px[j + 1] * 587 + px[j + 2] * 114;
      nibble = (nibble << 1) | (l > r ? 1 : 0);
      if (++bits === 4) { hex += nibble.toString(16); nibble = 0; bits = 0; }
    }
  }
  return hex;
}

export function hamming(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  let d = 0;
  for (let i = 0; i < 16; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    while (x) { d += x & 1; x >>>= 1; }
  }
  return d;
}

// Baseline mozjpeg settings: trellis quantisation off (it triples encode time for ~5% size).
const FAST_JPEG = {
  baseline: true, arithmetic: false, progressive: false, optimize_coding: true, smoothing: 0,
  color_space: 3, quant_table: 3, trellis_multipass: false, trellis_opt_zero: false,
  trellis_opt_table: false, trellis_loops: 1, auto_subsample: true, chroma_subsample: 2,
  separate_chroma_quality: false, chroma_quality: 75,
};

export async function encodeJpeg(img: Pixels, quality: number): Promise<Uint8Array> {
  const out = await encodeJpegWasm({ ...img, colorSpace: 'srgb' } as unknown as ImageData, { ...FAST_JPEG, quality });
  return new Uint8Array(out);
}

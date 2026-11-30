// Test images built from samples/ (git-ignored, local only). Uses macOS `sips`, same as the spike.
import { test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SAMPLES = join(ROOT, 'samples');
const OUT = join(tmpdir(), 'verdict-qa-fixtures');

export function sampleFiles(): string[] {
  if (!existsSync(SAMPLES)) return [];
  return readdirSync(SAMPLES).filter(f => /\.(png|jpe?g|webp|heic)$/i.test(f)).sort();
}

/**
 * A JPEG version of sample #index, `width` px wide (default 1080, like the Shortcut).
 * Pick indexes from different stores when you need images that must not dedupe.
 */
export function sampleJpeg(index: number, width = 1080): { name: string; mimeType: string; buffer: Buffer; path: string } {
  const files = sampleFiles();
  test.skip(files.length <= index, `samples/ has ${files.length} images, need index ${index}`);
  mkdirSync(OUT, { recursive: true });
  const src = files[index];
  const out = join(OUT, `${src.replace(/\W+/g, '_')}-${width}.jpg`);
  if (!existsSync(out)) {
    const tmp = `${out}.${process.pid}.tmp.jpg`;
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '--resampleWidth', String(width), join(SAMPLES, src), '--out', tmp], { stdio: 'ignore' });
    execFileSync('mv', ['-f', tmp, out]);
  }
  return { name: `qa-${index}.jpg`, mimeType: 'image/jpeg', buffer: readFileSync(out), path: out };
}

/** Over 8 MB, JPEG magic bytes up front. Size check should reject it before decoding. */
export function oversizeJpeg() {
  const buffer = Buffer.alloc(9 * 1024 * 1024, 0x41);
  buffer.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00], 0);
  return { name: 'huge.jpg', mimeType: 'image/jpeg', buffer };
}

/** A GIF: not one of JPEG/PNG/WebP. Smallest valid 1x1 GIF. */
export function gifImage() {
  const buffer = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  return { name: 'pixel.gif', mimeType: 'image/gif', buffer };
}

export function writeTemp(name: string, buffer: Buffer): string {
  mkdirSync(OUT, { recursive: true });
  const p = join(OUT, name);
  writeFileSync(p, buffer);
  return p;
}

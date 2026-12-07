// Extraction accuracy spike (handoff "Build order" step 1).
// Usage: ANTHROPIC_API_KEY=... npx tsx scripts/spike/run.ts
// 1. Resizes every image in samples/ to 1080 px wide JPEG (same as the iOS Shortcut) with macOS `sips`.
// 2. Runs each through the shared extraction prompt on claude-haiku-5-5.
// 3. Scores against samples/expected.csv (file,brand,price_inr,store) if it has rows.
import Anthropic from '@anthropic-ai/sdk';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import {
  EXTRACTION_MODEL, EXTRACTION_PROMPT_VERSION, EXTRACTION_SCHEMA, EXTRACTION_SYSTEM,
  EXTRACTION_USER_TEXT, normaliseExtraction,
} from '../../supabase/functions/_shared/extraction.ts';
import type { ExtractionResult } from '../../src/shared/types.ts';

const SAMPLES = 'samples';
const OUT = 'scripts/spike/results';
const RESIZED = join(OUT, 'resized');
mkdirSync(RESIZED, { recursive: true });

const files = readdirSync(SAMPLES)
  .filter(f => /\.(jpe?g|png|webp|heic)$/i.test(f))
  .sort();
if (files.length === 0) {
  console.error('No images in samples/. Add ~20 screenshots and rerun.');
  process.exit(1);
}

const client = new Anthropic();

async function extract(path: string): Promise<{ result: ExtractionResult; ms: number; usage: Anthropic.Usage }> {
  const data = readFileSync(path).toString('base64');
  const t0 = Date.now();
  const response = await client.messages.create({
    model: EXTRACTION_MODEL,
    max_tokens: 2000,
    system: EXTRACTION_SYSTEM,
    output_config: {
      effort: 'low',
      format: { type: 'json_schema', schema: EXTRACTION_SCHEMA as unknown as Record<string, unknown> },
    },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
        { type: 'text', text: EXTRACTION_USER_TEXT },
      ],
    }],
  });
  if (response.stop_reason === 'refusal') throw new Error('refusal');
  if (response.stop_reason === 'max_tokens') throw new Error('max_tokens');
  const text = response.content.find(b => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('no text block');
  return { result: normaliseExtraction(JSON.parse(text.text)), ms: Date.now() - t0, usage: response.usage };
}

type Expected = { brand: string; price_inr: number | null; store: string };
function loadExpected(): Map<string, Expected> {
  const m = new Map<string, Expected>();
  const p = join(SAMPLES, 'expected.csv');
  if (!existsSync(p)) return m;
  const lines = readFileSync(p, 'utf8').split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
  for (const line of lines.slice(1)) {
    const [file, brand, price, store] = line.split(',').map(s => s?.trim() ?? '');
    if (!file) continue;
    m.set(file, { brand, price_inr: price ? Number(price) : null, store });
  }
  return m;
}
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const expected = loadExpected();
const rows: string[] = ['file,brand,product_name,price_inr,mrp_inr,store,store_name,store_domain,category,confidence,ms,brand_ok,price_ok,store_ok'];
let brandOk = 0, priceOk = 0, storeOk = 0, scored = 0, inTok = 0, outTok = 0;

for (const f of files) {
  const out = join(RESIZED, basename(f, extname(f)) + '.jpg');
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '--resampleWidth', '1080', join(SAMPLES, f), '--out', out], { stdio: 'ignore' });
  try {
    const { result: r, ms, usage } = await extract(out);
    inTok += usage.input_tokens; outTok += usage.output_tokens;
    const e = expected.get(f);
    let marks = ['', '', ''];
    if (e) {
      scored++;
      // Brand matches if equal or one contains the other ("ADIDAS Originals" vs "Adidas").
      const nb = norm(r.brand), ne = norm(e.brand);
      const b = nb === ne || (!!nb && !!ne && (nb.includes(ne) || ne.includes(nb)));
      const p = r.price_inr === e.price_inr;
      const s = r.store === e.store;
      brandOk += +b; priceOk += +p; storeOk += +s;
      marks = [b, p, s].map(x => (x ? 'Y' : 'N'));
    }
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    rows.push([f, q(r.brand), q(r.product_name), r.price_inr ?? '', r.mrp_inr ?? '', r.store, q(r.store_name ?? null), r.store_domain ?? '', r.category, r.confidence.toFixed(2), ms, ...marks].join(','));
    console.log(`${f}: ${r.brand} | ${r.product_name} | ₹${r.price_inr} | ${r.store} (${r.store_name ?? '-'}${r.store_domain ? ', ' + r.store_domain : ''}) | ${r.category} | ${ms}ms ${e ? marks.join('') : ''}`);
  } catch (err) {
    rows.push(`${f},ERROR,${String(err).replace(/,/g, ';')}`);
    console.log(`${f}: ERROR ${err}`);
  }
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outFile = join(OUT, `run-v${EXTRACTION_PROMPT_VERSION}-${stamp}.csv`);
writeFileSync(outFile, rows.join('\n') + '\n');
console.log(`\nWrote ${outFile}`);
console.log(`Tokens: ${inTok} in, ${outTok} out across ${files.length} images`);
if (scored) {
  const pass = brandOk >= Math.ceil(scored * 0.9) && priceOk >= Math.ceil(scored * 0.9) && storeOk >= Math.ceil(scored * 0.95);
  console.log(`Scored ${scored}: brand ${brandOk}/${scored}, price ${priceOk}/${scored}, store ${storeOk}/${scored} -> ${pass ? 'PASS' : 'FAIL'}`);
  console.log('Bar: brand and price >= 18/20, store >= 19/20.');
} else {
  console.log('No rows in samples/expected.csv yet, so nothing was scored. Fill it in and rerun.');
}

// CONTRACTS §9 accuracy bar, HANDOFF build-order step 1. Wraps `npm run spike` (~1 cent per run).
// Runs only with RUN_SPIKE=1. Needs ANTHROPIC_API_KEY in .env and ~20 images in samples/.
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { sampleFiles } from '../helpers/images';

const ROOT = resolve(import.meta.dirname, '..', '..');

test('extraction accuracy: brand >= 18/20, price >= 18/20, store >= 19/20', async () => {
  test.skip(process.env.RUN_SPIKE !== '1', 'set RUN_SPIKE=1 to run the paid extraction spike');
  test.skip(!process.env.ANTHROPIC_API_KEY, 'ANTHROPIC_API_KEY missing from .env');
  test.skip(sampleFiles().length < 20, `need 20 images in samples/, found ${sampleFiles().length}`);

  const run = spawnSync('npm', ['run', 'spike'], { cwd: ROOT, encoding: 'utf8', timeout: 9 * 60_000 });
  const out = `${run.stdout}\n${run.stderr}`;
  await test.info().attach('spike-output.txt', { body: out, contentType: 'text/plain' });
  expect(run.status, `spike exited ${run.status}:\n${out.slice(-2000)}`).toBe(0);

  const errors = out.split('\n').filter(l => /: ERROR /.test(l));
  expect(errors, 'every sample must extract without an API error').toEqual([]);

  const m = out.match(/Scored (\d+): brand (\d+)\/\d+, price (\d+)\/\d+, store (\d+)\/\d+/);
  expect(m, 'spike printed no "Scored ..." line; is samples/expected.csv filled in?').not.toBeNull();
  const [scored, brand, price, store] = m!.slice(1).map(Number);
  const csv = out.match(/Wrote (\S+\.csv)/)?.[1];
  const where = csv ? ` (details: ${csv})` : '';

  expect(scored, 'expected.csv should score all 20 samples').toBe(20);
  expect.soft(brand, `brand ${brand}/20${where}`).toBeGreaterThanOrEqual(18);
  expect.soft(price, `price ${price}/20${where}`).toBeGreaterThanOrEqual(18);
  expect.soft(store, `store ${store}/20${where}`).toBeGreaterThanOrEqual(19);
});

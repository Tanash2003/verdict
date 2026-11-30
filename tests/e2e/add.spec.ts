// HANDOFF capture fallback: in-app "+ Add" (List screen) opens a multi-select picker, then a short "N added". CONTRACTS §8.1.
import { expect, test } from '@playwright/test';
import { sampleJpeg } from '../helpers/images';
import { pairedSpace, requireEnv, skipUnlessIngestUp } from '../helpers/supa';
import { signedInPage } from './fixtures';

test.describe('add via picker', () => {
  test.beforeEach(() => requireEnv());

  test('pick two screenshots -> "2 added" -> both in the list and in his feed', async ({ browser }) => {
    await skipUnlessIngestUp();
    const s = await pairedSpace();

    const { page: her } = await signedInPage(browser, s.adder);
    await her.goto('/list');
    await expect(her.getByText('Nothing saved yet.')).toBeVisible();
    const chooser = her.waitForEvent('filechooser');
    await her.getByRole('button', { name: '+ Add' }).click();
    const fc = await chooser;
    expect(fc.isMultiple(), 'picker must allow multi-select').toBe(true);
    const ingestCall = her.waitForResponse(r => r.url().includes('/functions/v1/ingest') && r.request().method() === 'POST');
    await fc.setFiles([sampleJpeg(0).path, sampleJpeg(17).path]);
    const res = await ingestCall;
    expect(res.status()).toBe(200);
    await expect(her.getByRole('status')).toHaveText('2 added');
    // Principle 1: no form or confirmation after adding.
    await expect(her.getByRole('textbox')).toHaveCount(0);
    await expect(her.getByRole('button', { name: 'Bought' })).toHaveCount(2);

    const body = res.request().postDataBuffer();
    expect((body?.length ?? 0) / 2, 'images should be compressed in the browser (~100-300 KB each)').toBeLessThan(600_000);

    const { page: him } = await signedInPage(browser, s.reviewer);
    await him.goto('/feed');
    await expect(him.getByRole('button', { name: 'Yes', exact: true })).toHaveCount(2);
    await expect(him.getByText('2 left')).toBeVisible();
  });
});

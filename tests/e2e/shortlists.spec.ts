// HANDOFF shortlists: create (dated default name), rename (date stays visible), delete (items kept). CONTRACTS §10 /shortlists.
import { expect, test } from '@playwright/test';
import { pairedSpace, requireEnv } from '../helpers/supa';
import { defaultShortlistName, shortDate, signedInPage } from './fixtures';

test.describe('shortlists', () => {
  test.beforeEach(() => requireEnv());

  test('create, rename, delete', async ({ browser }) => {
    const s = await pairedSpace();
    const { page } = await signedInPage(browser, s.adder);
    await page.goto('/shortlists');
    await expect(page.getByText('No shortlists yet.')).toBeVisible();

    await page.getByRole('button', { name: '+ New' }).click();
    const name = defaultShortlistName();
    await expect(page.locator('.row-title')).toHaveText([name]);

    // Rename: new name shows, creation date still visible under it.
    await page.getByRole('button', { name: `Edit ${name}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Shortlist' });
    await sheet.getByRole('textbox', { name: 'Name' }).fill('Wedding fits');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.row-title')).toHaveText(['Wedding fits']);
    await expect(page.locator('li.row').getByText(shortDate())).toBeVisible();
    await expect.poll(async () => (await s.adder.client.from('shortlists').select('name')).data).toEqual([{ name: 'Wedding fits' }]);

    // Delete (native confirm).
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Edit Wedding fits' }).click();
    await page.getByRole('dialog', { name: 'Shortlist' }).getByRole('button', { name: 'Delete shortlist' }).click();
    await expect(page.getByText('No shortlists yet.')).toBeVisible();
    await expect.poll(async () => (await s.adder.client.from('shortlists').select('id')).data?.length).toBe(0);
  });

  test('opening a shortlist opens the feed filtered to it', async ({ browser }) => {
    const s = await pairedSpace();
    const l = await s.adder.client.from('shortlists').insert({ space_id: s.spaceId, name: 'QA open me' }).select('id').single();
    expect(l.error).toBeNull();
    const { page } = await signedInPage(browser, s.adder);
    await page.goto('/shortlists');
    await page.getByText('QA open me').click();
    await expect(page).toHaveURL(/\/feed\?filter=/);
    const filter = new URL(page.url()).searchParams.get('filter')!;
    expect(JSON.parse(Buffer.from(filter, 'base64').toString())).toEqual({ kind: 'shortlist', shortlistId: l.data!.id });
    await expect(page.getByRole('button', { name: /QA open me/ })).toBeVisible();
  });
});

// HANDOFF list view: grouped Approved/Pending/Rejected, Bought/Drop -> Archive. CONTRACTS §10 /list, /archive, /item/:id.
import { expect, test } from '@playwright/test';
import { requireEnv } from '../helpers/supa';
import { expectNoHorizontalScroll, seededSpace, signedInPage } from './fixtures';

test.describe('list and archive', () => {
  test.beforeEach(() => requireEnv());

  test('grouped by verdict; Bought and Drop move items to Archive', async ({ browser }) => {
    const s = await seededSpace(3);
    const [approved, rejected, pending] = s.itemIds;
    const ins = await s.reviewer.client.from('reviews').insert([
      { item_id: approved, reviewer_id: s.reviewer.id, verdict: 'yes' },
      { item_id: rejected, reviewer_id: s.reviewer.id, verdict: 'no' },
    ]);
    expect(ins.error).toBeNull();

    const { page } = await signedInPage(browser, s.adder);
    await page.goto('/');
    await expect(page).toHaveURL(/\/list$/);
    await expectNoHorizontalScroll(page);
    for (const h of ['Approved', 'Pending', 'Rejected']) {
      await expect(page.getByRole('heading', { name: new RegExp(`^${h} 1$`) })).toBeVisible();
    }
    const rows = page.locator('li.row');
    await expect(rows).toHaveCount(3);

    const approvedSection = page.locator('section.group').filter({ has: page.getByRole('heading', { name: /^Approved/ }) });
    await approvedSection.getByRole('button', { name: 'Bought' }).click();
    await expect(page.getByRole('status')).toContainText('Marked bought');
    await expect(rows).toHaveCount(2);

    const rejectedSection = page.locator('section.group').filter({ has: page.getByRole('heading', { name: /^Rejected/ }) });
    await rejectedSection.getByRole('button', { name: 'Drop' }).click();
    await expect(rows).toHaveCount(1);

    await expect.poll(async () => {
      const { data } = await s.adder.client.from('items').select('id, status').in('id', [approved, rejected, pending]);
      return Object.fromEntries((data ?? []).map(r => [r.id, r.status]));
    }).toEqual({ [approved]: 'bought', [rejected]: 'dropped', [pending]: 'active' });

    await page.getByRole('link', { name: 'Archive' }).click();
    await expect(page).toHaveURL(/\/archive$/);
    await expect(page.locator('a.grid-cell')).toHaveCount(2);
    expect((await page.locator('a.grid-cell .badge').allTextContents()).sort()).toEqual(['Bought', 'Dropped']);
  });

  test('tapping an item opens /item/:id', async ({ browser }) => {
    const s = await seededSpace(1);
    const { page } = await signedInPage(browser, s.adder);
    await page.goto('/list');
    await page.locator('li.row a.row-main').first().click();
    await expect(page).toHaveURL(new RegExp(`/item/${s.itemIds[0]}$`));
  });
});

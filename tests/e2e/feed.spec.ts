// HANDOFF review feed: Yes/No, reason chips, comment, "All caught up". CONTRACTS §5 ReasonChip labels, §10 /feed.
import { expect, test } from '@playwright/test';
import { pairedSpace, requireEnv } from '../helpers/supa';
import { expectNoHorizontalScroll, seededSpace, signedInPage } from './fixtures';

const CHIP_LABELS = ['Buy it', 'Overpriced', 'You have something similar', 'Wrong colour', 'Not your style'];

test.describe('review feed', () => {
  test.beforeEach(() => requireEnv());

  test('empty queue shows "All caught up"', async ({ browser }) => {
    const s = await pairedSpace();
    const { page } = await signedInPage(browser, s.reviewer);
    await page.goto('/');
    await expect(page).toHaveURL(/\/feed$/);
    await expect(page.getByRole('heading', { name: 'All caught up' })).toBeVisible();
  });

  test('Yes + chip + comment, then No + chip, ends at "All caught up"', async ({ browser }) => {
    const s = await seededSpace(2);
    const { page } = await signedInPage(browser, s.reviewer);
    await page.goto('/feed');
    await expectNoHorizontalScroll(page);
    await expect(page.getByText('2 left')).toBeVisible();

    const cards = page.locator('article.reel-card');
    const card1 = cards.nth(0);
    await expect(card1.getByRole('img')).toBeVisible();
    for (const label of CHIP_LABELS) await expect(card1.getByRole('button', { name: label, exact: true })).toBeVisible();
    await expect(card1.getByText('Open in app')).toBeVisible();

    await card1.getByRole('button', { name: 'Yes', exact: true }).click();
    await card1.getByRole('button', { name: 'Buy it', exact: true }).click();
    await card1.getByRole('button', { name: 'Comment' }).click();
    await page.getByRole('dialog', { name: 'Comment' }).getByRole('textbox').fill('qa love it');
    await page.getByRole('dialog', { name: 'Comment' }).getByRole('button', { name: 'Save' }).click();
    await expect(card1.getByRole('button', { name: 'Comment ✓' })).toBeVisible();
    await expect(page.getByText('1 left')).toBeVisible();

    const card2 = cards.nth(1);
    await card2.scrollIntoViewIfNeeded();
    await card2.getByRole('button', { name: 'No', exact: true }).click();
    await card2.getByRole('button', { name: 'Overpriced', exact: true }).click();

    const end = page.getByRole('heading', { name: 'All caught up' });
    await end.scrollIntoViewIfNeeded();
    await expect(end).toBeInViewport();

    await expect.poll(async () => {
      const { data } = await s.reviewer.client.from('reviews').select('item_id, verdict, reasons, comment').order('created_at');
      return data;
    }).toEqual([
      { item_id: s.itemIds[0], verdict: 'yes', reasons: ['buy_it'], comment: 'qa love it' },
      { item_id: s.itemIds[1], verdict: 'no', reasons: ['overpriced'], comment: null },
    ]);
  });

  test('one tap on a chip is a whole review', async ({ browser }) => {
    const s = await seededSpace(1);
    const { page } = await signedInPage(browser, s.reviewer);
    await page.goto('/feed');
    await page.locator('article.reel-card').first().getByRole('button', { name: 'Not your style' }).click();
    await expect.poll(async () => (await s.reviewer.client.from('reviews').select('verdict, reasons')).data)
      .toEqual([{ verdict: 'no', reasons: ['not_your_style'] }]);
  });

  test('feed uses vertical scroll-snap', async ({ browser }) => {
    const s = await seededSpace(1);
    const { page } = await signedInPage(browser, s.reviewer);
    await page.goto('/feed');
    await expect(page.locator('article.reel-card').first()).toBeVisible();
    const snap = await page.locator('.reel').evaluate(el => getComputedStyle(el).scrollSnapType);
    expect(snap).toMatch(/y/);
  });

  test('"Shortlist" on a card creates a dated shortlist with the item', async ({ browser }) => {
    const s = await seededSpace(1);
    const { page } = await signedInPage(browser, s.adder);
    await page.goto('/feed'); // adder default = Everything
    const card = page.locator('article.reel-card').first();
    await card.getByRole('button', { name: 'Shortlist', exact: true }).click();
    await page.getByRole('dialog', { name: 'Add to shortlist' }).getByRole('button', { name: '+ New shortlist' }).click();
    await expect(page.getByRole('status')).toHaveText(/^Added to Shortlist · /);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(card.getByRole('button', { name: 'Shortlisted' })).toBeVisible();
    await expect.poll(async () => (await s.adder.client.from('shortlist_items').select('item_id')).data)
      .toEqual([{ item_id: s.itemIds[0] }]);
  });
});

// HANDOFF "Users and screens": two users pair with a code, then Add to Home Screen + notifications.
// CONTRACTS §10 routes /, /onboarding, /pair.
import { expect, test } from '@playwright/test';
import { requireEnv } from '../helpers/supa';
import { expectNoHorizontalScroll, logUiUser } from './fixtures';

const CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

test.describe('onboarding and pairing', () => {
  test.beforeEach(() => requireEnv());

  test('a fresh visitor is sent to /onboarding', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole('button', { name: 'Start a new space' })).toBeDisabled();
    await expectNoHorizontalScroll(page);
  });

  test('she creates a space, he joins with the code, each lands on their default screen', async ({ browser }) => {
    const her = await (await browser.newContext()).newPage();
    await her.goto('/onboarding');
    await her.getByRole('textbox', { name: 'Your name' }).fill('qa_test Her');
    await her.getByRole('button', { name: 'Start a new space' }).click();
    await her.getByRole('button', { name: /Add things/ }).click();
    await expect(her).toHaveURL(/\/pair$/);
    await logUiUser(her);

    // /pair shows the code, the Add to Home Screen steps and the notification step.
    const codeBtn = her.getByRole('button', { name: 'Share pairing code' });
    await expect(codeBtn).toHaveText(CODE);
    const code = (await codeBtn.textContent())!.trim();
    await expect(her.getByText('Add to Home Screen').first()).toBeVisible();
    await expect(her.getByText(/notification/i).first()).toBeVisible();
    await expectNoHorizontalScroll(her);

    const him = await (await browser.newContext()).newPage();
    await him.goto('/onboarding');
    await him.getByRole('textbox', { name: 'Your name' }).fill('qa_test Him');
    await him.getByRole('button', { name: 'I have a code' }).click();
    await him.getByRole('textbox', { name: 'Pairing code' }).fill(code.toLowerCase());
    await him.getByRole('button', { name: 'Join' }).click();
    await expect(him).toHaveURL(/\/pair$/);
    await logUiUser(him);
    await expect(him.getByText(/paired with/i)).toBeVisible();
    await him.getByRole('button', { name: /Skip for now|Done/ }).click();
    await expect(him).toHaveURL(/\/feed$/);
    await expect(him.getByText('All caught up')).toBeVisible();

    // She sees him within the 5 s poll, then lands on /list.
    await expect(her.getByText(/paired with/i)).toBeVisible({ timeout: 15_000 });
    await her.getByRole('button', { name: /Skip for now|Done/ }).click();
    await expect(her).toHaveURL(/\/list$/);
  });

  test('a wrong code shows an error and stays on /onboarding', async ({ page }) => {
    await page.goto('/onboarding');
    await page.getByRole('textbox', { name: 'Your name' }).fill('qa_test Third');
    await page.getByRole('button', { name: 'I have a code' }).click();
    await page.getByRole('textbox', { name: 'Pairing code' }).fill('ZZZZZZ');
    await page.getByRole('button', { name: 'Join' }).click();
    await expect(page.getByText(/doesn’t match a space/)).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding$/);
    await logUiUser(page);
  });
});

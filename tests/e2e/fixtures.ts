// UI e2e helpers: sign in through the API, then hand the session to the PWA via its storage key.
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ingest } from '../helpers/ingest';
import { sampleJpeg } from '../helpers/images';
import { anonKey, logCreated, pairedSpace, supabaseUrl, skipUnlessIngestUp, type QaUser } from '../helpers/supa';
import { test } from '@playwright/test';

/** src/shared/supabase.ts uses storageKey 'verdict-auth'. */
const STORAGE_KEY = 'verdict-auth';

export async function signedInPage(browser: Browser, user: QaUser, contextOptions = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ ...contextOptions });
  await context.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, value);
  }, [STORAGE_KEY, JSON.stringify(user.session)] as const);
  return { context, page: await context.newPage() };
}

/** Paired space with `n` distinct items added by the adder. Skips when the backend isn't there. */
export async function seededSpace(n: number) {
  await skipUnlessIngestUp();
  const s = await pairedSpace();
  const ids: string[] = [];
  for (const idx of [0, 6, 17, 12, 8].slice(0, n)) {
    const r = await ingest({ jwt: s.adder.session.access_token }, [sampleJpeg(idx)]);
    expect(r.status, r.raw).toBe(200);
    ids.push(...r.body.item_ids);
  }
  return { ...s, itemIds: ids };
}

/** Viewport sanity: no sideways scroll at 390 px. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'page scrolls horizontally at 390 px').toBeLessThanOrEqual(0);
}

/** "1 Dec": the date stamp HANDOFF asks for on shortlists. */
export const shortDate = (d = new Date()) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
/** "Shortlist · 1 Dec" as HANDOFF describes it. */
export const defaultShortlistName = (d = new Date()) => `Shortlist · ${shortDate(d)}`;

/** Users created through the UI: read the user id out of the app's session and log it. */
export async function logUiUser(page: Page) {
  const sess = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('verdict-auth') ?? 'null'); } catch { return null; }
  });
  const id: string | null = sess?.user?.id ?? null;
  if (!id) return null;
  logCreated('user', id);
  const res = await fetch(`${supabaseUrl()}/rest/v1/members?select=space_id&user_id=eq.${id}`, {
    headers: { apikey: anonKey(), Authorization: `Bearer ${sess.access_token}` },
  }).catch(() => null);
  const rows = res && res.ok ? await res.json() : [];
  if (rows[0]?.space_id) logCreated('space', rows[0].space_id);
  return id;
}

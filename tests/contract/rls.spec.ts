// CONTRACTS §3: RLS isolation on items, reviews, shortlists, shortlist_items, push_subscriptions, notification_state.
import { expect, test } from '@playwright/test';
import { ingest } from '../helpers/ingest';
import { sampleJpeg } from '../helpers/images';
import { errorText, functionBootStatus, functionDeployed, pairedSpace, requireEnv, skipIfMissing, soloSpace, type QaUser } from '../helpers/supa';

let adder: QaUser, reviewer: QaUser, outsider: QaUser;
let spaceId = '', outsiderSpaceId = '';
let itemId = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  requireEnv();
  const s = await pairedSpace();
  adder = s.adder; reviewer = s.reviewer; spaceId = s.spaceId;
  const o = await soloSpace();
  outsider = o.user; outsiderSpaceId = o.spaceId;
  if (await functionDeployed('ingest') && (await functionBootStatus('ingest')).status < 500) {
    const r = await ingest({ jwt: adder.session.access_token }, [sampleJpeg(4)]);
    if (r.status === 200 && r.body?.item_ids?.[0]) itemId = r.body.item_ids[0];
  }
});

const needItem = () => test.skip(!itemId, 'no item to test with: ingest not deployed, crashing, or failed (items are service-role insert only)');

test.describe('items', () => {
  test('clients cannot insert items', async () => {
    const { error } = await adder.client.from('items').insert({ space_id: spaceId, added_by: adder.id, thumb_path: 'x/y/thumb.jpg' });
    skipIfMissing(error, 'items');
    expect(error, 'insert is service role only').not.toBeNull();
  });

  test('outsider cannot read or update another space\'s item', async () => {
    needItem();
    const sel = await outsider.client.from('items').select('id').eq('id', itemId);
    expect(sel.data ?? []).toEqual([]);
    const upd = await outsider.client.from('items').update({ status: 'dropped' }).eq('id', itemId).select('id');
    expect(upd.data ?? []).toEqual([]);
    const still = await adder.client.from('items').select('status').eq('id', itemId).single();
    expect(still.data?.status).toBe('active');
  });

  test('both members can read the item', async () => {
    needItem();
    for (const u of [adder, reviewer]) {
      const { data } = await u.client.from('items').select('id').eq('id', itemId);
      expect(data).toEqual([{ id: itemId }]);
    }
  });

  test('member may update status/link_confirmed/link_url only', async () => {
    needItem();
    const ok = await adder.client.from('items')
      .update({ link_confirmed: true, link_url: 'https://www.myntra.com/qa-rls' })
      .eq('id', itemId).select('link_confirmed, link_url');
    expect(ok.error, errorText(ok.error)).toBeNull();
    expect(ok.data).toEqual([{ link_confirmed: true, link_url: 'https://www.myntra.com/qa-rls' }]);

    for (const patch of [{ brand: 'HACKED' }, { price_inr: 1 }, { space_id: outsiderSpaceId }, { added_by: reviewer.id }]) {
      const bad = await adder.client.from('items').update(patch).eq('id', itemId).select('id');
      const after = await adder.client.from('items').select('brand, price_inr, space_id, added_by').eq('id', itemId).single();
      const key = Object.keys(patch)[0] as keyof typeof patch;
      expect(after.data, `item vanished after client update of ${key}`).not.toBeNull();
      expect(after.data?.[key], `client update of ${key} must be rejected (got error=${errorText(bad.error)})`).not.toBe((patch as any)[key]);
    }
  });

  test('status bought sets archived_at; back to active clears it', async () => {
    needItem();
    const b = await reviewer.client.from('items').update({ status: 'bought' }).eq('id', itemId).select('status, archived_at');
    expect(b.error, errorText(b.error)).toBeNull();
    expect(b.data?.[0]?.status).toBe('bought');
    expect(b.data?.[0]?.archived_at).not.toBeNull();
    const a = await reviewer.client.from('items').update({ status: 'active' }).eq('id', itemId).select('status, archived_at');
    expect(a.data?.[0]).toEqual({ status: 'active', archived_at: null });
  });

  test('clients cannot delete items', async () => {
    needItem();
    await adder.client.from('items').delete().eq('id', itemId);
    const { data } = await adder.client.from('items').select('id').eq('id', itemId);
    expect(data, 'delete is service role only').toEqual([{ id: itemId }]);
  });
});

test.describe('reviews', () => {
  test('reviewer writes own review; cannot write as partner; outsider blocked', async () => {
    needItem();
    const own = await reviewer.client.from('reviews')
      .insert({ item_id: itemId, reviewer_id: reviewer.id, verdict: 'yes', reasons: ['buy_it'], comment: 'qa' })
      .select('verdict, reasons, comment');
    skipIfMissing(own.error, 'reviews');
    expect(own.error, errorText(own.error)).toBeNull();
    expect(own.data).toEqual([{ verdict: 'yes', reasons: ['buy_it'], comment: 'qa' }]);

    const dupe = await reviewer.client.from('reviews').insert({ item_id: itemId, reviewer_id: reviewer.id, verdict: 'no' });
    expect(dupe.error, 'unique (item_id, reviewer_id)').not.toBeNull();

    const forged = await reviewer.client.from('reviews').insert({ item_id: itemId, reviewer_id: adder.id, verdict: 'no' });
    expect(forged.error, 'reviewer_id must equal auth.uid()').not.toBeNull();

    const outsiderIns = await outsider.client.from('reviews').insert({ item_id: itemId, reviewer_id: outsider.id, verdict: 'no' });
    expect(outsiderIns.error, 'outsider must not review another space\'s item').not.toBeNull();

    const outsiderSel = await outsider.client.from('reviews').select('id').eq('item_id', itemId);
    expect(outsiderSel.data ?? []).toEqual([]);

    const partnerSel = await adder.client.from('reviews').select('reviewer_id').eq('item_id', itemId);
    expect(partnerSel.data).toEqual([{ reviewer_id: reviewer.id }]);
  });

  test('partner cannot edit or delete someone else\'s review', async () => {
    needItem();
    const upd = await adder.client.from('reviews').update({ verdict: 'no' }).eq('item_id', itemId).eq('reviewer_id', reviewer.id).select('id');
    expect(upd.data ?? []).toEqual([]);
    await adder.client.from('reviews').delete().eq('item_id', itemId).eq('reviewer_id', reviewer.id);
    const { data } = await reviewer.client.from('reviews').select('verdict').eq('item_id', itemId).eq('reviewer_id', reviewer.id);
    expect(data).toEqual([{ verdict: 'yes' }]);
  });

  test('reviewer can edit own review (updated_at moves)', async () => {
    needItem();
    const before = await reviewer.client.from('reviews').select('updated_at').eq('item_id', itemId).eq('reviewer_id', reviewer.id).single();
    const upd = await reviewer.client.from('reviews').update({ verdict: 'no', reasons: ['overpriced'] })
      .eq('item_id', itemId).eq('reviewer_id', reviewer.id).select('verdict, reasons, updated_at');
    expect(upd.error, errorText(upd.error)).toBeNull();
    expect(upd.data?.[0]?.verdict).toBe('no');
    expect(new Date(upd.data![0].updated_at).getTime()).toBeGreaterThan(new Date(before.data!.updated_at).getTime());
  });
});

test.describe('shortlists', () => {
  let listId = '';

  test('member creates; partner reads and renames; outsider sees nothing', async () => {
    const created = await adder.client.from('shortlists').insert({ space_id: spaceId, name: 'Shortlist · QA' }).select('id, name');
    skipIfMissing(created.error, 'shortlists');
    expect(created.error, errorText(created.error)).toBeNull();
    listId = created.data![0].id;

    const ren = await reviewer.client.from('shortlists').update({ name: 'QA renamed' }).eq('id', listId).select('name');
    expect(ren.data).toEqual([{ name: 'QA renamed' }]);

    expect((await outsider.client.from('shortlists').select('id').eq('id', listId)).data ?? []).toEqual([]);
    const oupd = await outsider.client.from('shortlists').update({ name: 'pwned' }).eq('id', listId).select('id');
    expect(oupd.data ?? []).toEqual([]);
    await outsider.client.from('shortlists').delete().eq('id', listId);
    expect((await adder.client.from('shortlists').select('name').eq('id', listId)).data).toEqual([{ name: 'QA renamed' }]);
  });

  test('outsider cannot create a shortlist in another space', async () => {
    const { error } = await outsider.client.from('shortlists').insert({ space_id: spaceId, name: 'intruder' });
    skipIfMissing(error, 'shortlists');
    expect(error).not.toBeNull();
  });

  test('shortlist_items: add, outsider blocked, deleting the list keeps the item', async () => {
    needItem();
    test.skip(!listId, 'shortlist not created');
    const add = await adder.client.from('shortlist_items').insert({ shortlist_id: listId, item_id: itemId });
    skipIfMissing(add.error, 'shortlist_items');
    expect(add.error, errorText(add.error)).toBeNull();

    const o = await outsider.client.from('shortlist_items').select('item_id').eq('shortlist_id', listId);
    expect(o.data ?? []).toEqual([]);

    const theirs = await outsider.client.from('shortlists').insert({ space_id: outsiderSpaceId, name: 'mine' }).select('id');
    const cross = await outsider.client.from('shortlist_items').insert({ shortlist_id: theirs.data![0].id, item_id: itemId });
    expect(cross.error, 'cannot add another space\'s item to your shortlist').not.toBeNull();

    const del = await adder.client.from('shortlists').delete().eq('id', listId);
    expect(del.error, errorText(del.error)).toBeNull();
    expect((await adder.client.from('items').select('id').eq('id', itemId)).data).toEqual([{ id: itemId }]);
    expect((await adder.client.from('shortlist_items').select('item_id').eq('shortlist_id', listId)).data).toEqual([]);
  });
});

test.describe('push_subscriptions and notification_state', () => {
  test('insert own subscription; cannot insert for partner', async () => {
    const endpoint = `https://web.push.apple.com/qa-${Date.now()}`;
    const own = await adder.client.from('push_subscriptions').insert({ user_id: adder.id, endpoint, p256dh: 'k', auth: 'a' });
    skipIfMissing(own.error, 'push_subscriptions');
    expect(own.error, errorText(own.error)).toBeNull();
    const forged = await adder.client.from('push_subscriptions').insert({ user_id: reviewer.id, endpoint: endpoint + '-2', p256dh: 'k', auth: 'a' });
    expect(forged.error).not.toBeNull();
    const del = await adder.client.from('push_subscriptions').delete().eq('endpoint', endpoint);
    expect(del.error, errorText(del.error)).toBeNull();
  });

  test('notification_state is not readable or writable by clients', async () => {
    const sel = await adder.client.from('notification_state').select('*');
    skipIfMissing(sel.error, 'notification_state');
    expect(sel.data ?? []).toEqual([]);
    const ins = await adder.client.from('notification_state').upsert({ space_id: spaceId, queue_cleared_pending: true });
    expect(ins.error).not.toBeNull();
  });
});

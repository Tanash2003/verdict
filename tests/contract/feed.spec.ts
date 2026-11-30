// CONTRACTS §4 get_feed and item_counts, §5 FeedFilter / FeedItem / verdict grouping.
import { expect, test } from '@playwright/test';
import { describe as show, ingest } from '../helpers/ingest';
import { sampleJpeg } from '../helpers/images';
import { errorText, pairedSpace, requireEnv, skipIfMissing, skipUnlessIngestUp, type QaUser } from '../helpers/supa';

type Row = { id: string; created_at: string; reviews: { reviewer_id: string; verdict: string }[]; shortlist_ids: string[]; store: string | null; category: string | null; status: string; duplicate_of: string | null };

test.describe.serial('get_feed and item_counts', () => {
  let adder: QaUser, reviewer: QaUser;
  let spaceId = '';
  const ids: string[] = []; // oldest first
  let dupId = '';
  let listId = '';

  const feed = async (u: QaUser, filter: object) => {
    const { data, error } = await u.client.rpc('get_feed', { p_filter: filter });
    skipIfMissing(error, 'get_feed');
    expect(error, `get_feed(${JSON.stringify(filter)}): ${errorText(error)}`).toBeNull();
    return data as Row[];
  };
  const counts = async (u: QaUser) => {
    const { data, error } = await u.client.rpc('item_counts');
    skipIfMissing(error, 'item_counts');
    expect(error, errorText(error)).toBeNull();
    expect(Array.isArray(data), 'item_counts returns one object').toBe(false);
    return data as Record<string, number>;
  };

  test.beforeAll(async () => {
    requireEnv();
    const s = await pairedSpace();
    adder = s.adder; reviewer = s.reviewer; spaceId = s.spaceId;
  });

  test('empty space: get_feed returns [] and item_counts all zero', async () => {
    expect(await feed(reviewer, { kind: 'unreviewed' })).toEqual([]);
    expect(await counts(reviewer)).toEqual({ unreviewed: 0, approved: 0, rejected: 0, pending: 0, archived: 0 });
  });

  test('seed: three distinct items and one duplicate via ingest', async () => {
    await skipUnlessIngestUp();
    // One request per image so created_at is strictly ordered. Samples from different stores.
    for (const idx of [0, 6, 17]) {
      const r = await ingest({ jwt: adder.session.access_token }, [sampleJpeg(idx)]);
      expect(r.status, show(r)).toBe(200);
      expect(r.body.added, `sample ${idx} unexpectedly deduped`).toBe(1);
      ids.push(r.body.item_ids[0]);
    }
    const d = await ingest({ jwt: adder.session.access_token }, [sampleJpeg(6)]);
    expect(d.body?.duplicates).toBe(1);
    expect(d.body?.item_ids).toEqual([]);
    const dup = await adder.client.from('items').select('id').eq('duplicate_of', ids[1]);
    dupId = dup.data?.[0]?.id ?? '';
  });

  const needSeed = () => test.skip(ids.length !== 3, 'seed step did not run (ingest not deployed)');

  test('unreviewed: oldest first, FeedItem shape, duplicates hidden', async () => {
    needSeed();
    const rows = await feed(reviewer, { kind: 'unreviewed' });
    expect(rows.map(r => r.id)).toEqual(ids);
    for (const r of rows) {
      expect(r.reviews).toEqual([]);
      expect(r.shortlist_ids).toEqual([]);
      expect(r.status).toBe('active');
      expect(r.duplicate_of).toBeNull();
    }
    expect(rows.map(r => r.id)).not.toContain(dupId);
  });

  test('all: newest first, no duplicates', async () => {
    needSeed();
    const rows = await feed(adder, { kind: 'all' });
    expect(rows.map(r => r.id)).toEqual([...ids].reverse());
  });

  test('counts before any review', async () => {
    needSeed();
    expect(await counts(reviewer)).toEqual({ unreviewed: 3, approved: 0, rejected: 0, pending: 3, archived: 0 });
  });

  test('reviews move items between unreviewed / verdict filters and counts', async () => {
    needSeed();
    const y = await reviewer.client.from('reviews').insert({ item_id: ids[0], reviewer_id: reviewer.id, verdict: 'yes', reasons: ['buy_it'] });
    expect(y.error, errorText(y.error)).toBeNull();
    const n = await reviewer.client.from('reviews').insert({ item_id: ids[1], reviewer_id: reviewer.id, verdict: 'no', reasons: ['overpriced', 'wrong_colour'], comment: 'meh' });
    expect(n.error, errorText(n.error)).toBeNull();

    expect((await feed(reviewer, { kind: 'unreviewed' })).map(r => r.id)).toEqual([ids[2]]);
    expect((await feed(adder, { kind: 'verdict', verdict: 'yes' })).map(r => r.id)).toEqual([ids[0]]);
    expect((await feed(adder, { kind: 'verdict', verdict: 'no' })).map(r => r.id)).toEqual([ids[1]]);
    expect((await feed(adder, { kind: 'verdict', verdict: 'pending' })).map(r => r.id)).toEqual([ids[2]]);

    const withReview = (await feed(adder, { kind: 'all' })).find(r => r.id === ids[1])!;
    expect(withReview.reviews).toEqual([expect.objectContaining({ reviewer_id: reviewer.id, verdict: 'no', reasons: ['overpriced', 'wrong_colour'], comment: 'meh' })]);

    expect(await counts(reviewer)).toEqual({ unreviewed: 1, approved: 1, rejected: 1, pending: 1, archived: 0 });
    const a = await counts(adder);
    expect({ approved: a.approved, rejected: a.rejected, pending: a.pending }, 'verdict grouping uses the reviewer-role member\'s review for everyone')
      .toEqual({ approved: 1, rejected: 1, pending: 1 });
  });

  test('a review from the adder does not count as a verdict', async () => {
    needSeed();
    const r = await adder.client.from('reviews').insert({ item_id: ids[2], reviewer_id: adder.id, verdict: 'yes' });
    expect(r.error, errorText(r.error)).toBeNull();
    expect((await feed(adder, { kind: 'verdict', verdict: 'pending' })).map(x => x.id)).toEqual([ids[2]]);
    expect((await feed(reviewer, { kind: 'unreviewed' })).map(x => x.id), 'unreviewed is relative to the caller').toEqual([ids[2]]);
    expect((await feed(adder, { kind: 'unreviewed' })), 'v1.1: unreviewed never includes the viewer\'s own items').toEqual([]);
    expect((await counts(adder)).unreviewed).toBe(0);
  });

  test('shortlist filter and shortlist_ids', async () => {
    needSeed();
    const l = await adder.client.from('shortlists').insert({ space_id: spaceId, name: 'Shortlist · QA' }).select('id');
    expect(l.error, errorText(l.error)).toBeNull();
    listId = l.data![0].id;
    await adder.client.from('shortlist_items').insert([{ shortlist_id: listId, item_id: ids[0] }, { shortlist_id: listId, item_id: ids[2] }]);
    const rows = await feed(reviewer, { kind: 'shortlist', shortlistId: listId });
    expect(rows.map(r => r.id).sort()).toEqual([ids[0], ids[2]].sort());
    for (const r of rows) expect(r.shortlist_ids).toContain(listId);
  });

  test('store and category filters return only matching rows', async () => {
    needSeed();
    for (const f of [{ kind: 'store', store: 'myntra' }, { kind: 'category', category: 'dresses' }] as const) {
      const rows = await feed(adder, f);
      const key = f.kind as 'store' | 'category';
      for (const r of rows) expect(r[key]).toBe((f as any)[key]);
    }
  });

  test('archive: bought/dropped leave active views and appear in archive', async () => {
    needSeed();
    await adder.client.from('items').update({ status: 'dropped' }).eq('id', ids[1]);
    await adder.client.from('items').update({ status: 'bought' }).eq('id', ids[0]);
    expect((await feed(adder, { kind: 'all' })).map(r => r.id)).toEqual([ids[2]]);
    expect((await feed(adder, { kind: 'shortlist', shortlistId: listId })).map(r => r.id)).toEqual([ids[2]]);
    expect((await feed(adder, { kind: 'archive' })).map(r => r.id).sort()).toEqual([ids[0], ids[1]].sort());
    const c = await counts(reviewer);
    expect(c.archived).toBe(2);
    expect(c.unreviewed).toBe(1);
    expect(c.approved + c.rejected + c.pending, 'v1.1: counts cover active items only').toBe(1);
  });
});

// CONTRACTS §8.1 ingest: request/response shape, error codes, item row, storage paths (§7), storage RLS (§3).
import { expect, test } from '@playwright/test';
import { describe as show, ingest } from '../helpers/ingest';
import { gifImage, oversizeJpeg, sampleJpeg } from '../helpers/images';
import { errorText, functionBootStatus, functionDeployed, pairedSpace, requireEnv, soloSpace, UUID, type QaUser } from '../helpers/supa';

let adder: QaUser, reviewer: QaUser, outsider: QaUser;
let spaceId = '';
let firstItemId = '';
let boot = { status: 0, body: '' };

test.beforeAll(async () => {
  requireEnv();
  test.skip(!(await functionDeployed('ingest')), 'ingest function not deployed yet');
  boot = await functionBootStatus('ingest');
  if (boot.status >= 500) return; // reported once by the 'boots' test; saves anonymous sign-ins
  const s = await pairedSpace();
  adder = s.adder; reviewer = s.reviewer; spaceId = s.spaceId;
  outsider = (await soloSpace()).user;
});

test('ingest boots and answers the CORS preflight', async () => {
  expect(boot.status, `OPTIONS /functions/v1/ingest -> HTTP ${boot.status}: ${boot.body}`).toBe(204);
});

test.beforeEach(({}, info) => {
  if (info.title.startsWith('ingest boots')) return;
  test.skip(boot.status >= 500, `ingest worker crashes on boot (HTTP ${boot.status}); see 'ingest boots' test`);
});

// Independent checks: one failure doesn't stop the rest.
test.describe('ingest errors', () => {

  test('401 unauthorized with no auth', async () => {
    const r = await ingest({ none: true }, [sampleJpeg(1, 300)]);
    expect(r.status, show(r)).toBe(401);
    expect(r.body?.error, 'body must be { error: "unauthorized" }, not a gateway error').toBe('unauthorized');
  });

  test('401 unauthorized with a malformed upload token', async () => {
    const r = await ingest({ uploadToken: 'vt_' + 'x'.repeat(32) }, [sampleJpeg(1, 300)]);
    expect(r.status, show(r)).toBe(401);
    expect(r.body?.error).toBe('unauthorized');
  });

  test('400 no_image when the image field is missing', async () => {
    const r = await ingest({ jwt: adder.session.access_token }, [], { url: 'https://www.myntra.com/x' });
    expect(r.status, show(r)).toBe(400);
    expect(r.body?.error).toBe('no_image');
  });

  test('400 too_many_images for 21 images', async () => {
    const img = sampleJpeg(1, 120);
    const r = await ingest({ jwt: adder.session.access_token }, Array.from({ length: 21 }, (_, i) => ({ ...img, name: `n${i}.jpg` })));
    expect(r.status, show(r)).toBe(400);
    expect(r.body?.error).toBe('too_many_images');
  });

  test('413 image_too_large over 8 MB', async () => {
    const r = await ingest({ jwt: adder.session.access_token }, [oversizeJpeg()]);
    expect(r.status, show(r)).toBe(413);
    expect(r.body?.error).toBe('image_too_large');
  });

  test('415 unsupported_type for a GIF', async () => {
    const r = await ingest({ jwt: adder.session.access_token }, [gifImage()]);
    expect(r.status, show(r)).toBe(415);
    expect(r.body?.error).toBe('unsupported_type');
  });

});

// Dependent happy path.
test.describe.serial('ingest happy path', () => {
  test('200 with a user JWT: { added, duplicates, item_ids }, text URL becomes link_url', async () => {
    const r = await ingest({ jwt: adder.session.access_token }, [sampleJpeg(0)], {
      text: 'look at this https://www.amazon.in/dp/B0QATEST01 so cute',
    });
    expect(r.status, show(r)).toBe(200);
    expect(r.body).toEqual({ added: 1, duplicates: 0, item_ids: [expect.stringMatching(UUID)], message: expect.any(String) });
    expect(r.body.message).toBe('1 added');
    firstItemId = r.body.item_ids[0];

    const { data, error } = await adder.client.from('items').select('*').eq('id', firstItemId).single();
    expect(error, errorText(error)).toBeNull();
    expect(data.space_id).toBe(spaceId);
    expect(data.added_by).toBe(adder.id);
    expect(data.status).toBe('active');
    expect(data.duplicate_of).toBeNull();
    expect(data.dedupe_status).toBe('done');
    expect(data.shared_text).toContain('so cute');
    expect(data.link_url).toBe('https://www.amazon.in/dp/B0QATEST01');
    expect(data.phash).toMatch(/^[0-9a-f]{16}$/);
    expect(data.image_path).toMatch(new RegExp(`^${spaceId}/${firstItemId}/full\\.(jpg|webp)$`));
    expect(data.thumb_path).toBe(`${spaceId}/${firstItemId}/thumb.jpg`);
  });

  test('explicit url field wins over a URL in text', async () => {
    const r = await ingest({ jwt: adder.session.access_token }, [sampleJpeg(10)], {
      url: 'https://www.myntra.com/qa-explicit',
      text: 'https://example.com/ignored',
    });
    expect(r.status, show(r)).toBe(200);
    test.skip(r.body.added !== 1, `sample 10 deduped against sample 0 (${JSON.stringify(r.body)}); pick another sample`);
    const { data } = await adder.client.from('items').select('link_url').eq('id', r.body.item_ids[0]).single();
    expect(data?.link_url).toBe('https://www.myntra.com/qa-explicit');
  });

  test('re-sending the same screenshot is a duplicate, hidden from the feed', async () => {
    test.skip(!firstItemId, 'first upload did not succeed');
    const r = await ingest({ jwt: adder.session.access_token }, [sampleJpeg(0)]);
    expect(r.status, show(r)).toBe(200);
    expect(r.body.added).toBe(0);
    expect(r.body.duplicates).toBe(1);
    expect(r.body.item_ids, 'v1.1: item_ids lists non-duplicates only').toEqual([]);
    expect(r.body.message).toBe('0 added, 1 already saved');
    const dup = await adder.client.from('items').select('id, duplicate_of').eq('duplicate_of', firstItemId);
    expect(dup.data?.length).toBe(1);
  });

  test('stored thumbnail is readable by members and not by outsiders', async () => {
    test.skip(!firstItemId, 'first upload did not succeed');
    const path = `${spaceId}/${firstItemId}/thumb.jpg`;
    for (const u of [adder, reviewer]) {
      const { data, error } = await u.client.storage.from('items').createSignedUrls([path], 3600);
      expect(error, error?.message).toBeNull();
      expect(data?.[0]?.error ?? null).toBeNull();
      const res = await fetch(data![0].signedUrl!);
      expect(res.status).toBe(200);
      const bytes = Buffer.from(await res.arrayBuffer());
      expect(bytes.subarray(0, 2).toString('hex'), 'thumb.jpg must be a JPEG').toBe('ffd8');
      expect(bytes.length, 'thumbnail target ~20 KB').toBeLessThan(80_000);
    }
    const { data } = await outsider.client.storage.from('items').createSignedUrls([path], 3600);
    const leaked = !!data?.[0]?.signedUrl && (await fetch(data[0].signedUrl)).status === 200;
    expect(leaked, 'outsider must not read another space\'s objects').toBe(false);
  });

  test('clients cannot write to the items bucket', async () => {
    const { error } = await adder.client.storage.from('items').upload(`${spaceId}/qa/evil.jpg`, sampleJpeg(1, 120).buffer, { contentType: 'image/jpeg' });
    expect(error, 'storage writes are service role only').not.toBeNull();
  });

  test('200 with the Shortcut upload token, batch of 2, applies url to both', async () => {
    const tok = await adder.client.rpc('rotate_upload_token');
    test.skip(!!tok.error, `rotate_upload_token unavailable: ${errorText(tok.error)}`);
    const r = await ingest({ uploadToken: tok.data.token }, [sampleJpeg(5), sampleJpeg(15)], { url: 'https://www.nykaa.com/qa-batch' });
    expect(r.status, show(r)).toBe(200);
    expect(r.body.added + r.body.duplicates).toBe(2);
    expect(r.body.item_ids.length).toBe(r.body.added);
    const ids: string[] = r.body.item_ids;
    const { data } = await adder.client.from('items').select('link_url, added_by').in('id', ids);
    for (const row of data ?? []) {
      expect(row.link_url).toBe('https://www.nykaa.com/qa-batch');
      expect(row.added_by).toBe(adder.id);
    }
  });
});

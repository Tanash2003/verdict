// CONTRACTS §4 rotate_upload_token, §8.1 x-upload-token auth.
import { expect, test } from '@playwright/test';
import { describe as show, ingest } from '../helpers/ingest';
import { sampleJpeg } from '../helpers/images';
import { anonUser, errorText, requireEnv, skipIfMissing, skipUnlessIngestUp, skipUnlessRpc, soloSpace, UPLOAD_TOKEN } from '../helpers/supa';

test.describe('rotate_upload_token', () => {
  test.beforeEach(() => requireEnv());

  test('returns { token } as vt_ + 32 url-safe chars, new each call', async () => {
    const { user } = await soloSpace('adder');
    const first = await user.client.rpc('rotate_upload_token');
    skipIfMissing(first.error, 'rotate_upload_token');
    expect(first.error, errorText(first.error)).toBeNull();
    expect(Array.isArray(first.data)).toBe(false);
    expect(first.data.token).toMatch(UPLOAD_TOKEN);

    const second = await user.client.rpc('rotate_upload_token');
    expect(second.data.token).toMatch(UPLOAD_TOKEN);
    expect(second.data.token).not.toBe(first.data.token);
  });

  test('a user with no space cannot mint a token', async () => {
    await skipUnlessRpc('rotate_upload_token', {});
    const loner = await anonUser();
    const { data, error } = await loner.client.rpc('rotate_upload_token');
    skipIfMissing(error, 'rotate_upload_token');
    expect(error, `got ${JSON.stringify(data)}`).not.toBeNull();
  });

  test('ingest accepts the current token and rejects the rotated-out one', async () => {
    await skipUnlessIngestUp();
    const { user } = await soloSpace('adder');
    const first = await user.client.rpc('rotate_upload_token');
    skipIfMissing(first.error, 'rotate_upload_token');
    const img = sampleJpeg(1, 300);

    const ok = await ingest({ uploadToken: first.data.token }, [img]);
    expect(ok.status, show(ok)).toBe(200);

    const second = await user.client.rpc('rotate_upload_token');
    const stale = await ingest({ uploadToken: first.data.token }, [img]);
    expect(stale.status, show(stale)).toBe(401);
    expect(stale.body?.error).toBe('unauthorized');

    const fresh = await ingest({ uploadToken: second.data.token }, [img]);
    expect(fresh.status, show(fresh)).toBe(200);
  });
});

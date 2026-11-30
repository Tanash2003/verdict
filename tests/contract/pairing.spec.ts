// CONTRACTS §2 (spaces, members), §3 (members RLS), §4 (create_space, join_space).
import { expect, test } from '@playwright/test';
import { anonUser, errorText, logCreated, PAIRING_CODE, qaName, requireEnv, skipIfMissing, skipUnlessRpc, UUID, type QaUser } from '../helpers/supa';

test.describe.serial('pairing: create_space -> join_space', () => {
  let a: QaUser, b: QaUser, c: QaUser;
  let spaceId = '', code = '';

  test.beforeAll(async () => {
    requireEnv();
    await skipUnlessRpc('create_space', { p_display_name: 'probe', p_role: 'adder' });
    [a, b, c] = await Promise.all([anonUser(), anonUser(), anonUser()]);
  });

  test('create_space returns { space_id, pairing_code } as an object', async () => {
    const { data, error } = await a.client.rpc('create_space', { p_display_name: qaName('adder'), p_role: 'adder' });
    skipIfMissing(error, 'create_space');
    expect(error, errorText(error)).toBeNull();
    expect(Array.isArray(data), 'RPC should return a single object, not a set').toBe(false);
    expect(data.space_id).toMatch(UUID);
    expect(data.pairing_code).toMatch(PAIRING_CODE);
    spaceId = data.space_id;
    logCreated('space', spaceId);
    code = data.pairing_code;
  });

  test('create_space refuses a caller who is already a member', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const { error } = await a.client.rpc('create_space', { p_display_name: 'again', p_role: 'adder' });
    expect(errorText(error), 'second create_space by the same user').toContain('already_member');
  });

  test('join_space is case-insensitive and assigns the opposite role', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const { data, error } = await b.client.rpc('join_space', { p_pairing_code: code.toLowerCase(), p_display_name: qaName('reviewer') });
    skipIfMissing(error, 'join_space');
    expect(error, errorText(error)).toBeNull();
    expect(Array.isArray(data)).toBe(false);
    expect(data).toEqual({ space_id: spaceId, role: 'reviewer' });
  });

  test('join_space from a user already in a space gets already_member', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const { error } = await a.client.rpc('join_space', { p_pairing_code: code, p_display_name: 'again' });
    expect(errorText(error)).toContain('already_member');
  });

  test('join_space: third user gets space_full', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const { error } = await c.client.rpc('join_space', { p_pairing_code: code, p_display_name: qaName('third') });
    expect(error).not.toBeNull();
    expect(errorText(error)).toContain('space_full');
  });

  test('join_space: unknown code gets bad_code', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const bogus = code === 'ZZZZZZ' ? 'YYYYYY' : 'ZZZZZZ';
    const { error } = await c.client.rpc('join_space', { p_pairing_code: bogus, p_display_name: qaName('third') });
    expect(error).not.toBeNull();
    expect(errorText(error)).toContain('bad_code');
  });

  test('both members see the space and each other; the third user sees nothing', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    for (const u of [a, b]) {
      const s = await u.client.from('spaces').select('id, pairing_code');
      skipIfMissing(s.error, 'spaces');
      expect(s.error, errorText(s.error)).toBeNull();
      expect(s.data).toEqual([{ id: spaceId, pairing_code: code }]);
      const m = await u.client.from('members').select('user_id, space_id, display_name, role');
      expect(m.error, errorText(m.error)).toBeNull();
      expect(m.data!.map(r => r.role).sort()).toEqual(['adder', 'reviewer']);
      expect(new Set(m.data!.map(r => r.user_id))).toEqual(new Set([a.id, b.id]));
    }
    const s = await c.client.from('spaces').select('id').eq('id', spaceId);
    expect(s.data ?? []).toEqual([]);
    const m = await c.client.from('members').select('user_id').eq('space_id', spaceId);
    expect(m.data ?? []).toEqual([]);
  });

  test('members.upload_token_hash is not selectable by clients', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const { data, error } = await a.client.from('members').select('upload_token_hash');
    const leaked = !error && (data ?? []).some(r => 'upload_token_hash' in r);
    expect(leaked, 'upload_token_hash must be excluded via column grant or view').toBe(false);
  });

  test('members: can rename self, cannot rename the partner', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const own = await a.client.from('members').update({ display_name: 'qa-renamed' }).eq('user_id', a.id).select('display_name');
    expect(own.error, errorText(own.error)).toBeNull();
    expect(own.data).toEqual([{ display_name: 'qa-renamed' }]);

    const other = await a.client.from('members').update({ display_name: 'hijack' }).eq('user_id', b.id).select('display_name');
    expect(other.data ?? []).toEqual([]);
    const check = await b.client.from('members').select('display_name').eq('user_id', b.id).single();
    expect(check.data?.display_name).not.toBe('hijack');

    const role = await a.client.from('members').update({ role: 'reviewer' }).eq('user_id', a.id).select('role');
    const changed = !role.error && (role.data ?? []).some(r => r.role === 'reviewer');
    expect(changed, 'clients may update only display_name on members').toBe(false);
  });

  test('a lone user can create their own space and still cannot see the first one', async () => {
    test.skip(!spaceId, 'create_space did not succeed');
    const own = await c.client.rpc('create_space', { p_display_name: qaName('outsider'), p_role: 'adder' });
    expect(own.error, errorText(own.error)).toBeNull();
    logCreated('space', own.data.space_id);
    const s = await c.client.from('spaces').select('id');
    expect(s.data!.map(r => r.id)).toEqual([own.data.space_id]);
  });
});

// Removes everything the suite created on the hosted project: anonymous users tagged
// user_metadata.qa_test, their spaces (cascades members/items/reviews/shortlists) and their storage objects.
// Clients can't delete spaces, items or auth users (CONTRACTS §3), so this needs the service role key.
// Set SUPABASE_SERVICE_ROLE_KEY in your shell (never in a VITE_ var) to enable it; otherwise it only warns.
import { createClient } from '@supabase/supabase-js';
import { supabaseUrl } from './helpers/supa';

export default async function globalTeardown() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl()) return;
  if (!key) {
    console.warn('[qa teardown] SUPABASE_SERVICE_ROLE_KEY not set: QA users/spaces (display_name qa-*) were left on the project. See tests/README.md.');
    return;
  }
  const admin = createClient(supabaseUrl(), key, { auth: { persistSession: false, autoRefreshToken: false } });

  const userIds: string[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    userIds.push(...data.users.filter(u => u.user_metadata?.qa_test === true).map(u => u.id));
    if (data.users.length < 1000) break;
  }
  if (!userIds.length) return;

  const { data: members } = await admin.from('members').select('space_id').in('user_id', userIds);
  const spaceIds = [...new Set((members ?? []).map(m => m.space_id as string))];

  for (const spaceId of spaceIds) {
    const { data: items } = await admin.storage.from('items').list(spaceId, { limit: 1000 });
    const paths: string[] = [];
    for (const dir of items ?? []) {
      const { data: files } = await admin.storage.from('items').list(`${spaceId}/${dir.name}`, { limit: 100 });
      paths.push(...(files ?? []).map(f => `${spaceId}/${dir.name}/${f.name}`));
    }
    if (paths.length) await admin.storage.from('items').remove(paths);
  }
  if (spaceIds.length) await admin.from('spaces').delete().in('id', spaceIds);
  for (const id of userIds) await admin.auth.admin.deleteUser(id);
  console.log(`[qa teardown] removed ${spaceIds.length} spaces and ${userIds.length} QA users`);
}

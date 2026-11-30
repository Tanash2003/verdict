// cleanup (CONTRACTS.md §8.5). Internal: pg_cron daily 03:00 IST, service-role bearer only.
// Deletes full.* and clean.jpg for items archived more than 30 days ago, then nulls
// image_path and clean_image_path. Thumbnails and metadata stay.
import type { CleanupResponse } from '../_shared/types.ts';
import { adminClient, isServiceRole, json } from '../_shared/internal.ts';

const BATCH = 100;
const MAX_BATCHES = 50;

Deno.serve(async (req) => {
  if (!isServiceRole(req)) return json({ error: 'unauthorized' }, 401);

  try {
    const db = adminClient();
    const cutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    let cleaned = 0;

    for (let b = 0; b < MAX_BATCHES; b++) {
      const { data: items, error } = await db
        .from('items')
        .select('id, image_path, clean_image_path')
        .lt('archived_at', cutoff)
        .not('image_path', 'is', null)
        .order('archived_at', { ascending: true })
        .limit(BATCH);
      if (error) throw error;
      if (!items || items.length === 0) break;

      const paths = items.flatMap((i) => [i.image_path, i.clean_image_path].filter((p): p is string => !!p));
      // Missing objects are not an error for remove(); only a failed request is.
      const { error: rmErr } = await db.storage.from('items').remove(paths);
      if (rmErr) throw rmErr;

      const ids = items.map((i) => i.id);
      const { error: updErr } = await db
        .from('items')
        .update({ image_path: null, clean_image_path: null })
        .in('id', ids);
      if (updErr) throw updErr;

      cleaned += ids.length;
      if (items.length < BATCH) break;
    }

    const res: CleanupResponse = { cleaned };
    return json(res);
  } catch (e) {
    console.error('cleanup failed:', (e as Error).message);
    return json({ error: 'internal', message: (e as Error).message }, 500);
  }
});

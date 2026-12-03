// notify (CONTRACTS.md §8.4). Internal: pg_cron every 2 minutes, service-role bearer only.
// The batching rules live in SQL (public.claim_notifications) so claiming is atomic;
// this function only delivers the pushes and prunes dead subscriptions.
import type { PushPayload } from '../_shared/types.ts';
import { adminClient, isServiceRole, json } from '../_shared/internal.ts';
import { loadVapid, sendPush } from './webpush.ts';

// CONTRACTS v1.3: url may also be `/item/{uuid}` (shared PushPayload type not widened yet).
type Payload = Omit<PushPayload, 'url'> & { url: string };

interface Due {
  recipient: string;
  title: string;
  body: string;
  url: string;
}

Deno.serve(async (req) => {
  if (!isServiceRole(req)) return json({ error: 'unauthorized' }, 401);

  try {
    const db = adminClient();
    const { data: due, error } = await db.rpc('claim_notifications');
    if (error) throw error;
    const rows = (due ?? []) as Due[];
    if (rows.length === 0) return json({ sent: 0, failed: 0, removed: 0 });

    const vapid = await loadVapid(
      Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
      Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
      Deno.env.get('VAPID_SUBJECT') ?? 'https://verdict.vercel.app',
    );

    const recipients = [...new Set(rows.map((r) => r.recipient))];
    const { data: subs, error: subErr } = await db
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth')
      .in('user_id', recipients);
    if (subErr) throw subErr;

    let sent = 0;
    let failed = 0;
    const gone: string[] = [];

    await Promise.all(
      rows.flatMap((row) => {
        const payload: Payload = { title: row.title, body: row.body, url: row.url };
        return (subs ?? [])
          .filter((s) => s.user_id === row.recipient)
          .map(async (s) => {
            try {
              const status = await sendPush(s, payload, vapid);
              if (status >= 200 && status < 300) sent++;
              else {
                failed++;
                if (status === 404 || status === 410) gone.push(s.id);
                else console.error(`push ${status} for subscription ${s.id} (${new URL(s.endpoint).host})`);
              }
            } catch (e) {
              failed++;
              console.error(`push error for subscription ${s.id}:`, (e as Error).message);
            }
          });
      }),
    );

    if (gone.length) {
      const { error: delErr } = await db.from('push_subscriptions').delete().in('id', gone);
      if (delErr) console.error('failed to remove gone subscriptions:', delErr.message);
    }

    const unreached = recipients.filter((u) => !(subs ?? []).some((s) => s.user_id === u)).length;
    console.log(`notify: due=${rows.length} sent=${sent} failed=${failed} removed=${gone.length} recipients_without_subscription=${unreached}`);
    return json({ sent, failed, removed: gone.length });
  } catch (e) {
    console.error('notify failed:', (e as Error).message);
    return json({ error: 'internal', message: (e as Error).message }, 500);
  }
});

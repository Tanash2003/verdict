-- Notifications + scheduled jobs (CONTRACTS.md §8.4–§8.6, v1).

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- claim_notifications(): used only by the `notify` Edge Function (service role).
-- Atomically claims what is due and returns one row per push to send.
--  * New items: per (space, adder) with unnotified non-duplicate items whose newest is
--    older than 10 minutes -> mark notified_at, tell the reviewer.
--  * Queue cleared: flag set and older than 10 minutes -> clear the flag; if the reviewer
--    still has 0 unreviewed, tell the adder.
-- ---------------------------------------------------------------------------
create function public.claim_notifications()
returns table (recipient uuid, title text, body text, url text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  v_n int;
  v_reviewer public.members;
  v_adder public.members;
begin
  for r in
    select i.space_id, i.added_by, a.display_name, max(i.created_at) as newest
    from public.items i
    join public.members a on a.user_id = i.added_by and a.role = 'adder'
    where i.notified_at is null and i.duplicate_of is null
    group by i.space_id, i.added_by, a.display_name
    having max(i.created_at) < now() - interval '10 minutes'
  loop
    with claimed as (
      update public.items
         set notified_at = now()
       where space_id = r.space_id
         and added_by = r.added_by
         and notified_at is null
         and duplicate_of is null
         and created_at <= r.newest
      returning 1
    )
    select count(*) into v_n from claimed;

    if v_n > 0 then
      return query
        select m.user_id, 'Verdict'::text,
               case when v_n = 1 then '1 new item from ' || r.display_name
                    else v_n || ' new items from ' || r.display_name end,
               '/feed'::text
        from public.members m
        where m.space_id = r.space_id and m.role = 'reviewer';
    end if;
  end loop;

  for r in
    select ns.space_id
    from public.notification_state ns
    where ns.queue_cleared_pending
      and ns.queue_cleared_at < now() - interval '10 minutes'
    for update skip locked
  loop
    update public.notification_state set queue_cleared_pending = false where space_id = r.space_id;

    select * into v_reviewer from public.members where space_id = r.space_id and role = 'reviewer' limit 1;
    select * into v_adder    from public.members where space_id = r.space_id and role = 'adder'    limit 1;

    if v_reviewer.user_id is not null and v_adder.user_id is not null
       and private.unreviewed_count(v_reviewer.user_id) = 0 then
      return query select v_adder.user_id, 'Verdict'::text,
                          v_reviewer.display_name || ' reviewed everything', '/list'::text;
    end if;
  end loop;
end;
$$;
revoke all on function public.claim_notifications() from public, anon, authenticated;
grant execute on function public.claim_notifications() to service_role;

-- ---------------------------------------------------------------------------
-- Cron -> Edge Function calls. URL and service role key come from Supabase Vault
-- (secrets 'project_url' and 'service_role_key', inserted out of band, never in git).
-- If either is missing (e.g. local dev without them) the call is skipped.
-- ---------------------------------------------------------------------------
create function private.invoke_edge_function(p_name text, p_body jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or v_key is null then
    raise notice 'invoke_edge_function(%): vault secrets project_url/service_role_key missing, skipped', p_name;
    return null;
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/' || p_name,
    body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    timeout_milliseconds := 60000
  );
end;
$$;
revoke all on function private.invoke_edge_function(text, jsonb) from public, anon, authenticated;

select cron.schedule('extract-sweep', '*/5 * * * *', $$select private.invoke_edge_function('extract', '{"sweep":true}'::jsonb)$$);
select cron.schedule('link-sweep',    '*/5 * * * *', $$select private.invoke_edge_function('link', '{"sweep":true}'::jsonb)$$);
select cron.schedule('notify',        '*/2 * * * *', $$select private.invoke_edge_function('notify')$$);
select cron.schedule('cleanup',       '30 21 * * *', $$select private.invoke_edge_function('cleanup')$$);

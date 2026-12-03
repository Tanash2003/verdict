-- v1.7 (CONTRACTS changelog): shorter notification waits. The notify cron still runs every
-- 2 minutes, so pushes now arrive within about 1-3 minutes (items) or 0-2 minutes (comments).
-- Only the quiet windows in claim_notifications change; everything else is as in v1.3.

create or replace function public.claim_notifications()
returns table (recipient uuid, title text, body text, url text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
  v_n int;
  v_items int;
  v_item uuid;
  v_body text;
  v_reviewer public.members;
  v_adder public.members;
begin
  -- New items from the adder (1-minute quiet window, so one multi-pick upload is one push) -> reviewer.
  for r in
    select i.space_id, i.added_by, a.display_name, max(i.created_at) as newest
    from public.items i
    join public.members a on a.user_id = i.added_by and a.role = 'adder'
    where i.notified_at is null and i.duplicate_of is null
    group by i.space_id, i.added_by, a.display_name
    having max(i.created_at) < now() - interval '1 minute'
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

  -- Comments (no quiet window: sent on the next run) -> the other member.
  for r in
    select c.space_id, c.author_id, a.display_name, max(c.created_at) as newest
    from public.comments c
    join public.members a on a.user_id = c.author_id
    where c.notified_at is null
    group by c.space_id, c.author_id, a.display_name

  loop
    with claimed as (
      update public.comments
         set notified_at = now()
       where space_id = r.space_id
         and author_id = r.author_id
         and notified_at is null
         and created_at <= r.newest
      returning item_id, body, created_at
    )
    select count(*), count(distinct item_id), min(item_id::text)::uuid,
           (array_agg(left(btrim(body), 80) order by created_at desc))[1]
      into v_n, v_items, v_item, v_body
    from claimed;

    if v_n > 0 then
      return query
        select m.user_id, 'Verdict'::text,
               case when v_n = 1 then r.display_name || ': ' || v_body
                    else v_n || ' new comments from ' || r.display_name end,
               case when v_items = 1 then '/item/' || v_item::text else '/feed' end
        from public.members m
        where m.space_id = r.space_id and m.user_id <> r.author_id;
    end if;
  end loop;

  -- Queue cleared (1-minute quiet window, in case the last verdict is changed) -> adder.
  for r in
    select ns.space_id
    from public.notification_state ns
    where ns.queue_cleared_pending
      and ns.queue_cleared_at < now() - interval '1 minute'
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

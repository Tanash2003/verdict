-- CONTRACTS v1.3: comment threads, comment notifications, save_push_subscription.

-- ---------------------------------------------------------------------------
-- comments
-- ---------------------------------------------------------------------------
create table public.comments (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.items(id) on delete cascade,
  space_id     uuid not null default public.my_space_id() references public.spaces(id) on delete cascade,
  author_id    uuid not null default auth.uid() references public.members(user_id) on delete cascade,
  body         text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at   timestamptz not null default now(),
  notified_at  timestamptz
);
create index comments_item_created_idx on public.comments (item_id, created_at);
create index comments_unnotified_idx on public.comments (space_id) where notified_at is null;
create index comments_author_id_idx on public.comments (author_id);

alter table public.comments enable row level security;
revoke all on public.comments from anon, authenticated;
grant select, delete on public.comments to authenticated;
grant insert (item_id, space_id, author_id, body) on public.comments to authenticated;

create policy comments_select on public.comments for select to authenticated
  using (space_id = (select public.my_space_id()));
create policy comments_insert on public.comments for insert to authenticated
  with check (author_id = (select auth.uid())
              and space_id = (select public.my_space_id())
              and exists (select 1 from public.items i
                          where i.id = item_id and i.space_id = (select public.my_space_id())));
create policy comments_delete on public.comments for delete to authenticated
  using (author_id = (select auth.uid()));

-- Move existing review comments into threads (already "notified"). reviews.comment is left
-- in place but deprecated: clients stop reading and writing it.
insert into public.comments (item_id, space_id, author_id, body, created_at, notified_at)
select r.item_id, i.space_id, r.reviewer_id, left(btrim(r.comment), 1000), r.updated_at, now()
from public.reviews r
join public.items i on i.id = r.item_id
where btrim(coalesce(r.comment, '')) <> '';

-- ---------------------------------------------------------------------------
-- get_feed: v1.2 behaviour plus comment_count and last_comment_at (return type changes).
-- ---------------------------------------------------------------------------
drop function public.get_feed(jsonb);

create function public.get_feed(p_filter jsonb default '{"kind":"unreviewed"}'::jsonb)
returns table (
  id                     uuid,
  space_id               uuid,
  added_by               uuid,
  image_path             text,
  thumb_path             text,
  clean_image_path       text,
  phash                  text,
  duplicate_of           uuid,
  shared_text            text,
  link_url               text,
  link_suggested         text,
  link_confirmed         boolean,
  store                  text,
  brand                  text,
  product_name           text,
  price_inr              integer,
  category               public.item_category,
  extraction_confidence  real,
  extraction_raw         jsonb,
  dedupe_status          public.step_status,
  extraction_status      public.step_status,
  link_status            public.step_status,
  og_status              public.step_status,
  step_attempts          integer,
  last_error             text,
  status                 public.item_status,
  archived_at            timestamptz,
  notified_at            timestamptz,
  created_at             timestamptz,
  updated_at             timestamptz,
  reviews                jsonb,
  shortlist_ids          uuid[],
  comment_count          integer,
  last_comment_at        timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid       uuid := auth.uid();
  v_space     uuid := public.my_space_id();
  v_role      public.member_role;
  v_kind      text := coalesce(p_filter->>'kind', 'unreviewed');
  v_shortlist uuid;
  v_store     text;
  v_category  text;
  v_verdict   text;
begin
  if v_space is null then
    raise exception 'not_a_member';
  end if;
  select m.role into v_role from public.members m where m.user_id = v_uid;

  if v_kind = 'shortlist' then
    begin
      v_shortlist := (p_filter->>'shortlistId')::uuid;
    exception when invalid_text_representation then
      raise exception 'bad_filter';
    end;
    if v_shortlist is null then raise exception 'bad_filter'; end if;
  elsif v_kind = 'store' then
    v_store := p_filter->>'store';
    if v_store is null then raise exception 'bad_filter'; end if;
  elsif v_kind = 'category' then
    v_category := p_filter->>'category';
    if v_category is null then raise exception 'bad_filter'; end if;
  elsif v_kind = 'verdict' then
    v_verdict := p_filter->>'verdict';
    if v_verdict is null or v_verdict not in ('yes', 'no', 'pending') then
      raise exception 'bad_filter';
    end if;
  elsif v_kind not in ('unreviewed', 'all', 'archive') then
    raise exception 'bad_filter';
  end if;

  return query
  select
    i.id, i.space_id, i.added_by, i.image_path, i.thumb_path, i.clean_image_path, i.phash,
    i.duplicate_of, i.shared_text, i.link_url, i.link_suggested, i.link_confirmed, i.store,
    i.brand, i.product_name, i.price_inr, i.category, i.extraction_confidence, i.extraction_raw,
    i.dedupe_status, i.extraction_status, i.link_status, i.og_status, i.step_attempts,
    i.last_error, i.status, i.archived_at, i.notified_at, i.created_at, i.updated_at,
    coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at)
              from public.reviews r where r.item_id = i.id), '[]'::jsonb),
    coalesce((select array_agg(si.shortlist_id order by si.added_at)
              from public.shortlist_items si where si.item_id = i.id), '{}'::uuid[]),
    coalesce(cm.n, 0),
    cm.last_at
  from public.items i
  left join lateral (
    select r.verdict::text as v
    from public.reviews r
    join public.members m on m.user_id = r.reviewer_id
    where r.item_id = i.id and m.role = 'reviewer'
    limit 1
  ) rv on true
  left join lateral (
    select count(*)::int as n, max(c.created_at) as last_at
    from public.comments c where c.item_id = i.id
  ) cm on true
  where i.space_id = v_space
    and i.duplicate_of is null
    and (case when v_kind = 'archive' then i.status <> 'active' else i.status = 'active' end)
    and (case v_kind
           when 'unreviewed' then
             (i.added_by <> v_uid or v_role = 'reviewer')
             and not exists (select 1 from public.reviews r
                             where r.item_id = i.id and r.reviewer_id = v_uid)
           when 'shortlist' then
             exists (select 1 from public.shortlist_items si
                     where si.item_id = i.id and si.shortlist_id = v_shortlist)
           when 'store'    then i.store = v_store
           when 'category' then i.category::text = v_category
           when 'verdict'  then
             case v_verdict when 'pending' then rv.v is null else rv.v = v_verdict end
           else true
         end)
  order by
    case when v_kind = 'unreviewed' then i.created_at end asc,
    case when v_kind = 'archive' then i.archived_at end desc nulls last,
    i.created_at desc;
end;
$$;
revoke all on function public.get_feed(jsonb) from public, anon;
grant execute on function public.get_feed(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- save_push_subscription: upsert on endpoint, always owned by the caller.
-- Fixes devices whose row stayed attached to an old (reinstalled) anonymous user.
-- ---------------------------------------------------------------------------
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not exists (select 1 from public.members where user_id = v_uid) then
    raise exception 'not_a_member';
  end if;
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'bad_subscription';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        created_at = now();
end;
$$;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- claim_notifications: v1 rules plus comment batches (2-minute quiet window).
-- ---------------------------------------------------------------------------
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
  -- New items from the adder (10-minute quiet window) -> reviewer.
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

  -- Comments (2-minute quiet window per author) -> the other member.
  for r in
    select c.space_id, c.author_id, a.display_name, max(c.created_at) as newest
    from public.comments c
    join public.members a on a.user_id = c.author_id
    where c.notified_at is null
    group by c.space_id, c.author_id, a.display_name
    having max(c.created_at) < now() - interval '2 minutes'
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

  -- Queue cleared (10-minute quiet window) -> adder.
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

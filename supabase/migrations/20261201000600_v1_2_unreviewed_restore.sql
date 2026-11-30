-- CONTRACTS v1.2: reviewer's own adds count as unreviewed; clearing a verdict; restore_item.

-- ---------------------------------------------------------------------------
-- "Unreviewed" for p_user: active, non-duplicate items in their space with no review by them,
-- excluding their own adds unless their role is 'reviewer'.
-- ---------------------------------------------------------------------------
create or replace function private.unreviewed_count(p_user uuid) returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.items i
  join public.members me on me.user_id = p_user and me.space_id = i.space_id
  where i.status = 'active'
    and i.duplicate_of is null
    and (i.added_by <> p_user or me.role = 'reviewer')
    and not exists (
      select 1 from public.reviews r where r.item_id = i.id and r.reviewer_id = p_user
    );
$$;

-- If the space's reviewer has unreviewed items again, drop a pending "reviewed everything" flag.
create function private.refresh_queue_flag(p_space uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reviewer uuid;
begin
  select m.user_id into v_reviewer
  from public.members m where m.space_id = p_space and m.role = 'reviewer' limit 1;
  if v_reviewer is not null and private.unreviewed_count(v_reviewer) > 0 then
    update public.notification_state
       set queue_cleared_pending = false
     where space_id = p_space and queue_cleared_pending;
  end if;
end;
$$;
revoke all on function private.refresh_queue_flag(uuid) from public, anon, authenticated;

-- Clearing a verdict: deleting a review puts the item back in the queue, so a pending
-- "reviewed everything" push is cancelled. Reviewing it again re-arms the flag (insert trigger).
create function private.on_review_deleted() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_space uuid;
begin
  select i.space_id into v_space from public.items i where i.id = old.item_id;
  if v_space is not null then
    perform private.refresh_queue_flag(v_space);
  end if;
  return null;
end;
$$;
revoke all on function private.on_review_deleted() from public, anon, authenticated;

create trigger reviews_queue_uncleared after delete on public.reviews
  for each row execute function private.on_review_deleted();

-- ---------------------------------------------------------------------------
-- get_feed: same as before except the 'unreviewed' own-adds rule.
-- ---------------------------------------------------------------------------
create or replace function public.get_feed(p_filter jsonb default '{"kind":"unreviewed"}'::jsonb)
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
  shortlist_ids          uuid[]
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
              from public.shortlist_items si where si.item_id = i.id), '{}'::uuid[])
  from public.items i
  left join lateral (
    select r.verdict::text as v
    from public.reviews r
    join public.members m on m.user_id = r.reviewer_id
    where r.item_id = i.id and m.role = 'reviewer'
    limit 1
  ) rv on true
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

-- ---------------------------------------------------------------------------
-- item_counts: same as before except the 'unreviewed' own-adds rule.
-- ---------------------------------------------------------------------------
create or replace function public.item_counts()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (
    select m.user_id, m.role from public.members m where m.user_id = auth.uid()
  ),
  scoped as (
    select i.id, i.status, i.added_by,
      (select r.verdict::text
         from public.reviews r
         join public.members m on m.user_id = r.reviewer_id
        where r.item_id = i.id and m.role = 'reviewer'
        limit 1) as rv,
      exists (select 1 from public.reviews r
               where r.item_id = i.id and r.reviewer_id = auth.uid()) as reviewed_by_me
    from public.items i
    where i.space_id = public.my_space_id()
      and i.duplicate_of is null
  )
  select jsonb_build_object(
    'unreviewed', count(*) filter (where status = 'active' and not reviewed_by_me
                                     and (added_by <> auth.uid() or (select role from me) = 'reviewer')),
    'approved',   count(*) filter (where status = 'active' and rv = 'yes'),
    'rejected',   count(*) filter (where status = 'active' and rv = 'no'),
    'pending',    count(*) filter (where status = 'active' and rv is null),
    'archived',   count(*) filter (where status <> 'active')
  )
  from scoped;
$$;

-- ---------------------------------------------------------------------------
-- restore_item(p_item_id) -> void. Back to active + Pending: clears archived_at, deletes all reviews.
-- ---------------------------------------------------------------------------
create function public.restore_item(p_item_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_space uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select i.space_id into v_space
  from public.items i
  where i.id = p_item_id and i.space_id = public.my_space_id()
  for update;
  if v_space is null then
    raise exception 'not_a_member';
  end if;

  update public.items set status = 'active', archived_at = null where id = p_item_id;
  delete from public.reviews where item_id = p_item_id;
  perform private.refresh_queue_flag(v_space);
end;
$$;
revoke all on function public.restore_item(uuid) from public, anon;
grant execute on function public.restore_item(uuid) to authenticated;

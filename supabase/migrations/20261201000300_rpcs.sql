-- RPCs (CONTRACTS.md §4, v1).
-- Errors are raised with the error code as the message (supabase-js: error.message === 'space_full').
-- Codes: not_authenticated, already_member, not_a_member, invalid_display_name, bad_code, space_full, bad_filter.

-- 6 chars from A-Z2-9 without I, O, 1, 0 (32 symbols, so byte % 32 is unbiased).
create function private.new_pairing_code() returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := extensions.gen_random_bytes(6);
  code text := '';
begin
  for i in 0..5 loop
    code := code || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return code;
end;
$$;
revoke all on function private.new_pairing_code() from public, anon, authenticated;

create function private.clean_display_name(p_display_name text) returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := left(btrim(coalesce(p_display_name, '')), 40);
begin
  if v = '' then
    raise exception 'invalid_display_name';
  end if;
  return v;
end;
$$;
revoke all on function private.clean_display_name(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- create_space(p_display_name, p_role) -> { space_id, pairing_code }
-- ---------------------------------------------------------------------------
create function public.create_space(p_display_name text, p_role public.member_role)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := private.clean_display_name(p_display_name);
  v_space uuid;
  v_code text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if exists (select 1 from public.members where user_id = v_uid) then
    raise exception 'already_member';
  end if;
  if p_role is null then
    raise exception 'invalid_role';
  end if;

  loop
    v_code := private.new_pairing_code();
    begin
      insert into public.spaces (pairing_code) values (v_code) returning id into v_space;
      exit;
    exception when unique_violation then
      -- code collision: try another
    end;
  end loop;

  insert into public.members (user_id, space_id, display_name, role)
  values (v_uid, v_space, v_name, p_role);

  insert into public.notification_state (space_id) values (v_space);

  return jsonb_build_object('space_id', v_space, 'pairing_code', v_code);
end;
$$;
revoke all on function public.create_space(text, public.member_role) from public, anon;
grant execute on function public.create_space(text, public.member_role) to authenticated;

-- ---------------------------------------------------------------------------
-- join_space(p_pairing_code, p_display_name) -> { space_id, role }
-- ---------------------------------------------------------------------------
create function public.join_space(p_pairing_code text, p_display_name text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := private.clean_display_name(p_display_name);
  v_space uuid;
  v_count int;
  v_existing public.member_role;
  v_role public.member_role;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if exists (select 1 from public.members where user_id = v_uid) then
    raise exception 'already_member';
  end if;

  select s.id into v_space
  from public.spaces s
  where s.pairing_code = upper(btrim(coalesce(p_pairing_code, '')))
  for update;

  if v_space is null then
    raise exception 'bad_code';
  end if;

  select count(*), min(m.role::text)::public.member_role
    into v_count, v_existing
  from public.members m
  where m.space_id = v_space;

  if v_count >= 2 then
    raise exception 'space_full';
  end if;

  v_role := case v_existing when 'adder' then 'reviewer'::public.member_role
                            when 'reviewer' then 'adder'::public.member_role
                            else 'reviewer'::public.member_role end;

  insert into public.members (user_id, space_id, display_name, role)
  values (v_uid, v_space, v_name, v_role);

  return jsonb_build_object('space_id', v_space, 'role', v_role);
end;
$$;
revoke all on function public.join_space(text, text) from public, anon;
grant execute on function public.join_space(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- rotate_upload_token() -> { token }
-- Token: 'vt_' + 32 url-safe chars. Stored: lowercase hex sha256 of the UTF-8 plaintext (including 'vt_').
-- ---------------------------------------------------------------------------
create function public.rotate_upload_token()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  v_token := 'vt_' || translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
  update public.members
     set upload_token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex')
   where user_id = v_uid;
  if not found then
    raise exception 'not_a_member';
  end if;
  return jsonb_build_object('token', v_token);
end;
$$;
revoke all on function public.rotate_upload_token() from public, anon;
grant execute on function public.rotate_upload_token() to authenticated;

-- ---------------------------------------------------------------------------
-- get_feed(p_filter jsonb) -> setof FeedItem (item columns + reviews jsonb + shortlist_ids uuid[])
-- Security invoker: RLS does the space scoping.
-- ---------------------------------------------------------------------------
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
  v_kind      text := coalesce(p_filter->>'kind', 'unreviewed');
  v_shortlist uuid;
  v_store     text;
  v_category  text;
  v_verdict   text;
begin
  if v_space is null then
    raise exception 'not_a_member';
  end if;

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
             i.added_by <> v_uid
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
-- item_counts() -> { unreviewed, approved, rejected, pending, archived }
-- approved/rejected/pending: active non-duplicate items by the reviewer-role member's verdict.
-- unreviewed: relative to the caller (active, non-duplicate, not added by caller, no review by caller).
-- archived: non-duplicate items with status bought or dropped.
-- ---------------------------------------------------------------------------
create function public.item_counts()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with scoped as (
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
    'unreviewed', count(*) filter (where status = 'active' and added_by <> auth.uid() and not reviewed_by_me),
    'approved',   count(*) filter (where status = 'active' and rv = 'yes'),
    'rejected',   count(*) filter (where status = 'active' and rv = 'no'),
    'pending',    count(*) filter (where status = 'active' and rv is null),
    'archived',   count(*) filter (where status <> 'active')
  )
  from scoped;
$$;
revoke all on function public.item_counts() from public, anon;
grant execute on function public.item_counts() to authenticated;

-- ---------------------------------------------------------------------------
-- Queue-cleared trigger: after a review insert by the reviewer-role member that leaves
-- them with 0 unreviewed, flag the space for the "reviewed everything" push.
-- ---------------------------------------------------------------------------
create function private.on_review_inserted() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_space uuid;
begin
  select m.space_id into v_space
  from public.members m
  where m.user_id = new.reviewer_id and m.role = 'reviewer';

  if v_space is not null and private.unreviewed_count(new.reviewer_id) = 0 then
    insert into public.notification_state (space_id, queue_cleared_pending, queue_cleared_at)
    values (v_space, true, now())
    on conflict (space_id) do update
      set queue_cleared_pending = true,
          queue_cleared_at = now();
  end if;
  return null;
end;
$$;
revoke all on function private.on_review_inserted() from public, anon, authenticated;

create trigger reviews_queue_cleared after insert on public.reviews
  for each row execute function private.on_review_inserted();

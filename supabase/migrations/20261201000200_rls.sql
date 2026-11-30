-- Access rules (CONTRACTS.md §3, v1). Every table is scoped to the caller's space.
-- Anonymous sign-ins use the `authenticated` role; the `anon` role (no session) gets nothing.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

-- The caller's space_id, or null if the caller is not a member.
-- Security definer so policies on members can use it without recursing.
create function public.my_space_id() returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.space_id from public.members m where m.user_id = auth.uid();
$$;
revoke all on function public.my_space_id() from public, anon;
grant execute on function public.my_space_id() to authenticated, service_role;

-- Client conveniences: the client may omit space_id when creating a shortlist.
alter table public.shortlists alter column space_id set default public.my_space_id();

-- Number of active, non-duplicate items in p_user's space that p_user did not add and has not reviewed.
create function private.unreviewed_count(p_user uuid) returns integer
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
    and i.added_by <> p_user
    and not exists (
      select 1 from public.reviews r where r.item_id = i.id and r.reviewer_id = p_user
    );
$$;
revoke all on function private.unreviewed_count(uuid) from public, anon, authenticated;
grant execute on function private.unreviewed_count(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.spaces             enable row level security;
alter table public.members            enable row level security;
alter table public.items              enable row level security;
alter table public.reviews            enable row level security;
alter table public.shortlists         enable row level security;
alter table public.shortlist_items    enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notification_state enable row level security;

-- Start from zero for client roles, then grant exactly what §3 allows.
revoke all on public.spaces, public.members, public.items, public.reviews, public.shortlists,
  public.shortlist_items, public.push_subscriptions, public.notification_state
  from anon, authenticated;

-- spaces: read own space (pairing code is shown on the settings/pair screen). Created via RPC only.
grant select on public.spaces to authenticated;
create policy spaces_select on public.spaces for select to authenticated
  using (id = (select public.my_space_id()));

-- members: read own space; update own display_name only. upload_token_hash is never selectable.
grant select (user_id, space_id, display_name, role, created_at) on public.members to authenticated;
grant update (display_name) on public.members to authenticated;
create policy members_select on public.members for select to authenticated
  using (space_id = (select public.my_space_id()));
create policy members_update on public.members for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- items: select/update in own space; clients may update only status, link_confirmed, link_url.
grant select on public.items to authenticated;
grant update (status, link_confirmed, link_url) on public.items to authenticated;
create policy items_select on public.items for select to authenticated
  using (space_id = (select public.my_space_id()));
create policy items_update on public.items for update to authenticated
  using (space_id = (select public.my_space_id()))
  with check (space_id = (select public.my_space_id()));

-- reviews: select in own space; write only own reviews on own-space items.
grant select, insert, update, delete on public.reviews to authenticated;
create policy reviews_select on public.reviews for select to authenticated
  using (exists (select 1 from public.items i
                 where i.id = item_id and i.space_id = (select public.my_space_id())));
create policy reviews_insert on public.reviews for insert to authenticated
  with check (reviewer_id = (select auth.uid())
              and exists (select 1 from public.items i
                          where i.id = item_id and i.space_id = (select public.my_space_id())));
create policy reviews_update on public.reviews for update to authenticated
  using (reviewer_id = (select auth.uid()))
  with check (reviewer_id = (select auth.uid())
              and exists (select 1 from public.items i
                          where i.id = item_id and i.space_id = (select public.my_space_id())));
create policy reviews_delete on public.reviews for delete to authenticated
  using (reviewer_id = (select auth.uid()));

-- shortlists: full CRUD in own space.
grant select, insert, update, delete on public.shortlists to authenticated;
create policy shortlists_all on public.shortlists for all to authenticated
  using (space_id = (select public.my_space_id()))
  with check (space_id = (select public.my_space_id()));

-- shortlist_items: full CRUD where both the shortlist and the item are in own space.
grant select, insert, update, delete on public.shortlist_items to authenticated;
create policy shortlist_items_all on public.shortlist_items for all to authenticated
  using (exists (select 1 from public.shortlists s
                 where s.id = shortlist_id and s.space_id = (select public.my_space_id())))
  with check (exists (select 1 from public.shortlists s
                      where s.id = shortlist_id and s.space_id = (select public.my_space_id()))
              and exists (select 1 from public.items i
                          where i.id = item_id and i.space_id = (select public.my_space_id())));

-- push_subscriptions: own rows only. Select is allowed on own rows so the client can
-- check whether this device is subscribed; there is no update (delete + insert instead).
grant select, insert, delete on public.push_subscriptions to authenticated;
create policy push_subscriptions_select on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
create policy push_subscriptions_insert on public.push_subscriptions for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy push_subscriptions_delete on public.push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()));

-- notification_state: service role only (RLS on, no policies, no grants).

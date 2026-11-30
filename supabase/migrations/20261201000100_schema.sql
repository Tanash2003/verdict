-- Verdict schema (CONTRACTS.md §2, v1).

create extension if not exists pgcrypto with schema extensions;

create type public.member_role   as enum ('adder', 'reviewer');
create type public.item_status   as enum ('active', 'bought', 'dropped');
create type public.step_status   as enum ('pending', 'running', 'done', 'failed', 'skipped');
create type public.verdict       as enum ('yes', 'no');
create type public.item_category as enum (
  'tops','bottoms','dresses','ethnic','outerwear','footwear',
  'bags','accessories','beauty','skincare','other'
);

create table public.spaces (
  id            uuid primary key default gen_random_uuid(),
  pairing_code  text not null unique check (pairing_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  created_at    timestamptz not null default now()
);

create table public.members (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  space_id           uuid not null references public.spaces(id) on delete cascade,
  display_name       text not null,
  role               public.member_role not null,
  upload_token_hash  text unique,
  created_at         timestamptz not null default now()
);
create index members_space_id_idx on public.members (space_id);

create table public.items (
  id                     uuid primary key default gen_random_uuid(),
  space_id               uuid not null references public.spaces(id) on delete cascade,
  added_by               uuid not null references public.members(user_id),
  image_path             text,
  thumb_path             text not null,
  clean_image_path       text,
  phash                  text,
  duplicate_of           uuid references public.items(id) on delete set null,
  shared_text            text,
  link_url               text,
  link_suggested         text,
  link_confirmed         boolean not null default false,
  store                  text,
  brand                  text,
  product_name           text,
  price_inr              integer,
  category               public.item_category,
  extraction_confidence  real,
  extraction_raw         jsonb,
  dedupe_status          public.step_status not null default 'pending',
  extraction_status      public.step_status not null default 'pending',
  link_status            public.step_status not null default 'pending',
  og_status              public.step_status not null default 'pending',
  step_attempts          integer not null default 0,
  last_error             text,
  status                 public.item_status not null default 'active',
  archived_at            timestamptz,
  notified_at            timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index items_space_status_created_idx on public.items (space_id, status, created_at);
create index items_added_by_idx on public.items (added_by);
create index items_duplicate_of_idx on public.items (duplicate_of) where duplicate_of is not null;
create index items_unnotified_idx on public.items (space_id) where notified_at is null and duplicate_of is null;
create index items_extraction_sweep_idx on public.items (created_at) where extraction_status in ('pending', 'failed');
create index items_link_sweep_idx on public.items (created_at) where link_status in ('pending', 'failed');
create index items_cleanup_idx on public.items (archived_at) where image_path is not null;

create table public.reviews (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.items(id) on delete cascade,
  reviewer_id  uuid not null default auth.uid() references public.members(user_id) on delete cascade,
  verdict      public.verdict not null,
  reasons      text[] not null default '{}',
  comment      text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (item_id, reviewer_id)
);
create index reviews_reviewer_id_idx on public.reviews (reviewer_id);

create table public.shortlists (
  id          uuid primary key default gen_random_uuid(),
  space_id    uuid not null references public.spaces(id) on delete cascade,
  name        text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index shortlists_space_id_idx on public.shortlists (space_id);

create table public.shortlist_items (
  shortlist_id  uuid not null references public.shortlists(id) on delete cascade,
  item_id       uuid not null references public.items(id) on delete cascade,
  added_at      timestamptz not null default now(),
  primary key (shortlist_id, item_id)
);
create index shortlist_items_item_id_idx on public.shortlist_items (item_id);

create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.members(user_id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);
create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

create table public.notification_state (
  space_id                 uuid primary key references public.spaces(id) on delete cascade,
  queue_cleared_pending    boolean not null default false,
  queue_cleared_at         timestamptz
);

-- ---------------------------------------------------------------------------
-- Triggers: updated_at, archived_at
-- ---------------------------------------------------------------------------

create function public.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger items_set_updated_at before update on public.items
  for each row execute function public.set_updated_at();
create trigger reviews_set_updated_at before update on public.reviews
  for each row execute function public.set_updated_at();
create trigger shortlists_set_updated_at before update on public.shortlists
  for each row execute function public.set_updated_at();

create function public.set_archived_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'active' then
      new.archived_at := null;
    else
      new.archived_at := now();
    end if;
  end if;
  return new;
end;
$$;

create trigger items_set_archived_at before insert or update of status on public.items
  for each row execute function public.set_archived_at();

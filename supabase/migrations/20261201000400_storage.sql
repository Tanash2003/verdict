-- Storage (CONTRACTS.md §3, §7, v1).
-- Bucket `items` is private. Paths: {space_id}/{item_id}/{full.jpg|full.webp|thumb.jpg|clean.jpg}.
-- Members can read (and so create signed URLs for) objects under their own space folder.
-- Writes and deletes are service role only (service role bypasses RLS; no write policies exist).

insert into storage.buckets (id, name, public)
values ('items', 'items', false)
on conflict (id) do update set public = false;

create policy "items_bucket_select_own_space" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'items'
    and (storage.foldername(name))[1] = (select public.my_space_id())::text
  );

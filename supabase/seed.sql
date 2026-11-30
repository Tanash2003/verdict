-- Local/dev seed only (`supabase db reset` on a local stack). Never apply to the hosted project.
-- Two anonymous users paired in one space, a handful of items in different states, one review,
-- one shortlist. Image paths point at objects that do not exist locally; the UI should show its
-- placeholder. Pairing code: TEST22.

insert into auth.users (id, instance_id, aud, role, is_anonymous, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', true,
   '{"provider":"anonymous","providers":["anonymous"]}', '{}', now(), now()),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', true,
   '{"provider":"anonymous","providers":["anonymous"]}', '{}', now(), now());

insert into public.spaces (id, pairing_code)
values ('00000000-0000-4000-b000-000000000001', 'TEST22');

insert into public.members (user_id, space_id, display_name, role)
values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-b000-000000000001', 'Her', 'adder'),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-b000-000000000001', 'Tanash', 'reviewer');

insert into public.notification_state (space_id) values ('00000000-0000-4000-b000-000000000001');

insert into public.items (id, space_id, added_by, image_path, thumb_path, store, brand, product_name, price_inr, category,
                          extraction_confidence, dedupe_status, extraction_status, link_status, og_status, status, notified_at, created_at)
values
  ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000a',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000001/full.jpg',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000001/thumb.jpg',
   'myntra', 'Libas', 'Printed straight kurta', 1299, 'ethnic', 0.93, 'done', 'done', 'done', 'skipped', 'active', now(), now() - interval '3 hours'),
  ('00000000-0000-4000-c000-000000000002', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000a',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000002/full.jpg',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000002/thumb.jpg',
   'nykaa', 'Minimalist', '10% Niacinamide face serum', 599, 'skincare', 0.88, 'done', 'done', 'done', 'skipped', 'active', now(), now() - interval '2 hours'),
  ('00000000-0000-4000-c000-000000000003', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000a',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000003/full.jpg',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000003/thumb.jpg',
   null, null, null, null, null, null, 'done', 'pending', 'pending', 'pending', 'active', null, now() - interval '5 minutes'),
  ('00000000-0000-4000-c000-000000000004', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000a',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000004/full.jpg',
   '00000000-0000-4000-b000-000000000001/00000000-0000-4000-c000-000000000004/thumb.jpg',
   'zara', 'Zara', 'Wide-leg trousers', 2990, 'bottoms', 0.9, 'done', 'done', 'done', 'skipped', 'bought', now(), now() - interval '2 days');

insert into public.reviews (item_id, reviewer_id, verdict, reasons)
values ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-a000-00000000000b', 'yes', '{buy_it}');

insert into public.shortlists (id, space_id, name)
values ('00000000-0000-4000-d000-000000000001', '00000000-0000-4000-b000-000000000001', 'Shortlist · 1 Dec');

insert into public.shortlist_items (shortlist_id, item_id)
values ('00000000-0000-4000-d000-000000000001', '00000000-0000-4000-c000-000000000001');

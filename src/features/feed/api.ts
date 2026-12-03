import { supabase } from '../../shared/supabase.ts';
import type { FeedFilter, FeedItem, Item, ItemStatus, Member, ReasonChip, Review, Shortlist, Verdict } from '../../shared/types.ts';
import { shortDate } from '../../ui/format.ts';

export async function getFeed(filter: FeedFilter): Promise<FeedItem[]> {
  const { data, error } = await supabase.rpc('get_feed', { p_filter: filter });
  if (error) {
    if (error.message.includes('not_a_member')) throw new Error('You’re not in a space yet.');
    if (error.message.includes('bad_filter')) throw new Error('That filter link is broken.');
    throw new Error(error.message);
  }
  return ((data ?? []) as FeedItem[]).map(i => ({
    ...i, reviews: i.reviews ?? [], shortlist_ids: i.shortlist_ids ?? [],
    comment_count: i.comment_count ?? 0, last_comment_at: i.last_comment_at ?? null,
  }));
}

/** Single item, including archived ones (get_feed has no by-id filter). */
export async function getItem(id: string): Promise<FeedItem | null> {
  const [item, reviews, sl, comments] = await Promise.all([
    supabase.from('items').select('*').eq('id', id).maybeSingle(),
    supabase.from('reviews').select('*').eq('item_id', id),
    supabase.from('shortlist_items').select('shortlist_id').eq('item_id', id),
    supabase.from('comments').select('created_at').eq('item_id', id).order('created_at', { ascending: false }),
  ]);
  const thread = (comments.data ?? []) as { created_at: string }[];
  if (item.error) throw new Error(item.error.message);
  if (!item.data) return null;
  return {
    ...(item.data as Item),
    reviews: (reviews.data ?? []) as Review[],
    shortlist_ids: ((sl.data ?? []) as { shortlist_id: string }[]).map(r => r.shortlist_id),
    comment_count: thread.length,
    last_comment_at: thread[0]?.created_at ?? null,
  };
}

export async function saveReview(
  itemId: string, reviewerId: string,
  r: { verdict: Verdict; reasons: ReasonChip[] },
): Promise<Review> {
  const { data, error } = await supabase.from('reviews')
    .upsert({ item_id: itemId, reviewer_id: reviewerId, ...r }, { onConflict: 'item_id,reviewer_id' })
    .select().single();
  if (error) throw new Error(error.message);
  return data as Review;
}

export async function setItemStatus(id: string, status: ItemStatus) {
  const { error } = await supabase.from('items').update({ status }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteReview(itemId: string, reviewerId: string) {
  const { error } = await supabase.from('reviews').delete().eq('item_id', itemId).eq('reviewer_id', reviewerId);
  if (error) throw new Error(error.message);
}

/** CONTRACTS v1.2: active again and Pending (every review on the item is deleted). */
export async function restoreItem(id: string) {
  const { error } = await supabase.rpc('restore_item', { p_item_id: id });
  if (error) throw new Error(error.message);
}

export async function listShortlists(): Promise<(Shortlist & { count: number | null })[]> {
  const withCount = await supabase.from('shortlists')
    .select('id, space_id, name, created_at, updated_at, shortlist_items(count)')
    .order('created_at', { ascending: false });
  if (!withCount.error) {
    return (withCount.data as (Shortlist & { shortlist_items: { count: number }[] })[])
      .map(({ shortlist_items, ...s }) => ({ ...s, count: shortlist_items?.[0]?.count ?? 0 }));
  }
  const plain = await supabase.from('shortlists').select('*').order('created_at', { ascending: false });
  if (plain.error) throw new Error(plain.error.message);
  return (plain.data as Shortlist[]).map(s => ({ ...s, count: null }));
}

export const defaultShortlistName = (d = new Date()) => `Shortlist · ${shortDate(d)}`;

export async function createShortlist(spaceId: string, name = defaultShortlistName()): Promise<Shortlist> {
  const { data, error } = await supabase.from('shortlists').insert({ space_id: spaceId, name }).select().single();
  if (error) throw new Error(error.message);
  return data as Shortlist;
}

export async function setInShortlist(shortlistId: string, itemId: string, inList: boolean) {
  const q = inList
    ? supabase.from('shortlist_items').insert({ shortlist_id: shortlistId, item_id: itemId })
    : supabase.from('shortlist_items').delete().eq('shortlist_id', shortlistId).eq('item_id', itemId);
  const { error } = await q;
  if (error && error.code !== '23505') throw new Error(error.message);
}

/** CONTRACTS §5: an item's verdict is the reviewer-role member's review. */
export function itemVerdict(item: FeedItem, reviewer: Member | null): Verdict | 'pending' {
  const r = reviewer && item.reviews.find(x => x.reviewer_id === reviewer.user_id);
  return r ? r.verdict : 'pending';
}

import { supabase } from '../../shared/supabase.ts';
import type { Comment } from '../../shared/types.ts';

const COLS = 'id, item_id, space_id, author_id, body, created_at';

export async function listComments(itemId: string): Promise<Comment[]> {
  const { data, error } = await supabase.from('comments').select(COLS)
    .eq('item_id', itemId).order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as Comment[];
}

/** space_id and author_id are filled by column defaults (CONTRACTS v1.3). */
export async function addComment(itemId: string, body: string): Promise<Comment> {
  const { data, error } = await supabase.from('comments').insert({ item_id: itemId, body }).select(COLS).single();
  if (error) throw new Error(error.message);
  return data as Comment;
}

export async function deleteComment(id: string) {
  const { error } = await supabase.from('comments').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

import { supabase, isSupabaseConfigured } from '../supabaseClient';

/** Load all bookmarked page numbers for the current user on a book. */
export async function getUserBookmarks(bookId) {
  if (!isSupabaseConfigured || !supabase || !bookId) return [];
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return [];

  const { data, error } = await supabase
    .from('bookmarks')
    .select('id, book_id, page_number, created_at')
    .eq('book_id', bookId)
    .order('page_number', { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
}

/** Toggle a bookmark on (bookId, pageNumber) for the signed-in user. */
export async function toggleBookmark(bookId, pageNumber) {
  if (!isSupabaseConfigured || !supabase) throw new Error('Supabase is not configured');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) throw new Error('Sign in required to save bookmarks');

  const { data: existing } = await supabase
    .from('bookmarks')
    .select('id')
    .eq('book_id', bookId)
    .eq('page_number', pageNumber)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await supabase.from('bookmarks').delete().eq('id', existing.id);
    if (error) throw new Error(error.message);
    return { bookmarked: false };
  }

  const { error } = await supabase
    .from('bookmarks')
    .insert({ book_id: bookId, page_number: pageNumber });
  if (error) throw new Error(error.message);
  return { bookmarked: true };
}

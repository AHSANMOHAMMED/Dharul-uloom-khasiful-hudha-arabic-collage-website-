import { supabase, isSupabaseConfigured } from '../supabaseClient';
import { normalizeR2BookPayload, r2PublicUrl } from '../r2BooksApi';

const IDB_NAME = 'shamela_books_cache_v1';
const IDB_STORE = 'books';

function openCacheDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbBook(bookId) {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(String(bookId));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbBook(bookId, payload) {
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(payload, String(bookId));
  } catch {
    /* ignore quota errors */
  }
}

/** Query Supabase `books` catalog with optional search and category filter. */
export async function getBooksCatalog(search = '', category = '') {
  if (!isSupabaseConfigured || !supabase) return [];
  let q = supabase.from('books').select('id, title, author, category, r2_key').order('id');
  if (category) q = q.eq('category', category);
  if (search && search.trim()) {
    const safe = search.trim().replace(/[,()*%\\]/g, ' ').trim();
    if (safe) q = q.or(`title.ilike.%${safe}%,author.ilike.%${safe}%`);
  }
  const { data, error } = await q.limit(100);
  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * Fetch `r2_key` from Supabase `books`, then load and parse the JSON book from
 * `${R2_PUBLIC_URL}/${r2_key}` with `force-cache` and IndexedDB fallback caching.
 */
export async function loadBookContent(bookId) {
  const cached = await readIdbBook(bookId);
  if (cached?.totalPages > 0) return cached;

  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured');
  }
  const { data: book, error } = await supabase
    .from('books')
    .select('id, title, author, category, r2_key')
    .eq('id', bookId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!book?.r2_key) throw new Error('Book R2 key not found');
  if (!r2PublicUrl) throw new Error('R2 public URL is not configured');

  const url = `${r2PublicUrl}/${book.r2_key.replace(/^\/+/, '')}`;
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`Failed to load book from R2 (${res.status})`);
  const json = await res.json();
  const parsed = { book, ...normalizeR2BookPayload(json) };
  void writeIdbBook(bookId, parsed);
  return parsed;
}

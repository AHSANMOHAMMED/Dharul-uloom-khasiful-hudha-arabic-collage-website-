import { supabase, isSupabaseConfigured } from './supabaseClient';
import { r2BookJsonUrl, r2BookUrl, r2PublicUrl } from './r2BooksApi';
import { normalizeArabic } from './arabicNormalize';

const DEFAULT_PAGE_SIZE = 24;
const CATALOG_IDB_NAME = 'mutalaah_catalog_v1';
const CATALOG_IDB_STORE = 'catalog';
const CATALOG_TTL_MS = 30 * 60 * 1000;

let catalogMemory = null;
let catalogPromise = null;

function openCatalogDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(CATALOG_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(CATALOG_IDB_STORE)) {
          req.result.createObjectStore(CATALOG_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetCatalog() {
  const db = await openCatalogDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CATALOG_IDB_STORE, 'readonly');
      const req = tx.objectStore(CATALOG_IDB_STORE).get('all');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSetCatalog(rows) {
  const db = await openCatalogDb();
  if (!db) return;
  try {
    const tx = db.transaction(CATALOG_IDB_STORE, 'readwrite');
    tx.objectStore(CATALOG_IDB_STORE).put({ ts: Date.now(), rows }, 'all');
  } catch {
    /* ignore */
  }
}

function hydrateCatalogRow(raw) {
  const cats = Array.isArray(raw.c) ? raw.c : raw.categories || [];
  const titleAr = raw.t ?? raw.title_ar ?? raw.title ?? raw.title_en ?? '';
  const titleEn = raw.te ?? raw.title_en ?? null;
  const author = raw.a ?? raw.author ?? null;
  return {
    id: raw.id,
    shamela_id: raw.s ?? raw.shamela_id ?? null,
    r2_key: raw.r ?? raw.r2_key ?? null,
    title_ar: titleAr,
    title_en: titleEn,
    author,
    categories: cats,
    category: cats[0] || null,
    description: null,
    language: raw.l ?? raw.language ?? 'ar',
    year: raw.y ?? raw.year ?? null,
    pages: raw.p ?? raw.pages ?? null,
    drive_file_id: null,
    drive_preview_url: null,
    cover_url: null,
    source_link: null,
    imported_at: null,
    _normTitle: normalizeArabic(titleAr).toLowerCase(),
    _normEn: String(titleEn || '').toLowerCase(),
    _normAuthor: normalizeArabic(author || '').toLowerCase() || String(author || '').toLowerCase(),
    _rawAuthor: String(author || '').toLowerCase(),
  };
}

async function loadR2Catalog() {
  if (catalogMemory) return catalogMemory;
  if (catalogPromise) return catalogPromise;
  if (!r2PublicUrl) return null;

  catalogPromise = (async () => {
    try {
      const cached = await idbGetCatalog();
      if (cached?.rows?.length && Date.now() - (cached.ts || 0) < CATALOG_TTL_MS) {
        catalogMemory = cached.rows.map(hydrateCatalogRow);
        return catalogMemory;
      }
      const urls = [];
      if (typeof window !== 'undefined' && /^https?:/i.test(window.location?.protocol || '')) {
        urls.push('/r2/books/catalog.json');
      }
      if (r2PublicUrl) urls.push(`${r2PublicUrl}/books/catalog.json`);

      let res = null;
      for (const u of urls) {
        try {
          const r = await fetch(u, { cache: 'force-cache' });
          if (r.ok) {
            res = r;
            break;
          }
        } catch {
          /* try next URL */
        }
      }
      if (!res) {
        if (cached?.rows?.length) {
          catalogMemory = cached.rows.map(hydrateCatalogRow);
          return catalogMemory;
        }
        return null;
      }
      const raw = await res.json();
      if (!Array.isArray(raw) || !raw.length) return null;
      idbSetCatalog(raw);
      catalogMemory = raw.map(hydrateCatalogRow);
      return catalogMemory;
    } catch {
      return null;
    } finally {
      catalogPromise = null;
    }
  })();

  return catalogPromise;
}

const emptyPage = { books: [], total: 0 };

export function getDriveFileIdFromUrl(input) {
  if (!input) return null;
  if (/^[a-zA-Z0-9_-]{20,}$/.test(input)) return input;
  const match = String(input).match(/\/d\/([a-zA-Z0-9_-]+)/) || String(input).match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return match?.[1] ?? null;
}

export function buildDrivePreviewUrl(fileIdOrUrl) {
  const fileId = getDriveFileIdFromUrl(fileIdOrUrl);
  if (!fileId) return null;
  return `https://drive.google.com/file/d/${fileId}/preview`;
}

export function buildDriveDownloadUrl(fileIdOrUrl) {
  const fileId = getDriveFileIdFromUrl(fileIdOrUrl);
  if (!fileId) return null;
  return `https://drive.google.com/uc?export=download&id=${fileId}`;
}

export function resolveCoverUrl(coverUrl) {
  if (!coverUrl) return null;
  if (/^https?:\/\//i.test(coverUrl)) return coverUrl;
  if (!isSupabaseConfigured) return null;
  const { data } = supabase.storage.from('covers').getPublicUrl(coverUrl);
  return data?.publicUrl ?? null;
}

export async function getBookFileUrl(book) {
  if (!book) return null;
  if (book.r2_key) return r2BookUrl(book);
  if (book.drive_preview_url) return book.drive_preview_url;
  if (book.drive_file_id) return buildDrivePreviewUrl(book.drive_file_id);
  return r2BookJsonUrl(book.shamela_id || book.id);
}

function normalizeBook(row) {
  const categories = Array.isArray(row.categories) && row.categories.length > 0
    ? row.categories
    : row.category
      ? [row.category]
      : [];
  return {
    id: row.id,
    shamela_id: row.shamela_id,
    r2_key: row.r2_key || null,
    title_ar: row.title_ar || row.title || row.title_en || '',
    title_en: row.title_en,
    author: row.author,
    categories,
    category: row.category || categories[0] || null,
    description: row.description,
    language: row.language || 'ar',
    year: row.year,
    pages: row.pages,
    drive_file_id: row.drive_file_id,
    drive_preview_url: row.drive_preview_url,
    cover_url: resolveCoverUrl(row.cover_url),
    source_link: row.source_link,
    imported_at: row.imported_at,
  };
}

function buildCategoryOptions(books = []) {
  const values = new Set();
  books.forEach((book) => {
    (book.categories || []).forEach((category) => values.add(category));
  });
  return Array.from(values)
    .sort((a, b) => a.localeCompare(b, 'ar'))
    .map((value) => ({ value, label: value }));
}

export async function searchBooks({
  query = '',
  language = null,
  category = null,
  author = null,
  page = 1,
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  const offset = (Math.max(page, 1) - 1) * pageSize;

  // Ultra-fast (<5ms) in-memory + IndexedDB catalog search & pagination
  const catalog = await loadR2Catalog();
  if (catalog && catalog.length > 0) {
    const rawQ = String(query || '').trim();
    const normQ = normalizeArabic(rawQ).toLowerCase();
    const lowerQ = rawQ.toLowerCase();
    const authQ = String(author || '').trim().toLowerCase();
    const normAuthQ = normalizeArabic(author || '').toLowerCase();

    const hasFilters = Boolean(rawQ || language || category || authQ);
    let matched = catalog;
    if (hasFilters) {
      matched = catalog.filter((b) => {
        if (language && b.language !== language) return false;
        if (category && b.category !== category && !(b.categories || []).includes(category)) return false;
        if (authQ) {
          const hitAuth = b._rawAuthor.includes(authQ) || (normAuthQ && b._normAuthor.includes(normAuthQ));
          if (!hitAuth) return false;
        }
        if (rawQ) {
          const hitTitle = (normQ && b._normTitle.includes(normQ)) || b._normEn.includes(lowerQ) || b.title_ar.toLowerCase().includes(lowerQ);
          const hitAuthor = (normQ && b._normAuthor.includes(normQ)) || b._rawAuthor.includes(lowerQ);
          if (!hitTitle && !hitAuthor) return false;
        }
        return true;
      });
    }

    return {
      books: matched.slice(offset, offset + pageSize),
      total: matched.length,
    };
  }

  if (!isSupabaseConfigured) return emptyPage;

  const { data, error } = await supabase.rpc('search_books', {
    q: query ?? '',
    p_language: language,
    p_category: category,
    p_author: author,
    p_limit: pageSize,
    p_offset: offset,
  });

  if (error) {
    console.warn('[booksApi] search_books RPC failed, falling back to direct table query', error);
    let qBuilder = supabase
      .from('books')
      .select(
        'id, shamela_id, r2_key, title_ar, title_en, title, author, categories, category, description, language, year, pages, drive_file_id, drive_preview_url, cover_url, source_link, imported_at',
        { count: 'estimated' },
      )
      .eq('is_public', true)
      .order('shamela_id', { ascending: true, nullsFirst: false })
      .range(offset, offset + pageSize - 1);

    if (language) qBuilder = qBuilder.eq('language', language);
    if (category) qBuilder = qBuilder.or(`category.eq.${category},categories.cs.{${category}}`);
    if (author) qBuilder = qBuilder.ilike('author', `%${author}%`);
    if (query?.trim()) {
      const needle = query.trim();
      qBuilder = qBuilder.or(`title_ar.ilike.%${needle}%,title.ilike.%${needle}%,title_en.ilike.%${needle}%,author.ilike.%${needle}%`);
    }

    const { data: rows, count, error: fbErr } = await qBuilder;
    if (fbErr) {
      console.error('[booksApi] searchBooks fallback error', fbErr);
      return emptyPage;
    }
    return {
      books: (rows ?? []).map(normalizeBook),
      total: Number(count ?? (rows?.length || 0)),
    };
  }

  const rows = data ?? [];
  const total = rows.length > 0 ? Number(rows[0].total_count) : 0;
  return {
    books: rows.map(normalizeBook),
    total,
  };
}

export async function getBooks(options = {}) {
  return searchBooks(options);
}

export async function getBook(id) {
  if (!id) return null;
  const catalog = await loadR2Catalog();
  if (catalog) {
    const hit = catalog.find((b) => String(b.id) === String(id) || String(b.shamela_id) === String(id));
    if (hit) return hit;
  }
  if (!isSupabaseConfigured) return null;
  const { data, error } = await supabase
    .from('books')
    .select('id, shamela_id, r2_key, title_ar, title_en, title, author, categories, category, description, language, year, pages, drive_file_id, drive_preview_url, cover_url, source_link, imported_at')
    .eq('id', id)
    .single();
  if (error) {
    console.error('[booksApi] getBook error', error);
    return null;
  }
  return normalizeBook(data);
}

export async function getCategories() {
  const catalog = await loadR2Catalog();
  if (catalog && catalog.length > 0) {
    return buildCategoryOptions(catalog);
  }
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase
    .from('books')
    .select('categories, category')
    .eq('is_public', true)
    .limit(300);
  if (error) {
    console.error('[booksApi] getCategories error', error);
    return [];
  }
  return buildCategoryOptions(data ?? []);
}

export async function getBookFilePreviewUrl(book) {
  if (!book) return null;
  if (book.drive_preview_url) return book.drive_preview_url;
  return buildDrivePreviewUrl(book.drive_file_id);
}

export async function createDrivePdfUrl(book) {
  if (!book) return null;
  return buildDriveDownloadUrl(book.drive_file_id || book.drive_preview_url);
}

// Compatibility helpers for older parts of the app.
export async function getBookPages() {
  return [];
}

export async function searchWithinBook() {
  return [];
}

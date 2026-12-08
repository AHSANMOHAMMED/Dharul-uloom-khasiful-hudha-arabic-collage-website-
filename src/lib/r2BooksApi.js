import { fetchWithTimeout } from './supabaseClient';

const bookCache = new Map();
const IDB_NAME = 'mutalaah_r2_books_v1';
const IDB_STORE = 'books';

function openBookDb() {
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

async function idbGet(key) {
  const db = await openBookDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key, value) {
  const db = await openBookDb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
  } catch {
    /* ignore storage quota errors */
  }
}

export const r2PublicUrl = (
  import.meta.env.VITE_R2_PUBLIC_URL ||
  import.meta.env.NEXT_PUBLIC_R2_PUBLIC_URL ||
  ''
).replace(/\/+$/, '');

export const isR2Configured = Boolean(r2PublicUrl);

/** Build the public Cloudflare R2 JSON URL for a book (`books/{bookId}.json`). */
export function r2BookJsonUrl(bookId) {
  if (!bookId || !r2PublicUrl) return null;
  return `${r2PublicUrl}/books/${encodeURIComponent(String(bookId))}.json`;
}

/**
 * Normalize Shamela R2 JSON payloads into { totalPages, pages: [{ page_index, page_number, part, content }] }.
 * Supports `{ pages: [...] }`, `{ book: { pages: [...] } }`, or a raw array of page objects/strings.
 */
export function normalizeR2BookPayload(payload) {
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.pages)
      ? payload.pages
      : Array.isArray(payload?.book?.pages)
        ? payload.book.pages
        : [];

  const pages = rawList.map((entry, i) => {
    if (typeof entry === 'string') {
      return { page_index: i + 1, page_number: i + 1, part: null, content: entry };
    }
    const idx = Number(entry?.page_index || entry?.page || i + 1);
    const num = Number(entry?.page_number || entry?.page || idx);
    return {
      page_index: Number.isFinite(idx) && idx > 0 ? idx : i + 1,
      page_number: Number.isFinite(num) && num > 0 ? num : i + 1,
      part: entry?.part ?? entry?.juz ?? null,
      content: String(entry?.content ?? entry?.text ?? entry?.body ?? ''),
    };
  });

  return { totalPages: pages.length, pages };
}

/**
 * Fetch and session-cache a Shamela JSON book from Cloudflare R2 (`books/{bookId}.json`).
 * Returns null if R2 is not configured or the file is unavailable.
 */
export async function fetchBookFromR2(bookId) {
  if (!bookId || !r2PublicUrl) return null;
  const key = String(bookId);
  if (bookCache.has(key)) return bookCache.get(key);

  const cachedIdb = await idbGet(key);
  if (cachedIdb?.totalPages > 0) {
    bookCache.set(key, cachedIdb);
    return cachedIdb;
  }

  const url = r2BookJsonUrl(key);
  if (!url) return null;

  try {
    const res = await fetchWithTimeout(url, { method: 'GET' }, 15_000);
    if (!res.ok) return null;
    const json = await res.json();
    const normalized = normalizeR2BookPayload(json);
    if (normalized.totalPages > 0) {
      bookCache.set(key, normalized);
      void idbSet(key, normalized);
      return normalized;
    }
    return null;
  } catch {
    return null;
  }
}

/** Fetch a single 1-based page from the cached R2 book payload. */
export async function fetchBookPageFromR2(bookId, pageIndex) {
  const book = await fetchBookFromR2(bookId);
  if (!book) return null;
  const idx = Math.max(1, Number(pageIndex) || 1);
  const page = book.pages[idx - 1] || book.pages.find((p) => p.page_index === idx) || null;
  return page ? { page, totalPages: book.totalPages } : null;
}

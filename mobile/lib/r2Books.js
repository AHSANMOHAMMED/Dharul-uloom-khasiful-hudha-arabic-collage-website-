import { fetchWithTimeout, isConfigured, R2_PUBLIC_URL, SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from './supabase';
import { storage } from './storage';

const bookCache = new Map();
const dictCache = new Map();

/**
 * Matches scripts/upload_dictionary.py normalize_arabic() and src/lib/arabicNormalize.js
 * so tapped Arabic words match public.dictionary.arabic_plain.
 */
export function normalizeArabic(text) {
  return String(text || '')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/[ئى]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A]/g, '');
}

const ARABIC_RUN = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g;
const ARABIC_PUNCT = /[،؛؟٪-٭۔۝۞۩]/g;

export function cleanArabicWord(input) {
  const runs = String(input || '').replace(ARABIC_PUNCT, ' ').match(ARABIC_RUN);
  if (!runs) return '';
  return runs.join('').replace(/[٠-٩۰-۹]/g, '').slice(0, 40);
}

export function isArabicToken(input) {
  return cleanArabicWord(input).length > 0;
}

export const isR2Configured = Boolean(R2_PUBLIC_URL);

export function r2BookJsonUrl(bookId) {
  if (!bookId || !R2_PUBLIC_URL) return null;
  return `${R2_PUBLIC_URL}/books/${encodeURIComponent(String(bookId))}.json`;
}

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
 * Fetch and cache a Shamela JSON book from Cloudflare R2 (`books/{bookId}.json`).
 */
export async function fetchBookFromR2(bookId) {
  if (!bookId || !R2_PUBLIC_URL) return null;
  const key = String(bookId);
  if (bookCache.has(key)) return bookCache.get(key);

  try {
    const rawCached = await storage.getItem(`r2_book_${key}`);
    if (rawCached) {
      const parsed = JSON.parse(rawCached);
      if (parsed?.totalPages > 0) {
        bookCache.set(key, parsed);
        return parsed;
      }
    }
  } catch {
    /* ignore storage read errors */
  }

  const url = r2BookJsonUrl(key);
  if (!url) return null;

  try {
    const res = await fetchWithTimeout(url, { method: 'GET' });
    if (!res.ok) return null;
    const json = await res.json();
    const normalized = normalizeR2BookPayload(json);
    if (normalized.totalPages > 0) {
      bookCache.set(key, normalized);
      // Cache smaller books locally for offline reading (skip huge > 1.5MB payloads).
      try {
        const serialized = JSON.stringify(normalized);
        if (serialized.length < 1_500_000) {
          void storage.setItem(`r2_book_${key}`, serialized);
        }
      } catch {
        /* ignore quota */
      }
      return normalized;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Query `public.dictionary` (Arabic -> Tamil + Al-Mu'jam al-Waseet / classical Arabic definitions).
 */
export async function lookupWaseetDictionary(rawWord) {
  const cleanPlain = normalizeArabic(rawWord);
  if (!cleanPlain || !isConfigured || !supabase) return [];

  const { data: exact, error: exactErr } = await supabase
    .from('dictionary')
    .select('id, arabic_word, arabic_plain, tamil_meaning, arabic_definition')
    .eq('arabic_plain', cleanPlain)
    .limit(8);

  if (!exactErr && exact?.length) return exact;

  const { data: prefix, error: prefixErr } = await supabase
    .from('dictionary')
    .select('id, arabic_word, arabic_plain, tamil_meaning, arabic_definition')
    .ilike('arabic_plain', `${cleanPlain}%`)
    .limit(8);

  if (prefixErr) return [];
  return prefix || [];
}

/**
 * Unified Arabic word lookup:
 * 1. `public.dictionary` (Tamil + Al-Mu'jam al-Waseet Arabic definition)
 * 2. `translate-word` edge function (curated dictionary + AI fallback) or `lookup_arabic_word` RPC
 */
export async function lookupArabicWordFull(rawWord, context = '') {
  const word = cleanArabicWord(rawWord);
  if (!word) throw new Error('Enter one Arabic word.');

  const ctx = String(context || '').slice(0, 400);
  const cacheKey = `${word}:${ctx}`;
  if (dictCache.has(cacheKey)) return dictCache.get(cacheKey);

  const waseetPromise = lookupWaseetDictionary(word).catch(() => []);

  const curatedPromise = (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token || SUPABASE_ANON_KEY;
      const res = await fetchWithTimeout(`${SUPABASE_URL}/functions/v1/translate-word`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(ctx ? { word, context: ctx } : { word }),
      });
      if (res.ok) {
        const json = await res.json();
        return { ...(json || {}), results: json?.results || [] };
      }
    } catch {
      /* fall back to RPC */
    }
    try {
      const { data, error } = await supabase.rpc('lookup_arabic_word', { p_word: word, p_limit: 8 });
      if (error) throw error;
      return { ...(data || {}), results: data?.results || [], from: 'dictionary', fallback: true };
    } catch (e) {
      return { results: [], from: 'dictionary', fallback: true, note: e?.message };
    }
  })();

  const [waseetRows, curated] = await Promise.all([waseetPromise, curatedPromise]);

  const result = {
    word,
    normalized: normalizeArabic(word),
    waseet: waseetRows,
    results: curated?.results || [],
    from: curated?.from || 'dictionary',
    fallback: Boolean(curated?.fallback),
    unverified: Boolean(curated?.unverified),
    note: curated?.note || null,
  };

  dictCache.set(cacheKey, result);
  return result;
}

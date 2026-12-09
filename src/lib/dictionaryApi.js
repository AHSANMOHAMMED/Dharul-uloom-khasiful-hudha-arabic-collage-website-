import { supabase, isSupabaseConfigured, supabaseFunctionBaseUrl } from './supabaseClient';
import { normalizeArabic } from './arabicNormalize';
import { tx } from './tx';

/**
 * Arabic → Tamil + Arabic Lexicon (Al-Mu'jam al-Waseet) word lookup for the library reader.
 * Queries:
 * 1. translate-word edge function (if available) or lookup_arabic_word RPC (`dictionary_entries`)
 * 2. Supabase `public.dictionary` table (10k+ Tamil + Al-Mu'jam al-Waseet / Arabic definitions)
 */

export const LOOKUP_TIMEOUT_MS = 9_000;
export const dictionarySessionCache = new Map();

const ARABIC_RUN = /[؀-ۿݐ-ݿࢠ-ࣿ]+/g;
const ARABIC_PUNCT = /[،؛؟٪-٭۔۝۞۩]/g;

/** Keep only the Arabic letters + diacritics of a token (drops punctuation, digits, Latin). */
export function cleanArabicWord(input) {
  const runs = String(input || '').replace(ARABIC_PUNCT, ' ').match(ARABIC_RUN);
  if (!runs) return '';
  return runs.join('').replace(/[٠-٩۰-۹]/g, '').slice(0, 40);
}

export function isArabicWord(input) {
  return cleanArabicWord(input).length > 0;
}

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return AbortSignal.timeout(ms);
  return undefined;
}

async function viaRpc(word) {
  if (!isSupabaseConfigured || !supabase) throw new Error('Dictionary service is not configured.');
  // the shared client already aborts every request after 10 s (fetchWithTimeout)
  const { data, error } = await supabase.rpc('lookup_arabic_word', { p_word: word, p_limit: 8 });
  if (error) throw new Error(error.message);
  return { ...(data || {}), results: data?.results || [], from: 'dictionary' };
}

async function viaDictionaryTable(word) {
  if (!isSupabaseConfigured || !supabase) return [];
  const plain = normalizeArabic(word);
  if (!plain) return [];

  const candidates = [plain];
  if (plain.startsWith('ال') && plain.length > 3) {
    candidates.push(plain.slice(2));
  }

  const { data: exact, error: exactErr } = await supabase
    .from('dictionary')
    .select('id, arabic_word, arabic_plain, tamil_meaning, arabic_definition')
    .in('arabic_plain', candidates)
    .limit(10);

  let rows = !exactErr && exact?.length ? exact : [];
  if (rows.length === 0) {
    const stem = candidates[candidates.length - 1];
    const { data: prefix, error: prefixErr } = await supabase
      .from('dictionary')
      .select('id, arabic_word, arabic_plain, tamil_meaning, arabic_definition')
      .ilike('arabic_plain', `${stem}%`)
      .limit(8);
    if (!prefixErr && prefix?.length) rows = prefix;
  }

  return rows.map((row) => ({
    id: `lex-${row.id}`,
    arabic: row.arabic_word,
    tamil: row.tamil_meaning,
    arabic_definition: row.arabic_definition || '',
    source: 'lexicon',
    verified: true,
    match: row.arabic_plain === plain ? 'exact' : 'stem',
  }));
}

function mergeLookupResults(primaryResults = [], lexiconResults = []) {
  const merged = [];
  const seen = new Map();

  for (const item of [...primaryResults, ...lexiconResults]) {
    const key = `${normalizeArabic(item.arabic)}::${String(item.tamil || '').trim()}`;
    if (seen.has(key)) {
      const existing = seen.get(key);
      if (!existing.arabic_definition && item.arabic_definition) {
        existing.arabic_definition = item.arabic_definition;
      }
      continue;
    }
    const copy = { ...item };
    seen.set(key, copy);
    merged.push(copy);
  }
  return merged;
}

/**
 * Look up one Arabic word. Returns
 * { word, normalized, results:[...], from:'dictionary'|'ai', unverified?, note? }.
 */
export async function lookupArabicWord(rawWord, context = '') {
  const word = cleanArabicWord(rawWord);
  if (!word) throw new Error('Enter one Arabic word.');

  const ctx = String(context || '').slice(0, 400);
  const cacheKey = `${word}:${ctx}`;
  if (dictionarySessionCache.has(cacheKey)) {
    return dictionarySessionCache.get(cacheKey);
  }

  const lexiconPromise = viaDictionaryTable(word).catch(() => []);
  let primaryResult = null;

  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (supabaseFunctionBaseUrl && anonKey) {
    let token = anonKey;
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) token = data.session.access_token;
    } catch {
      /* not signed in — anon key */
    }
    let res = null;
    try {
      res = await fetch(`${supabaseFunctionBaseUrl.replace(/\/$/, '')}/functions/v1/translate-word`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: anonKey },
        body: JSON.stringify({ word, context: ctx }),
        signal: timeoutSignal(LOOKUP_TIMEOUT_MS),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError') throw new Error('The lookup timed out. Please try again.');
      res = null; // network / CORS: fall back to the dictionary RPC
    }
    if (res?.ok) {
      const body = await res.json();
      primaryResult = { ...body, results: body?.results || [] };
    } else if (res && res.status === 400) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error || 'Enter one Arabic word.');
    }
  }

  if (!primaryResult) {
    const [rpcSettled, lexSettled] = await Promise.allSettled([viaRpc(word), lexiconPromise]);
    const rpcData = rpcSettled.status === 'fulfilled' ? rpcSettled.value : null;
    const lexRows = lexSettled.status === 'fulfilled' ? lexSettled.value : [];
    if (!rpcData && lexRows.length === 0 && rpcSettled.status === 'rejected') {
      throw rpcSettled.reason;
    }
    const merged = mergeLookupResults(rpcData?.results || [], lexRows);
    const result = {
      ...(rpcData || { word, normalized: normalizeArabic(word), from: 'dictionary' }),
      results: merged,
    };
    dictionarySessionCache.set(cacheKey, result);
    return result;
  }

  const lexRows = await lexiconPromise;
  const result = {
    ...primaryResult,
    results: mergeLookupResults(primaryResult.results, lexRows),
  };
  dictionarySessionCache.set(cacheKey, result);
  return result;
}

/** Localised part-of-speech label (literal tx() calls so the Tamil extractor sees them). */
export function posLabel(pos) {
  switch (pos) {
    case 'noun':
      return tx('اسم', 'Noun');
    case 'verb':
      return tx('فعل', 'Verb');
    case 'particle':
      return tx('حرف', 'Particle');
    case 'adjective':
      return tx('صفة', 'Adjective');
    case 'phrase':
      return tx('عبارة', 'Phrase');
    case 'name':
      return tx('اسم علم', 'Proper name');
    case 'other':
      return tx('أخرى', 'Other');
    default:
      return pos || '';
  }
}

export { normalizeArabic };

import { supabase, isSupabaseConfigured } from '../supabaseClient';
import { normalizeArabic } from './arabic';

const dictCache = new Map();

/**
 * Normalize tapped Arabic word and query Supabase `dictionary`
 * (exact match on `arabic_plain`, with prefix fallback `.ilike`).
 */
export async function lookupArabicWord(rawWord) {
  const cleanWord = normalizeArabic(rawWord);
  if (!cleanWord) return [];
  if (dictCache.has(cleanWord)) return dictCache.get(cleanWord);
  if (!isSupabaseConfigured || !supabase) return [];

  const { data: exact, error: exactErr } = await supabase
    .from('dictionary')
    .select('id, arabic_word, arabic_plain, tamil_meaning, arabic_definition')
    .eq('arabic_plain', cleanWord)
    .limit(10);

  if (!exactErr && exact?.length) {
    dictCache.set(cleanWord, exact);
    return exact;
  }

  const { data: prefix, error: prefixErr } = await supabase
    .from('dictionary')
    .select('id, arabic_word, arabic_plain, tamil_meaning, arabic_definition')
    .ilike('arabic_plain', `${cleanWord}%`)
    .limit(10);

  if (prefixErr) throw new Error(prefixErr.message);
  const rows = prefix || [];
  dictCache.set(cleanWord, rows);
  return rows;
}

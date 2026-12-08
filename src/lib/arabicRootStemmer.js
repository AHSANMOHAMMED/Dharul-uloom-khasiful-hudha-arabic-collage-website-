import { normalizeArabic } from './arabicNormalize';

const PREFIXES = ['وبال', 'فبال', 'كال', 'وال', 'فال', 'بال', 'لل', 'ال', 'و', 'ف', 'ب', 'ك', 'ل', 'س', 'ي', 'ت', 'ن', 'ا', 'م'];
const SUFFIXES = ['تما', 'تكم', 'هما', 'كم', 'كن', 'هم', 'هن', 'نا', 'ها', 'ون', 'ين', 'ان', 'ات', 'وا', 'تم', 'تن', 'يه', 'ه', 'ي', 'ك', 'ت', 'ا', 'ن'];
const INFIXES = new Set(['ا', 'و', 'ي', 'ت', 'ن', 'م', 'س']);

/** Strip Tashkeel/Tatweel and normalize Arabic letters. */
export function stripArabicDiacritics(input) {
  return normalizeArabic(input);
}

/**
 * Lightweight ISRI-inspired 3-letter Arabic root extractor for instant
 * client-side root display and dictionary fallback.
 */
export function extractArabicRoot(rawWord) {
  let w = stripArabicDiacritics(rawWord);
  if (w.length <= 3) return w;

  for (const p of PREFIXES) {
    if (w.startsWith(p) && w.length - p.length >= 3) {
      w = w.slice(p.length);
      break;
    }
  }
  for (const s of SUFFIXES) {
    if (w.endsWith(s) && w.length - s.length >= 3) {
      w = w.slice(0, w.length - s.length);
      break;
    }
  }
  if (w.length <= 3) return w;

  if (w.length === 6 && w.startsWith('است')) return w.slice(3);
  if (w.length === 5 && w.startsWith('ان')) return w.slice(2);
  if (w.length === 5 && w[0] === 'ا' && w[2] === 'ت') return w[1] + w.slice(3);
  if (w.length === 5 && w.startsWith('م') && w[3] === 'و') return w[1] + w[2] + w[4];
  if (w.length === 4 && w[1] === 'ا') return w[0] + w[2] + w[3];
  if (w.length === 4 && INFIXES.has(w[2])) return w[0] + w[1] + w[3];
  if (w.length === 4 && (w[0] === 'م' || w[0] === 'ت')) return w.slice(1);

  const stripped = [...w].filter((ch, idx) => idx === 0 || !INFIXES.has(ch));
  if (stripped.length >= 3) return stripped.slice(0, 3).join('');
  return w.slice(0, 3);
}

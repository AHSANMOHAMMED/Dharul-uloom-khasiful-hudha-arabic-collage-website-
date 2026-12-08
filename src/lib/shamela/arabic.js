import { normalizeArabic as coreNormalizeArabic } from '../arabicNormalize';

/**
 * Matches scripts/upload_dictionary.py normalize_arabic() exactly so tapped
 * Arabic words always match dictionary.arabic_plain.
 */
export function normalizeArabic(text) {
  return coreNormalizeArabic(text);
}

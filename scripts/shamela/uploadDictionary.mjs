#!/usr/bin/env node
/**
 * Bulk-upsert Arabic -> Tamil/Arabic dictionary entries into Supabase `arabic_dictionary`.
 *
 * Usage:
 *   node scripts/shamela/uploadDictionary.mjs --file /path/to/dictionary.json [--batch 500]
 *
 * Expected JSON array items:
 *   { "word": "كَتَبَ", "root": "كتب", "tamil": "எழுதினான்", "english": "wrote", "part_of_speech": "verb", "verified": true }
 *
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from `.env.scripts`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

function normalizeArabic(text) {
  return String(text || '')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/[ئى]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A]/g, '');
}

async function loadEnvFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    /* ignore */
  }
}

async function main() {
  await loadEnvFile(path.resolve('.env.scripts'));
  const fileIdx = process.argv.indexOf('--file');
  const batchIdx = process.argv.indexOf('--batch');
  const filePath = fileIdx !== -1 ? process.argv[fileIdx + 1] : null;
  const batchSize = batchIdx !== -1 ? Math.max(50, Number(process.argv[batchIdx + 1]) || 500) : 500;

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.scripts');
    process.exit(1);
  }
  if (!filePath) {
    console.error('Provide --file /path/to/dictionary.json');
    process.exit(1);
  }

  const raw = JSON.parse(await fs.readFile(path.resolve(filePath), 'utf8'));
  const items = Array.isArray(raw) ? raw : [];
  const rows = items
    .map((item) => {
      const arabic = String(item.arabic || item.word || '').trim();
      const normalized = normalizeArabic(arabic);
      const tamil = String(item.tamil || item.meaning_ta || '').trim();
      if (!arabic || !normalized || !tamil) return null;
      return {
        arabic,
        normalized,
        root: item.root || item.root_word ? normalizeArabic(item.root || item.root_word) : null,
        part_of_speech: item.part_of_speech || 'other',
        tamil,
        english: item.english ? String(item.english).trim() : null,
        example_ar: item.example_ar ? String(item.example_ar).trim() : null,
        example_ta: item.example_ta ? String(item.example_ta).trim() : null,
        source: item.source || 'import',
        verified: Boolean(item.verified ?? true),
      };
    })
    .filter(Boolean);

  console.log(`Uploading ${rows.length} dictionary entries in batches of ${batchSize}...`);
  let uploaded = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const res = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/arabic_dictionary`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Batch ${i} failed (${res.status}): ${txt.slice(0, 300)}`);
    }
    uploaded += chunk.length;
    console.log(`✓ ${uploaded}/${rows.length}`);
  }
  console.log('Dictionary upload complete.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

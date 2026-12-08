#!/usr/bin/env node
/**
 * Bulk-upload Shamela book JSON files (Gzip-compressed) to Cloudflare R2
 * at `books/{book_id}.json`, and optionally upsert book metadata into Supabase.
 *
 * Usage:
 *   node scripts/shamela/uploadToR2.mjs --dir /path/to/books-json [--sync-db] [--concurrency 6]
 *   node scripts/shamela/uploadToR2.mjs --file /path/to/123.json [--id 123] [--sync-db]
 *
 * Reads credentials from `.env.scripts` (never `.env.local` / client env).
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

function loadEnvFile(filePath) {
  return fs.readFile(filePath, 'utf8')
    .then((raw) => {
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
    })
    .catch(() => {});
}

function hmac(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest();
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function putObjectSigV4({ endpoint, bucket, accessKeyId, secretAccessKey, key, body }) {
  const url = new URL(`${endpoint.replace(/\/+$/, '')}/${bucket}/${key.replace(/^\/+/, '')}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const payloadHash = sha256Hex(body);

  const headers = {
    'cache-control': 'public, max-age=31536000, immutable',
    'content-encoding': 'gzip',
    'content-type': 'application/json; charset=utf-8',
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [
    'PUT',
    url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(url.toString(), { method: 'PUT', headers, body });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 PUT ${key} failed (${res.status}): ${errText.slice(0, 300)}`);
  }
}

async function upsertBookMetadata({ supabaseUrl, serviceKey, bookId, parsed }) {
  const pages = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.pages)
      ? parsed.pages
      : Array.isArray(parsed?.book?.pages)
        ? parsed.book.pages
        : [];
  const meta = parsed?.book || parsed || {};
  const row = {
    shamela_id: Number.isFinite(Number(bookId)) ? Number(bookId) : null,
    title_ar: String(meta.title_ar || meta.title || `Book ${bookId}`).trim(),
    title_en: meta.title_en ? String(meta.title_en).trim() : null,
    author: meta.author ? String(meta.author).trim() : null,
    categories: Array.isArray(meta.categories) ? meta.categories : meta.category ? [String(meta.category)] : [],
    language: meta.language || 'ar',
    pages: Number(meta.total_pages || meta.pages_count || pages.length) || null,
  };
  const res = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/books?on_conflict=shamela_id`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Supabase books upsert failed (${res.status}): ${txt.slice(0, 200)}`);
  }
}

function parseArgs(argv) {
  const out = { concurrency: 6, syncDb: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') out.dir = argv[++i];
    else if (a === '--file') out.file = argv[++i];
    else if (a === '--id') out.id = argv[++i];
    else if (a === '--concurrency') out.concurrency = Math.max(1, Number(argv[++i]) || 6);
    else if (a === '--sync-db') out.syncDb = true;
  }
  return out;
}

async function main() {
  await loadEnvFile(path.resolve('.env.scripts'));
  const args = parseArgs(process.argv);
  const endpoint = process.env.R2_ENDPOINT;
  const bucket = process.env.R2_BUCKET || 'shamela-books';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!endpoint || !accessKeyId || !secretAccessKey) {
    console.error('Missing R2_ENDPOINT, R2_ACCESS_KEY_ID, or R2_SECRET_ACCESS_KEY in .env.scripts');
    process.exit(1);
  }
  if (args.syncDb && (!supabaseUrl || !serviceKey)) {
    console.error('--sync-db requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.scripts');
    process.exit(1);
  }

  let files = [];
  if (args.file) {
    files = [path.resolve(args.file)];
  } else if (args.dir) {
    const entries = await fs.readdir(path.resolve(args.dir));
    files = entries.filter((f) => f.endsWith('.json')).map((f) => path.resolve(args.dir, f));
  } else {
    console.error('Provide --dir <folder> or --file <book.json>');
    process.exit(1);
  }

  console.log(`Uploading ${files.length} book JSON file(s) to R2 bucket "${bucket}" (gzip, concurrency=${args.concurrency})...`);
  let ok = 0;
  let failed = 0;

  for (let i = 0; i < files.length; i += args.concurrency) {
    const batch = files.slice(i, i + args.concurrency);
    await Promise.all(
      batch.map(async (filePath) => {
        const bookId = args.id || path.basename(filePath, '.json');
        const key = `books/${bookId}.json`;
        try {
          const raw = await fs.readFile(filePath, 'utf8');
          const parsed = JSON.parse(raw);
          const gz = zlib.gzipSync(Buffer.from(raw, 'utf8'), { level: 9 });
          await putObjectSigV4({ endpoint, bucket, accessKeyId, secretAccessKey, key, body: gz });
          if (args.syncDb) {
            await upsertBookMetadata({ supabaseUrl, serviceKey, bookId, parsed });
          }
          ok++;
          console.log(`✓ ${key} (${(raw.length / 1024).toFixed(1)} KB -> ${(gz.length / 1024).toFixed(1)} KB gzip)`);
        } catch (err) {
          failed++;
          console.error(`✗ ${key}: ${err.message}`);
        }
      }),
    );
  }

  console.log(`Done. Uploaded: ${ok}, Failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

main();

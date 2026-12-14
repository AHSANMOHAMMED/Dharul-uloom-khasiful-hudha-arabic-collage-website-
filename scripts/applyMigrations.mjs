#!/usr/bin/env node
/**
 * Apply pending Supabase SQL migrations (0008–0010) via direct Postgres connection.
 *
 * Usage:
 *   DATABASE_URL="postgresql://postgres:PASSWORD@db.REF.supabase.co:5432/postgres" node scripts/applyMigrations.mjs
 *   node scripts/applyMigrations.mjs --from 0008
 *
 * Requires DATABASE_URL or DIRECT_URL in .env (loaded via dotenv). Falls back to
 * SUPABASE_DB_PASSWORD with a project ref from SUPABASE_PROJECT_REF,
 * SUPABASE_URL/VITE_SUPABASE_URL, or the linked Supabase CLI project.
 */
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, '..', 'supabase', 'migrations');

const fromArg = process.argv.find((a) => a.startsWith('--from='));
const fromPrefix = fromArg ? fromArg.split('=')[1] : '0008';

function linkedProjectRef() {
  const tempDir = join(__dirname, '..', 'supabase', '.temp');
  try {
    const ref = readFileSync(join(tempDir, 'project-ref'), 'utf8').trim();
    if (ref) return ref;
  } catch {
    // Not linked via the Supabase CLI.
  }
  try {
    return JSON.parse(readFileSync(join(tempDir, 'linked-project.json'), 'utf8')).ref || null;
  } catch {
    return null;
  }
}

function resolveProjectRef() {
  if (process.env.SUPABASE_PROJECT_REF) return process.env.SUPABASE_PROJECT_REF.trim();

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const fromUrl = url && url.match(/^https?:\/\/([a-z0-9-]+)\.supabase\.co\/?$/i);
  return (fromUrl && fromUrl[1]) || linkedProjectRef();
}

const projectRef = process.env.SUPABASE_DB_PASSWORD ? resolveProjectRef() : null;
const connectionString =
  process.env.DIRECT_URL ||
  process.env.DATABASE_URL ||
  (process.env.SUPABASE_DB_PASSWORD && projectRef
    ? `postgresql://postgres:${encodeURIComponent(process.env.SUPABASE_DB_PASSWORD)}@db.${projectRef}.supabase.co:5432/postgres`
    : null);

if (!connectionString) {
  console.error(
    process.env.SUPABASE_DB_PASSWORD
      ? 'Could not determine the Supabase project ref. Set SUPABASE_PROJECT_REF or SUPABASE_URL/VITE_SUPABASE_URL, run `supabase link`, or set DATABASE_URL/DIRECT_URL in .env'
      : 'Set DATABASE_URL, DIRECT_URL, or SUPABASE_DB_PASSWORD in .env'
  );
  process.exit(1);
}

const files = readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .filter((f) => f >= `${fromPrefix}_`);

async function main() {
  const client = new pg.Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  console.log(`Connected. Applying ${files.length} migration file(s)...`);

  await client.query(`
    create table if not exists public._local_migration_log (
      filename text primary key,
      applied_at timestamptz not null default now()
    );
  `);

  for (const file of files) {
    const { rows } = await client.query(
      'select 1 from public._local_migration_log where filename = $1',
      [file]
    );
    if (rows.length) {
      console.log(`⏭  skip ${file} (already applied)`);
      continue;
    }

    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    console.log(`▶  applying ${file}...`);
    try {
      await client.query(sql);
      await client.query('insert into public._local_migration_log (filename) values ($1)', [file]);
      console.log(`✅ ${file}`);
    } catch (err) {
      console.error(`❌ ${file}:`, err.message);
      await client.end();
      process.exit(1);
    }
  }

  await client.end();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

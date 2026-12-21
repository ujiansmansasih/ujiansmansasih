#!/usr/bin/env node
/**
 * Migrasi penuh Supabase (Database + Storage bucket `exam-images`)
 * dari project lama ke project baru, termasuk rewrite URL Storage lama -> baru.
 *
 * Cara pakai:
 *   set OLD_SUPABASE_URL=https://xxx.supabase.co
 *   set OLD_SUPABASE_SERVICE_ROLE_KEY=...
 *   set NEW_SUPABASE_URL=https://yyy.supabase.co
 *   set NEW_SUPABASE_SERVICE_ROLE_KEY=...
 *   node scripts/migrate-supabase-data.mjs
 *
 * Opsi:
 *   --skip-clean   Jangan hapus seed data di DB target sebelum insert
 *   --skip-storage Lewati migrasi bucket exam-images
 *   --skip-db      Lewati migrasi tabel database
 */

import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';

const BUCKET = 'exam-images';
const PAGE_SIZE = 500;
const INSERT_BATCH_SIZE = 200;

// Urutan parent -> child agar foreign key terpenuhi saat insert
const TABLES_INSERT_ORDER = [
  { name: 'users', pk: 'id' },
  { name: 'exams', pk: 'id' },
  { name: 'config', pk: 'id' },
  { name: 'master_data', pk: 'id' },
  { name: 'images', pk: 'id' },
  { name: 'logs', pk: 'id' },
  { name: 'question_bank', pk: 'id' },
  { name: 'questions', pk: 'id' },
  { name: 'responses', pk: 'id' },
  { name: 'kisi_kisi', pk: 'id', onConflict: 'kisi_id', omitId: true },
  { name: 'supervisi_ujian', pk: 'id' },
  { name: 'user_device_telemetry', pk: 'user_id' },
];

function loadDotEnvIfPresent(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function rewriteSupabaseUrls(value, oldOrigin, newOrigin) {
  if (typeof value === 'string') {
    return value.includes(oldOrigin) ? value.split(oldOrigin).join(newOrigin) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteSupabaseUrls(item, oldOrigin, newOrigin));
  }
  if (value && typeof value === 'object') {
    const next = {};
    for (const [k, v] of Object.entries(value)) {
      next[k] = rewriteSupabaseUrls(v, oldOrigin, newOrigin);
    }
    return next;
  }
  return value;
}

async function listAllStorageFiles(client, bucket, prefix = '') {
  const files = [];
  let offset = 0;
  const limit = 100;

  while (true) {
    const { data, error } = await client.storage.from(bucket).list(prefix, {
      limit,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error(`Gagal list storage "${prefix}": ${error.message}`);
    if (!data || data.length === 0) break;

    for (const entry of data) {
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      // Di Supabase Storage, folder tidak memiliki id/metadata
      if (entry.id === null) {
        const nested = await listAllStorageFiles(client, bucket, fullPath);
        files.push(...nested);
      } else {
        files.push({
          path: fullPath,
          mimetype: entry.metadata?.mimetype || 'application/octet-stream',
        });
      }
    }

    if (data.length < limit) break;
    offset += limit;
  }

  return files;
}

async function withRetry(fn, label, maxAttempts = 4) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        const delayMs = 1000 * attempt;
        console.warn(`  [Retry ${attempt}/${maxAttempts - 1}] ${label}: ${err.message}`);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastErr;
}

async function migrateStorage(oldClient, newClient) {
  console.log(`\n=== 1. Migrasi Storage Bucket "${BUCKET}" ===`);

  const { data: buckets, error: listBucketsErr } = await newClient.storage.listBuckets();
  if (listBucketsErr) {
    throw new Error(`Gagal memeriksa bucket di project baru: ${listBucketsErr.message}`);
  }

  const exists = buckets?.some((b) => b.name === BUCKET);
  if (!exists) {
    const { error: createErr } = await newClient.storage.createBucket(BUCKET, {
      public: true,
    });
    if (createErr) {
      throw new Error(`Gagal membuat bucket "${BUCKET}" di project baru: ${createErr.message}`);
    }
    console.log(`Bucket "${BUCKET}" (public) berhasil dibuat di project baru.`);
  } else {
    console.log(`Bucket "${BUCKET}" sudah ada di project baru.`);
  }

  const [oldFiles, existingNewFiles] = await Promise.all([
    listAllStorageFiles(oldClient, BUCKET),
    listAllStorageFiles(newClient, BUCKET),
  ]);
  const existingSet = new Set(existingNewFiles.map((f) => f.path));
  const pendingFiles = oldFiles.filter((f) => !existingSet.has(f.path));

  console.log(
    `Ditemukan ${oldFiles.length} file di bucket lama (${existingSet.size} sudah ada di target, ${pendingFiles.length} perlu disalin).`
  );

  const CONCURRENCY = 5;
  let completed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < pendingFiles.length) {
      const file = pendingFiles[cursor++];
      await withRetry(async () => {
        const { data: blob, error: dlErr } = await oldClient.storage.from(BUCKET).download(file.path);
        if (dlErr) {
          throw new Error(`Gagal download "${file.path}": ${dlErr.message}`);
        }
        const buffer = Buffer.from(await blob.arrayBuffer());
        const { error: ulErr } = await newClient.storage.from(BUCKET).upload(file.path, buffer, {
          upsert: true,
          contentType: file.mimetype,
        });
        if (ulErr) {
          throw new Error(`Gagal upload "${file.path}": ${ulErr.message}`);
        }
      }, file.path);

      completed++;
      if (completed % 25 === 0 || completed === pendingFiles.length) {
        console.log(`  Storage progress: ${existingSet.size + completed}/${oldFiles.length}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  console.log(`Storage selesai: ${oldFiles.length} file tersedia di project baru.`);
}

async function clearTargetTables(newClient) {
  console.log('\n=== 2. Membersihkan seed data di DB baru ===');
  const reverseOrder = [...TABLES_INSERT_ORDER].reverse();
  for (const { name: table, pk } of reverseOrder) {
    const sentinel = pk === 'id' ? '00000000-0000-0000-0000-000000000000' : '__never_match__';
    const { error } = await newClient.from(table).delete().neq(pk, sentinel);
    if (error) {
      throw new Error(`Gagal membersihkan tabel "${table}": ${error.message}`);
    }
    console.log(`  Cleared: ${table}`);
  }
}

async function migrateTables(oldClient, newClient, oldOrigin, newOrigin, onlyTables = null) {
  console.log('\n=== 3. Migrasi Data Tabel PostgreSQL ===');

  const tablesToMigrate = onlyTables
    ? TABLES_INSERT_ORDER.filter((t) => onlyTables.has(t.name))
    : TABLES_INSERT_ORDER;

  for (const { name: table, pk, onConflict, omitId } of tablesToMigrate) {
    let offset = 0;
    let totalRows = 0;

    while (true) {
      const { data: rows, error: fetchErr } = await oldClient
        .from(table)
        .select('*')
        .order(pk, { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (fetchErr) {
        throw new Error(`Gagal membaca tabel "${table}" (offset ${offset}): ${fetchErr.message}`);
      }
      if (!rows || rows.length === 0) break;

      const transformedRows = rows.map((row) => {
        const rewritten = rewriteSupabaseUrls(row, oldOrigin, newOrigin);
        if (omitId) {
          const { id: _ignored, ...rest } = rewritten;
          return rest;
        }
        return rewritten;
      });

      for (let i = 0; i < transformedRows.length; i += INSERT_BATCH_SIZE) {
        const batch = transformedRows.slice(i, i + INSERT_BATCH_SIZE);
        const { error: upsertErr } = await newClient
          .from(table)
          .upsert(batch, { onConflict: onConflict || pk });
        if (upsertErr) {
          throw new Error(`Gagal menulis ke tabel "${table}": ${upsertErr.message}`);
        }
      }

      totalRows += rows.length;
      if (rows.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }

    console.log(`  ${table}: ${totalRows} baris dipindahkan.`);
  }
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const skipClean = args.has('--skip-clean');
  const skipStorage = args.has('--skip-storage');
  const skipDb = args.has('--skip-db');
  const onlyArg = rawArgs.find((a) => a.startsWith('--only='));
  const onlyTables = onlyArg
    ? new Set(onlyArg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean))
    : null;

  const envLocal = loadDotEnvIfPresent(path.resolve(process.cwd(), '.env.local'));
  const envMigrate = loadDotEnvIfPresent(path.resolve(process.cwd(), '.env.migrate'));

  const oldUrl = (
    process.env.OLD_SUPABASE_URL ||
    envMigrate.OLD_SUPABASE_URL ||
    envLocal.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();
  const oldKey = (
    process.env.OLD_SUPABASE_SERVICE_ROLE_KEY ||
    envMigrate.OLD_SUPABASE_SERVICE_ROLE_KEY ||
    envLocal.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  const newUrl = (
    process.env.NEW_SUPABASE_URL ||
    envMigrate.NEW_SUPABASE_URL ||
    ''
  ).trim();
  const newKey = (
    process.env.NEW_SUPABASE_SERVICE_ROLE_KEY ||
    envMigrate.NEW_SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();

  if (!oldUrl || !oldKey || !newUrl || !newKey) {
    console.error(
      'Error: Pastikan OLD_SUPABASE_URL, OLD_SUPABASE_SERVICE_ROLE_KEY, NEW_SUPABASE_URL, dan NEW_SUPABASE_SERVICE_ROLE_KEY sudah diisi.'
    );
    process.exit(1);
  }

  const oldOrigin = new URL(oldUrl).origin;
  const newOrigin = new URL(newUrl).origin;

  if (oldOrigin === newOrigin) {
    console.error('Error: OLD_SUPABASE_URL dan NEW_SUPABASE_URL tidak boleh sama!');
    process.exit(1);
  }

  console.log(`Sumber : ${oldOrigin}`);
  console.log(`Target : ${newOrigin}`);

  const oldClient = createClient(oldUrl, oldKey, { auth: { persistSession: false } });
  const newClient = createClient(newUrl, newKey, { auth: { persistSession: false } });

  if (!skipStorage) {
    await migrateStorage(oldClient, newClient);
  }
  if (!skipDb) {
    if (!skipClean) {
      await clearTargetTables(newClient);
    }
    await migrateTables(oldClient, newClient, oldOrigin, newOrigin, onlyTables);
  }

  console.log('\nMigrasi Supabase selesai dengan sukses.');
}

main().catch((err) => {
  console.error('\nMigrasi gagal:', err.message);
  process.exit(1);
});

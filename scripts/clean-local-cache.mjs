import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';

const targets = [
  '.next',
  '.turbo',
  'out',
  'build',
  'tsconfig.tsbuildinfo',
];

async function removeTarget(target) {
  const abs = path.resolve(process.cwd(), target);
  if (!existsSync(abs)) {
    return { target, removed: false };
  }

  await rm(abs, { recursive: true, force: true });
  return { target, removed: true };
}

async function main() {
  const results = [];
  for (const target of targets) {
    // Hapus cache build/dev yang aman dibuat ulang.
    // Tidak menyentuh source code, migration, atau data penting.
    // eslint-disable-next-line no-await-in-loop
    const r = await removeTarget(target);
    results.push(r);
  }

  const removed = results.filter((r) => r.removed).map((r) => r.target);
  const skipped = results.filter((r) => !r.removed).map((r) => r.target);

  console.log('[clean:local] Selesai membersihkan cache lokal.');
  console.log(`[clean:local] Removed (${removed.length}): ${removed.join(', ') || '-'}`);
  console.log(`[clean:local] Skipped (${skipped.length}): ${skipped.join(', ') || '-'}`);
}

main().catch((err) => {
  console.error('[clean:local] Gagal:', err);
  process.exitCode = 1;
});

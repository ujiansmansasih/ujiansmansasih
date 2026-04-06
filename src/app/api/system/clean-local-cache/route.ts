// src/app/api/system/clean-local-cache/route.ts
// POST: Bersihkan cache lokal server (aman, tidak menyentuh source code / data ujian).

import path from 'node:path';
import { readdir, rm, stat } from 'node:fs/promises';
import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';

type CacheTarget = {
  key: string;
  label: string;
  relPath: string;
};

type TargetSummary = {
  key: string;
  label: string;
  relPath: string;
  exists: boolean;
  sizeBytes: number;
  removed: boolean;
  error?: string;
};

const CACHE_TARGETS: CacheTarget[] = [
  { key: 'next_cache', label: '.next/cache', relPath: '.next/cache' },
  { key: 'turbo_cache', label: '.turbo', relPath: '.turbo' },
  { key: 'ts_build_info', label: 'tsconfig.tsbuildinfo', relPath: 'tsconfig.tsbuildinfo' },
];

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

async function getSizeBytes(targetPath: string): Promise<number> {
  try {
    const info = await stat(targetPath);
    if (info.isFile()) return info.size;
    if (info.isDirectory()) {
      const entries = await readdir(targetPath, { withFileTypes: true });
      let total = 0;
      for (const entry of entries) {
        total += await getSizeBytes(path.join(targetPath, entry.name));
      }
      return total;
    }
    return 0;
  } catch {
    return 0;
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

function ensureInsideProject(projectRoot: string, absolutePath: string) {
  const normalizedRoot = path.resolve(projectRoot);
  const normalizedTarget = path.resolve(absolutePath);
  if (normalizedTarget === normalizedRoot) return;
  if (!normalizedTarget.startsWith(normalizedRoot + path.sep)) {
    throw new Error(`Target path keluar project root: ${absolutePath}`);
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = String(body?.userID || '').trim();
    const token = String(body?.token || '').trim();
    const dryRun = body?.dryRun !== false;

    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const allowed = await verifyAdmin(userID, token);
    if (!allowed) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    const projectRoot = process.cwd();
    const targetSummaries: TargetSummary[] = [];

    for (const target of CACHE_TARGETS) {
      const absPath = path.resolve(projectRoot, target.relPath);
      ensureInsideProject(projectRoot, absPath);

      const exists = await pathExists(absPath);
      const sizeBytes = exists ? await getSizeBytes(absPath) : 0;
      const summary: TargetSummary = {
        key: target.key,
        label: target.label,
        relPath: target.relPath,
        exists,
        sizeBytes,
        removed: false,
      };

      if (!dryRun && exists) {
        try {
          await rm(absPath, { recursive: true, force: true });
          summary.removed = true;
        } catch (err) {
          summary.error = String(err);
        }
      }

      targetSummaries.push(summary);
    }

    const reclaimBytes = targetSummaries.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
    const removedCount = targetSummaries.filter((t) => t.removed).length;
    const errorCount = targetSummaries.filter((t) => Boolean(t.error)).length;

    return NextResponse.json({
      success: true,
      dryRun,
      summary: {
        targets: targetSummaries,
        reclaimBytes,
        removedCount,
        errorCount,
      },
      message: dryRun
        ? 'Preview cache lokal selesai.'
        : `Pembersihan cache lokal selesai. ${removedCount} target dibersihkan.`,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` }, { status: 500 });
  }
}

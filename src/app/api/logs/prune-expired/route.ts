// src/app/api/logs/prune-expired/route.ts
// POST: Hapus log kadaluarsa untuk menghemat storage Supabase.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { isViolationEvent, parseExamLog } from '@/lib/exam-log';

type LogRow = {
  log_id: string;
  violation_count: number | null;
  details: string | null;
  created_at: string;
};

type PruneSummary = {
  scanned: number;
  skippedInvalidDate: number;
  candidates: number;
  candidatesViolation: number;
  candidatesNonViolation: number;
  deleted: number;
  deleteErrors: number;
  retentionViolationDays: number;
  retentionNonViolationDays: number;
};

const PAGE_SIZE = 1000;

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function normalizeRetentionDays(input: unknown, fallback: number, min: number, max: number): number {
  const n = Number(input);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function isLegacyViolationLog(row: LogRow): boolean {
  const lower = String(row.details || '').toLowerCase();
  if (!lower) return Number(row.violation_count || 0) > 0;

  if (lower.startsWith('import_soal|')) return false;
  if (lower.includes('audit_distribusi')) return false;
  if (lower.includes('dipaksa selesai')) return false;
  if (lower.includes('di-reset')) return false;
  if (lower.includes('auto-sync dengan')) return false;

  if (lower.includes('pindah tab')) return true;
  if (lower.includes('pelanggaran')) return true;
  if (lower.includes('curang')) return true;

  return Number(row.violation_count || 0) > 0;
}

function classifyViolation(row: LogRow): boolean {
  const parsed = parseExamLog(row.details);
  if (parsed) return isViolationEvent(parsed);
  return isLegacyViolationLog(row);
}

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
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

    const retentionViolationDays = normalizeRetentionDays(body?.retentionViolationDays, 120, 30, 730);
    const retentionNonViolationDays = normalizeRetentionDays(body?.retentionNonViolationDays, 30, 7, 365);
    const violationCutoffMs = Date.now() - retentionViolationDays * 24 * 60 * 60 * 1000;
    const nonViolationCutoffMs = Date.now() - retentionNonViolationDays * 24 * 60 * 60 * 1000;

    const summary: PruneSummary = {
      scanned: 0,
      skippedInvalidDate: 0,
      candidates: 0,
      candidatesViolation: 0,
      candidatesNonViolation: 0,
      deleted: 0,
      deleteErrors: 0,
      retentionViolationDays,
      retentionNonViolationDays,
    };

    const candidateIds: string[] = [];

    let from = 0;
    while (true) {
      const to = from + PAGE_SIZE - 1;
      const { data, error } = await supabaseAdmin
        .from('logs')
        .select('log_id, violation_count, details, created_at')
        .order('created_at', { ascending: true })
        .order('log_id', { ascending: true })
        .range(from, to);

      if (error) {
        return NextResponse.json({ success: false, message: `Gagal membaca log: ${error.message}` }, { status: 500 });
      }

      const rows = (Array.isArray(data) ? data : []) as LogRow[];
      if (rows.length === 0) break;

      for (const row of rows) {
        summary.scanned += 1;

        const createdMs = new Date(row.created_at).getTime();
        if (!Number.isFinite(createdMs)) {
          summary.skippedInvalidDate += 1;
          continue;
        }

        const isViolation = classifyViolation(row);
        const cutoffMs = isViolation ? violationCutoffMs : nonViolationCutoffMs;
        if (createdMs >= cutoffMs) continue;

        candidateIds.push(row.log_id);
        summary.candidates += 1;
        if (isViolation) summary.candidatesViolation += 1;
        else summary.candidatesNonViolation += 1;
      }

      if (rows.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }

    if (!dryRun && candidateIds.length > 0) {
      const batches = chunkArray(candidateIds, 150);
      for (const ids of batches) {
        const { error } = await supabaseAdmin
          .from('logs')
          .delete()
          .in('log_id', ids);

        if (error) {
          summary.deleteErrors += ids.length;
          continue;
        }
        summary.deleted += ids.length;
      }
    }

    return NextResponse.json({
      success: true,
      dryRun,
      summary,
      message: dryRun
        ? 'Preview prune selesai. Tidak ada data yang dihapus.'
        : `Prune selesai. ${summary.deleted} log dihapus.`,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` }, { status: 500 });
  }
}

// src/app/api/logs/cleanup-legacy/route.ts
// POST: Normalisasi log legacy agar statistik pelanggaran bersih.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { encodeExamLog, isViolationEvent, parseExamLog } from '@/lib/exam-log';

type LogRow = {
  log_id: string;
  user_id: string;
  exam_id: string;
  violation_count: number | null;
  details: string | null;
  created_at: string;
};

type LogUpdate = {
  log_id: string;
  violation_count: number;
  details: string;
};

type CleanupSummary = {
  totalScanned: number;
  skipped: number;
  unchanged: number;
  updated: number;
  updatedViolationRows: number;
  updatedNonViolationRows: number;
  updateErrors: number;
};

const PAGE_SIZE = 1000;

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

function parseLegacyCounterFromDetails(details: string): number | null {
  const txt = String(details || '');
  const bySeq = txt.match(/pelanggaran\s*ke[-\s:]*(\d+)/i);
  if (bySeq?.[1]) {
    const n = Number(bySeq[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const byFraction = txt.match(/(\d+)\s*\/\s*(\d+)/);
  if (byFraction?.[1]) {
    const n = Number(byFraction[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function classifyLegacyLog(row: LogRow): {
  kind: 'skip' | 'violation' | 'non_violation';
  eventType: 'VIOLATION_TAB_SWITCH' | 'MONITOR_FORCE_SUBMIT' | 'MONITOR_RESET' | 'SYSTEM_OTHER';
  message: string;
} {
  const detailsText = String(row.details || '').trim();
  const lower = detailsText.toLowerCase();

  if (row.exam_id === 'IMPOR_SOAL') {
    return { kind: 'skip', eventType: 'SYSTEM_OTHER', message: detailsText };
  }
  if (row.log_id.startsWith('LOG-AUDIT-DIST-')) {
    return { kind: 'skip', eventType: 'SYSTEM_OTHER', message: detailsText };
  }
  if (detailsText.startsWith('IMPORT_SOAL|')) {
    return { kind: 'skip', eventType: 'SYSTEM_OTHER', message: detailsText };
  }
  if (detailsText.includes('"AUDIT_DISTRIBUSI_SOAL_V1"')) {
    return { kind: 'skip', eventType: 'SYSTEM_OTHER', message: detailsText };
  }

  const structured = parseExamLog(detailsText);
  if (structured) {
    if (isViolationEvent(structured)) {
      return {
        kind: 'violation',
        eventType: 'VIOLATION_TAB_SWITCH',
        message: structured.message || detailsText || 'Pelanggaran ujian',
      };
    }
    if (structured.eventType === 'MONITOR_FORCE_SUBMIT') {
      return { kind: 'non_violation', eventType: 'MONITOR_FORCE_SUBMIT', message: structured.message || detailsText };
    }
    if (structured.eventType === 'MONITOR_RESET') {
      return { kind: 'non_violation', eventType: 'MONITOR_RESET', message: structured.message || detailsText };
    }
    return { kind: 'non_violation', eventType: 'SYSTEM_OTHER', message: structured.message || detailsText };
  }

  if (row.log_id.startsWith('LOG-FORCE-') || lower.includes('dipaksa selesai')) {
    return { kind: 'non_violation', eventType: 'MONITOR_FORCE_SUBMIT', message: detailsText || 'Aksi paksa selesai oleh admin.' };
  }
  if (row.log_id.startsWith('LOG-RESET-') || lower.includes('di-reset')) {
    return { kind: 'non_violation', eventType: 'MONITOR_RESET', message: detailsText || 'Aksi reset sesi ujian.' };
  }
  if (lower.includes('auto-sync dengan')) {
    return { kind: 'non_violation', eventType: 'SYSTEM_OTHER', message: detailsText || 'Log auto-sync legacy.' };
  }

  const looksViolation = lower.includes('pindah tab') || lower.includes('pelanggaran') || lower.includes('curang');
  if (looksViolation || Number(row.violation_count || 0) > 0) {
    return { kind: 'violation', eventType: 'VIOLATION_TAB_SWITCH', message: detailsText || 'Pelanggaran fokus ujian (legacy).' };
  }

  return { kind: 'non_violation', eventType: 'SYSTEM_OTHER', message: detailsText || 'Log sistem legacy.' };
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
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

    const allLogs: LogRow[] = [];
    let from = 0;
    while (true) {
      const to = from + PAGE_SIZE - 1;
      const { data, error } = await supabaseAdmin
        .from('logs')
        .select('log_id, user_id, exam_id, violation_count, details, created_at')
        .order('created_at', { ascending: true })
        .order('log_id', { ascending: true })
        .range(from, to);

      if (error) {
        return NextResponse.json({ success: false, message: `Gagal membaca log: ${error.message}` }, { status: 500 });
      }

      const rows = (Array.isArray(data) ? data : []) as LogRow[];
      allLogs.push(...rows);
      if (rows.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }

    const summary: CleanupSummary = {
      totalScanned: allLogs.length,
      skipped: 0,
      unchanged: 0,
      updated: 0,
      updatedViolationRows: 0,
      updatedNonViolationRows: 0,
      updateErrors: 0,
    };

    const updates: LogUpdate[] = [];
    const prevCounterMap = new Map<string, number>();

    for (const row of allLogs) {
      const cls = classifyLegacyLog(row);
      if (cls.kind === 'skip') {
        summary.skipped += 1;
        continue;
      }

      const currentCount = Number(row.violation_count || 0);
      const groupKey = `${row.exam_id}::${row.user_id}`;
      let nextViolationCount = 0;
      let nextDetails = '';

      if (cls.kind === 'violation') {
        const parsedSeq = parseLegacyCounterFromDetails(String(row.details || ''));
        const sourceCounter = parsedSeq ?? (Number.isFinite(currentCount) && currentCount > 0 ? currentCount : 1);

        const prevCounter = prevCounterMap.get(groupKey) || 0;
        let delta = sourceCounter > prevCounter ? sourceCounter - prevCounter : 1;
        if (!Number.isFinite(delta) || delta <= 0) delta = 1;

        nextViolationCount = Math.max(1, Math.floor(delta));
        prevCounterMap.set(groupKey, Math.max(prevCounter, sourceCounter));

        nextDetails = encodeExamLog({
          eventType: cls.eventType,
          source: 'legacy-cleanup',
          message: cls.message,
          meta: {
            legacy: true,
            originalViolationCount: currentCount,
            parsedLegacyCounter: parsedSeq,
            normalizedIncrement: nextViolationCount,
          },
        });
      } else {
        nextViolationCount = 0;
        nextDetails = encodeExamLog({
          eventType: cls.eventType,
          source: 'legacy-cleanup',
          message: cls.message,
          meta: {
            legacy: true,
            originalViolationCount: currentCount,
          },
        });
      }

      const needsUpdate =
        nextViolationCount !== currentCount ||
        String(nextDetails) !== String(row.details || '');

      if (!needsUpdate) {
        summary.unchanged += 1;
        continue;
      }

      updates.push({
        log_id: row.log_id,
        violation_count: nextViolationCount,
        details: nextDetails,
      });
      summary.updated += 1;
      if (cls.kind === 'violation') summary.updatedViolationRows += 1;
      else summary.updatedNonViolationRows += 1;
    }

    if (!dryRun && updates.length > 0) {
      const batches = chunkArray(updates, 60);
      for (const batch of batches) {
        const results = await Promise.allSettled(
          batch.map((u) =>
            supabaseAdmin
              .from('logs')
              .update({
                violation_count: u.violation_count,
                details: u.details,
              })
              .eq('log_id', u.log_id)
          )
        );
        for (const r of results) {
          if (r.status === 'rejected') {
            summary.updateErrors += 1;
          } else if (r.value.error) {
            summary.updateErrors += 1;
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      dryRun,
      summary,
      message: dryRun
        ? 'Preview cleanup selesai. Tidak ada data yang diubah.'
        : `Cleanup selesai. ${summary.updated - summary.updateErrors} log berhasil diperbarui.`,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` }, { status: 500 });
  }
}

// src/app/api/monitor-reset/route.ts
// POST: Reset sesi siswa (satuan atau massal terpilih) - siswa bisa login ulang, jawaban tetap tersimpan

import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { encodeExamLog } from '@/lib/exam-log';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import { removeUserPresence } from '@/lib/presence';
import { fetchAllRows } from '@/lib/supabase-pagination';

type TargetResetRow = {
  response_id: string;
  user_id: string;
  exam_id: string;
  status: string | null;
};

const IN_CHUNK_SIZE = 200;
const LOG_CHUNK_SIZE = 100;

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah', 'Guru'],
  });
  return Boolean(user);
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      userID?: string;
      token?: string;
      responseId?: string;
      userId?: string;
      examId?: string;
      bulk?: boolean;
      responseIds?: unknown;
    };

    const userID = String(body.userID || '').trim();
    const token = String(body.token || '').trim();
    const examId = String(body.examId || '').trim();
    const isBulk = Boolean(body.bulk);

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });

    if (!isBulk) {
      const responseId = String(body.responseId || '').trim();
      const userId = String(body.userId || '').trim();
      if (!responseId || !userId) {
        return NextResponse.json({ success: false, message: 'Parameter siswa tidak lengkap.' }, { status: 400 });
      }

      const { error: respErr } = await supabaseAdmin
        .from('responses')
        .update({
          status: 'In Progress',
          submit_time: null,
        })
        .eq('response_id', responseId);
      if (respErr) throw respErr;

      const { error: userErr } = await supabaseAdmin
        .from('users')
        .update({ session_token: '' })
        .eq('user_id', userId);
      if (userErr) throw userErr;

      invalidateMonitorCache(examId);
      await removeUserPresence(userId);

      try {
        await supabaseAdmin.from('logs').insert({
          log_id: `LOG-RESET-${Date.now()}-${randomUUID().slice(0, 8)}`,
          user_id: userId,
          exam_id: examId,
          violation_count: 0,
          details: encodeExamLog({
            eventType: 'MONITOR_RESET',
            source: 'monitor-admin',
            message: `Sesi ujian di-reset oleh ${userID}. Jawaban tetap tersimpan, siswa dapat login ulang untuk melanjutkan.`,
            meta: {
              adminUserID: userID,
              responseId,
              resetAt: new Date().toISOString(),
            },
          }),
        });
      } catch { /* log gagal tidak perlu error */ }

      return NextResponse.json({
        success: true,
        resetCount: 1,
        message: 'Sesi siswa berhasil di-reset. Jawaban tetap tersimpan. Siswa dapat login ulang untuk melanjutkan ujian.',
      });
    }

    if (!examId) {
      return NextResponse.json({ success: false, message: 'ID ujian wajib disertakan.' }, { status: 400 });
    }

    const requestedIds = Array.isArray(body.responseIds)
      ? Array.from(new Set(body.responseIds.map((id) => String(id || '').trim()).filter(Boolean)))
      : [];
    if (requestedIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal 1 siswa untuk di-reset.' }, { status: 400 });
    }

    const requestedSet = new Set(requestedIds);
    const { data: examResponses, error: listErr } = await fetchAllRows<TargetResetRow>((from, to) =>
      supabaseAdmin
        .from('responses')
        .select('response_id, user_id, exam_id, status')
        .eq('exam_id', examId)
        .order('response_id', { ascending: true })
        .range(from, to)
    );
    if (listErr) throw listErr;

    const targets = (examResponses || []).filter((row) => {
      if (!requestedSet.has(String(row.response_id || '').trim())) return false;
      const st = String(row.status || '').trim().toLowerCase();
      return st === 'in progress' || st === 'curang';
    });

    if (targets.length === 0) {
      return NextResponse.json({
        success: true,
        resetCount: 0,
        skippedCount: requestedIds.length,
        message: 'Tidak ada siswa berstatus In Progress/Curang pada pilihan tersebut yang perlu di-reset.',
      });
    }

    const targetResponseIds = targets.map((t) => String(t.response_id));
    const targetUserIds = Array.from(new Set(targets.map((t) => String(t.user_id)).filter(Boolean)));

    for (let i = 0; i < targetResponseIds.length; i += IN_CHUNK_SIZE) {
      const chunk = targetResponseIds.slice(i, i + IN_CHUNK_SIZE);
      const { error: updErr } = await supabaseAdmin
        .from('responses')
        .update({ status: 'In Progress', submit_time: null })
        .in('response_id', chunk)
        .eq('exam_id', examId);
      if (updErr) throw updErr;
    }

    for (let i = 0; i < targetUserIds.length; i += IN_CHUNK_SIZE) {
      const chunk = targetUserIds.slice(i, i + IN_CHUNK_SIZE);
      const { error: userErr } = await supabaseAdmin
        .from('users')
        .update({ session_token: '' })
        .in('user_id', chunk);
      if (userErr) throw userErr;
    }

    invalidateMonitorCache(examId);
    await removeUserPresence(targetUserIds);

    try {
      const resetAt = new Date().toISOString();
      const nowEpoch = Date.now();
      const logRows = targets.map((t, idx) => ({
        log_id: `LOG-RESET-${nowEpoch}-${idx}-${randomUUID().slice(0, 6)}`,
        user_id: t.user_id,
        exam_id: examId,
        violation_count: 0,
        details: encodeExamLog({
          eventType: 'MONITOR_RESET',
          source: 'monitor-admin',
          at: resetAt,
          message: `Sesi ujian di-reset massal oleh ${userID}. Jawaban tetap tersimpan, siswa dapat login ulang untuk melanjutkan.`,
          meta: {
            adminUserID: userID,
            responseId: t.response_id,
            resetAt,
            bulk: true,
          },
        }),
      }));

      for (let i = 0; i < logRows.length; i += LOG_CHUNK_SIZE) {
        await supabaseAdmin.from('logs').insert(logRows.slice(i, i + LOG_CHUNK_SIZE));
      }
    } catch { /* log gagal tidak perlu error */ }

    const skippedCount = requestedIds.length - targets.length;
    return NextResponse.json({
      success: true,
      resetCount: targets.length,
      skippedCount,
      message:
        `Berhasil me-reset ${targets.length} sesi siswa. Jawaban tetap tersimpan` +
        (skippedCount > 0 ? ` (${skippedCount} dilewati karena sudah Completed)` : '') +
        '.',
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal reset: ' + String(err) });
  }
}

// POST: Selesaikan sesi siswa berstatus 'In Progress' secara sah menjadi 'Completed',
// hitung nilai otomatis dari answers_json terakhir, dan putus session_token aktif.

import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { calculateScore } from '@/lib/scoring';
import { parseAnswersJson } from '@/lib/exam-deadline';
import { encodeExamLog } from '@/lib/exam-log';
import { getCachedScoringQuestions } from '@/lib/exam-schedule-cache';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import { fetchAllRows } from '@/lib/supabase-pagination';
import { removeUserPresence } from '@/lib/presence';
import { Question } from '@/types';

type TargetResponseRow = {
  response_id: string;
  user_id: string;
  exam_id: string;
  answers_json: unknown;
  status: string | null;
  score?: number | null;
};

const UPDATE_BATCH_SIZE = 15;
const IN_QUERY_CHUNK_SIZE = 200;
const LOG_INSERT_CHUNK_SIZE = 100;

async function verifyAdmin(userID: string, token: string): Promise<boolean> {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      userID?: string;
      token?: string;
      examId?: string;
      bulk?: boolean;
      responseId?: string;
      userId?: string;
      responseIds?: unknown;
    };

    const userID = String(body.userID || '').trim();
    const token = String(body.token || '').trim();
    const examId = String(body.examId || '').trim();
    const isBulk = Boolean(body.bulk);

    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Parameter sesi tidak lengkap.' }, { status: 400 });
    }

    const isAllowed = await verifyAdmin(userID, token);
    if (!isAllowed) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    if (!examId) {
      return NextResponse.json({ success: false, message: 'ID ujian wajib disertakan.' }, { status: 400 });
    }

    // Muat kunci & bobot soal sekali dari cache scoring
    const questions = await getCachedScoringQuestions(examId);
    if (!questions) {
      return NextResponse.json({ success: false, message: 'Gagal memuat daftar soal untuk penilaian.' }, { status: 500 });
    }

    let targets: TargetResponseRow[] = [];

    if (!isBulk) {
      const responseId = String(body.responseId || '').trim();
      const targetUserId = String(body.userId || '').trim();
      if (!responseId || !targetUserId) {
        return NextResponse.json({ success: false, message: 'Parameter siswa tidak lengkap.' }, { status: 400 });
      }

      const { data: resp, error: respErr } = await supabaseAdmin
        .from('responses')
        .select('response_id, user_id, exam_id, answers_json, status, score')
        .eq('response_id', responseId)
        .maybeSingle();

      if (respErr || !resp) {
        return NextResponse.json({ success: false, message: 'Data sesi ujian siswa tidak ditemukan.' }, { status: 404 });
      }

      if (resp.user_id !== targetUserId || resp.exam_id !== examId) {
        return NextResponse.json({ success: false, message: 'Data response tidak sesuai dengan siswa atau ujian.' }, { status: 400 });
      }

      const st = String(resp.status || '').trim().toLowerCase();
      if (st === 'curang') {
        return NextResponse.json({
          success: false,
          message: 'Siswa berstatus Curang (didiskualifikasi) dan tidak dapat diubah menjadi Completed.',
        });
      }
      if (st === 'completed' || st === 'selesai') {
        return NextResponse.json({
          success: true,
          alreadyCompleted: true,
          completedCount: 0,
          score: Number(resp.score || 0),
          message: `Ujian siswa sudah berstatus Completed dengan nilai ${Number(resp.score || 0)}.`,
        });
      }

      targets = [resp as TargetResponseRow];
    } else {
      const requestedIds = Array.isArray(body.responseIds)
        ? new Set(body.responseIds.map((id) => String(id || '').trim()).filter(Boolean))
        : null;

      const { data: examResponses, error: listErr } = await fetchAllRows<TargetResponseRow>((from, to) =>
        supabaseAdmin
          .from('responses')
          .select('response_id, user_id, exam_id, answers_json, status, score')
          .eq('exam_id', examId)
          .order('response_id', { ascending: true })
          .range(from, to)
      );

      if (listErr) {
        return NextResponse.json({ success: false, message: 'Gagal mengambil daftar peserta ujian.' }, { status: 500 });
      }

      targets = (examResponses || []).filter((row) => {
        const st = String(row.status || '').trim().toLowerCase();
        if (st !== 'in progress') return false;
        if (requestedIds && requestedIds.size > 0 && !requestedIds.has(String(row.response_id || '').trim())) {
          return false;
        }
        return true;
      });

      if (targets.length === 0) {
        return NextResponse.json({
          success: true,
          completedCount: 0,
          skippedCount: 0,
          failedCount: 0,
          message: 'Tidak ada siswa berstatus In Progress yang perlu diselesaikan.',
        });
      }
    }

    const submitTimeIso = new Date().toISOString();
    const succeeded: Array<{ responseId: string; userId: string; score: number }> = [];
    let skippedCount = 0;
    let failedCount = 0;

    // Proses penilaian & update status secara terukur agar tidak membanjiri koneksi Postgres
    for (let i = 0; i < targets.length; i += UPDATE_BATCH_SIZE) {
      const batch = targets.slice(i, i + UPDATE_BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async (row) => {
          const answers = parseAnswersJson(row.answers_json);
          const { score } = calculateScore(questions as Question[], answers);

          const { data: updated, error: upErr } = await supabaseAdmin
            .from('responses')
            .update({
              status: 'Completed',
              score,
              submit_time: submitTimeIso,
            })
            .eq('response_id', row.response_id)
            .eq('exam_id', examId)
            .not('status', 'in', '("Completed","completed","Selesai","selesai","Curang","curang")')
            .select('response_id, user_id')
            .maybeSingle();

          if (upErr) {
            return { kind: 'failed' as const };
          }
          if (!updated) {
            return { kind: 'skipped' as const };
          }
          return {
            kind: 'ok' as const,
            responseId: String(updated.response_id),
            userId: String(updated.user_id),
            score,
          };
        })
      );

      for (const res of batchResults) {
        if (res.kind === 'ok') {
          succeeded.push({
            responseId: res.responseId,
            userId: res.userId,
            score: res.score,
          });
        } else if (res.kind === 'skipped') {
          skippedCount += 1;
        } else {
          failedCount += 1;
        }
      }
    }

    // Putus session_token siswa yang berhasil diselesaikan dalam batch agar tidak menggantung
    if (succeeded.length > 0) {
      const uniqueUserIds = Array.from(new Set(succeeded.map((item) => item.userId).filter(Boolean)));
      for (let i = 0; i < uniqueUserIds.length; i += IN_QUERY_CHUNK_SIZE) {
        const chunk = uniqueUserIds.slice(i, i + IN_QUERY_CHUNK_SIZE);
        await supabaseAdmin
          .from('users')
          .update({ session_token: '' })
          .in('user_id', chunk);
      }

      invalidateMonitorCache(examId);
      await removeUserPresence(uniqueUserIds);

      // Catat log audit secara batch (non-blocking terhadap hasil akhir penilaian)
      try {
        const nowEpoch = Date.now();
        const logRows = succeeded.map((item, idx) => ({
          log_id: `LOG-DONE-${nowEpoch}-${idx}-${randomUUID().slice(0, 6)}`,
          user_id: item.userId,
          exam_id: examId,
          violation_count: 0,
          details: encodeExamLog({
            eventType: 'MONITOR_COMPLETE',
            source: 'monitor-admin',
            at: submitTimeIso,
            message: isBulk
              ? `Ujian diselesaikan & dinilai massal (Completed) oleh petugas (${userID}). Nilai: ${item.score}.`
              : `Ujian diselesaikan & dinilai (Completed) oleh petugas (${userID}). Nilai: ${item.score}.`,
            meta: {
              adminUserID: userID,
              score: item.score,
              responseId: item.responseId,
              bulk: isBulk,
            },
          }),
        }));

        for (let i = 0; i < logRows.length; i += LOG_INSERT_CHUNK_SIZE) {
          await supabaseAdmin.from('logs').insert(logRows.slice(i, i + LOG_INSERT_CHUNK_SIZE));
        }
      } catch {
        // Kegagalan penulisan log audit tidak membatalkan nilai siswa yang sudah Completed
      }
    }

    if (!isBulk) {
      if (succeeded.length === 0) {
        return NextResponse.json({
          success: false,
          message: failedCount > 0
            ? 'Gagal memperbarui status ujian siswa. Silakan coba lagi.'
            : 'Status siswa sudah berubah sebelumnya.',
        });
      }
      const singleScore = succeeded[0].score;
      return NextResponse.json({
        success: true,
        completedCount: 1,
        score: singleScore,
        message: `Ujian berhasil diselesaikan sebagai Completed. Nilai otomatis: ${singleScore}.`,
      });
    }

    return NextResponse.json({
      success: succeeded.length > 0 || failedCount === 0,
      completedCount: succeeded.length,
      skippedCount,
      failedCount,
      message:
        `Berhasil menyelesaikan & menilai ${succeeded.length} siswa menjadi Completed` +
        (skippedCount > 0 ? ` (${skippedCount} dilewati karena status sudah selesai/curang)` : '') +
        (failedCount > 0 ? ` (${failedCount} gagal diproses)` : '') +
        '.',
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal menyelesaikan ujian: ' + String(err) }, { status: 500 });
  }
}

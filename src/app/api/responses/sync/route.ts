// src/app/api/responses/sync/route.ts
// Menyimpan jawaban sementara (auto-save) - migrasi dari syncAnswers GAS

import { randomUUID } from 'crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import {
  computeHardDeadline,
  finalizeResponseWithScoring,
  parseAnswersJson,
  SUBMIT_DEADLINE_GRACE_MS,
} from '@/lib/exam-deadline';
import { getCachedExamRuntimeConfig } from '@/lib/exam-schedule-cache';
import { checkRateLimit, userExamRateLimitKey } from '@/lib/rate-limit';
import { isMissingRpcError } from '@/lib/supabase-pagination';
import { formatDeviceLabel, touchUserPresence } from '@/lib/presence';
import { isDegradedMode, recordDbFailure, recordDbSuccess } from '@/lib/server-resilience';

type SyncRpcRow = {
  outcome: string;
  response_id: string | null;
  existing_answers: unknown;
};

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, token, answers } = await request.json();

    if (!userID || !examID || !token) {
      return NextResponse.json({ status: 'error', message: 'Parameter tidak lengkap.' });
    }

    const rate = checkRateLimit(userExamRateLimitKey(userID, examID), {
      prefix: 'responses-sync',
      windowMs: 60000,
      max: 6,
    });
    if (!rate.allowed) {
      return NextResponse.json({
        status: 'rate_limited',
        message: 'Autosave terlalu sering. Jawaban tetap disimpan lokal dan akan dicoba lagi otomatis.',
        retryAfterSeconds: rate.retryAfterSeconds,
      }, {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      });
    }

    const safeIncomingAnswers = parseAnswersJson(answers);
    const exam = await getCachedExamRuntimeConfig(String(examID));
    if (!exam) {
      return NextResponse.json({ status: 'error', message: 'Ujian tidak ditemukan.' });
    }

    // Fast path: 1 round-trip PostgreSQL RPC (validasi sesi + cek status/deadline + update jawaban)
    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc('sync_student_response_v1', {
      p_user_id: String(userID),
      p_token: String(token),
      p_exam_id: String(examID),
      p_answers: safeIncomingAnswers,
      p_duration_minutes: Number(exam.duration || 0),
      p_exam_end_date: exam.end_date || null,
    });

    if (!rpcError) {
      const row = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as SyncRpcRow | undefined;
      if (row) {
        if (row.outcome === 'success') {
          const deviceLabel = formatDeviceLabel(request.headers.get('user-agent'));
          const examSubject = String(exam.subject || '').trim();
          after(async () => {
            await touchUserPresence({
              userId: String(userID),
              role: 'Siswa',
              activity: 'Sedang Ujian',
              currentPath: '/exam',
              examId: String(examID),
              examSubject,
              deviceLabel,
            });
          });
          return NextResponse.json({ status: 'success', message: 'Jawaban tersimpan.' });
        }
        if (row.outcome === 'session_invalid') {
          return NextResponse.json({
            status: 'session_invalid',
            action: 'logout',
            reason: 'invalid_session',
            message: 'Sesi ujian tidak valid. Silakan login ulang.',
          });
        }
        if (row.outcome === 'blocked') {
          return NextResponse.json({
            status: 'blocked',
            action: 'logout',
            reason: 'force_submit',
            message: 'Ujian dihentikan oleh admin karena pelanggaran. Login ulang diblokir sampai data rekap dihapus.',
          });
        }
        if (row.outcome === 'completed') {
          return NextResponse.json({ status: 'error', message: 'Ujian sudah selesai.' });
        }
        if (row.outcome === 'init_failed') {
          return NextResponse.json({ status: 'error', message: 'Gagal memulai sesi ujian.' });
        }
        if (row.outcome === 'expired' && row.response_id) {
          const safeAnswers = parseAnswersJson(row.existing_answers);
          let finalScore = 0;
          try {
            const finalized = await finalizeResponseWithScoring({
              responseId: row.response_id,
              examID,
              answers: safeAnswers,
              status: 'Completed',
            });
            finalScore = finalized.score;
          } catch {
            // Jika finalisasi gagal, tetap blok autosave karena deadline sudah habis.
          }
          return NextResponse.json({
            status: 'expired',
            forceSubmit: true,
            score: finalScore,
            message: 'Waktu ujian telah habis. Jawaban terakhir yang tersimpan dikumpulkan otomatis.',
          });
        }
      }
    } else if (!isMissingRpcError(rpcError)) {
      throw rpcError;
    }

    // Fallback path bila RPC migrasi 011 belum diterapkan di database:
    // Tidak menarik answers_json pada pembacaan normal & memakai UPSERT atomik.
    const [session, existingRes] = await Promise.all([
      verifySessionUser(String(userID), String(token), {
        attempts: 2,
        baseDelayMs: 150,
        requireActive: true,
        requiredRole: 'Siswa',
      }),
      supabaseAdmin
        .from('responses')
        .select('response_id, status, start_time')
        .eq('user_id', userID)
        .eq('exam_id', examID)
        .maybeSingle(),
    ]);

    if (!session) {
      return NextResponse.json({
        status: 'session_invalid',
        action: 'logout',
        reason: 'invalid_session',
        message: 'Sesi ujian tidak valid. Silakan login ulang.',
      });
    }

    let existing = existingRes.data;

    if (!existing) {
      const newID = `RSP-${Date.now()}-${randomUUID().slice(0, 8)}`;
      const { data: inserted } = await supabaseAdmin
        .from('responses')
        .upsert(
          {
            response_id: newID,
            user_id: userID,
            exam_id: examID,
            answers_json: safeIncomingAnswers,
            score: 0,
            start_time: new Date().toISOString(),
            status: 'In Progress',
          },
          { onConflict: 'user_id,exam_id', ignoreDuplicates: true }
        )
        .select('response_id, status, start_time')
        .maybeSingle();

      if (inserted) {
        existing = inserted;
      } else {
        const { data: reloaded } = await supabaseAdmin
          .from('responses')
          .select('response_id, status, start_time')
          .eq('user_id', userID)
          .eq('exam_id', examID)
          .maybeSingle();
        existing = reloaded || null;
      }
    }

    if (!existing) {
      return NextResponse.json({ status: 'error', message: 'Gagal memulai sesi ujian.' });
    }

    const currentStatus = String(existing.status || '').toLowerCase();
    if (currentStatus === 'curang') {
      return NextResponse.json({
        status: 'blocked',
        action: 'logout',
        reason: 'force_submit',
        message: 'Ujian dihentikan oleh admin karena pelanggaran. Login ulang diblokir sampai data rekap dihapus.',
      });
    }

    if (currentStatus === 'completed') {
      return NextResponse.json({ status: 'error', message: 'Ujian sudah selesai.' });
    }

    // Selaraskan batas auto-expire sync dengan grace submit 15 detik agar tidak mengunci
    // jawaban lama saat auto-submit klien sedang dalam perjalanan.
    const deadlineInfo = computeHardDeadline(
      existing.start_time,
      exam.duration,
      exam.end_date,
      Date.now() - SUBMIT_DEADLINE_GRACE_MS
    );
    if (deadlineInfo.expired) {
      const { data: fullResp } = await supabaseAdmin
        .from('responses')
        .select('answers_json')
        .eq('response_id', existing.response_id)
        .maybeSingle();
      const safeAnswers = parseAnswersJson(fullResp?.answers_json);
      let finalScore = 0;
      try {
        const finalized = await finalizeResponseWithScoring({
          responseId: existing.response_id,
          examID,
          answers: safeAnswers,
          status: 'Completed',
        });
        finalScore = finalized.score;
      } catch {
        // Jika finalisasi gagal, tetap blok autosave karena deadline sudah habis.
      }
      return NextResponse.json({
        status: 'expired',
        forceSubmit: true,
        score: finalScore,
        message: 'Waktu ujian telah habis. Jawaban terakhir yang tersimpan dikumpulkan otomatis.',
      });
    }

    // Update jawaban normal selama belum melewati deadline + grace submit
    const { error: updateErr } = await supabaseAdmin
      .from('responses')
      .update({ answers_json: safeIncomingAnswers })
      .eq('response_id', existing.response_id)
      .neq('status', 'Curang')
      .neq('status', 'Completed');

    if (updateErr) {
      throw updateErr;
    }

    recordDbSuccess();
    const deviceLabel = formatDeviceLabel(request.headers.get('user-agent'));
    const examSubject = String(exam.subject || '').trim();
    if (!isDegradedMode()) {
      after(async () => {
        await touchUserPresence({
          userId: String(userID),
          role: 'Siswa',
          kelas: session.kelas || '-',
          activity: 'Sedang Ujian',
          currentPath: '/exam',
          examId: String(examID),
          examSubject,
          deviceLabel,
        });
      });
    }

    return NextResponse.json({ status: 'success', message: 'Jawaban tersimpan.' });
  } catch (err) {
    recordDbFailure('responses/sync', err);
    console.error('Sync error:', err);
    return NextResponse.json({ status: 'error', message: 'Gagal menyimpan jawaban.' }, { status: 503 });
  }
}

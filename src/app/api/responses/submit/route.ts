// src/app/api/responses/submit/route.ts
// Submit ujian final + hitung nilai - migrasi dari submitExam GAS

import { randomUUID } from 'crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { calculateScore } from '@/lib/scoring';
import { Question } from '@/types';
import {
  computeHardDeadline,
  finalizeResponseWithScoring,
  parseAnswersJson,
  SUBMIT_DEADLINE_GRACE_MS,
} from '@/lib/exam-deadline';
import { getCachedExamRuntimeConfig, getCachedScoringQuestions } from '@/lib/exam-schedule-cache';
import { encodeExamLog } from '@/lib/exam-log';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import { recordDbFailure, recordDbSuccess } from '@/lib/server-resilience';
import { formatDeviceLabel, touchUserPresence } from '@/lib/presence';

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, token, answers, customStatus } = await request.json();

    if (!userID || !examID || !token) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' });
    }

    const [session, exam, existingRes, cachedQuestions] = await Promise.all([
      verifySessionUser(String(userID), String(token), {
        attempts: 3,
        baseDelayMs: 160,
        requireActive: true,
        requiredRole: 'Siswa',
      }),
      getCachedExamRuntimeConfig(String(examID)),
      supabaseAdmin
        .from('responses')
        .select('response_id, status, start_time, answers_json, score')
        .eq('user_id', userID)
        .eq('exam_id', examID)
        .maybeSingle(),
      getCachedScoringQuestions(String(examID)),
    ]);

    if (!session) {
      return NextResponse.json({
        success: false,
        code: 'SESSION_INVALID',
        message: 'Sesi ujian tidak valid. Silakan login ulang.',
      });
    }

    if (!exam) {
      return NextResponse.json({ success: false, message: 'Ujian tidak ditemukan.' });
    }

    const existing = existingRes.data;
    if (!existing) {
      return NextResponse.json({
        success: false,
        message: 'Sesi ujian tidak ditemukan. Muat ulang halaman ujian lalu coba kumpulkan lagi.',
      });
    }

    const currentStatus = String(existing.status || '').toLowerCase();
    if (currentStatus === 'curang') {
      return NextResponse.json({
        success: false,
        code: 'EXAM_ACCESS_BLOCKED',
        message: 'Akses ujian ditutup karena pelanggaran. Hubungi admin.',
      });
    }
    if (currentStatus === 'completed') {
      return NextResponse.json({ success: true, score: Number(existing.score || 0) });
    }

    const questions = cachedQuestions as Question[] | null;
    if (!questions) {
      return NextResponse.json({ success: false, message: 'Gagal memuat soal untuk penilaian.' });
    }

    const finalStatus = customStatus === 'Curang' ? 'Curang' : 'Completed';

    // Hard deadline server dengan grace period 15 detik khusus untuk submit akhir
    // (mengakomodasi jitter auto-submit & retry jaringan di detik ke-0 habis waktu).
    const submitDeadlineInfo = computeHardDeadline(
      existing.start_time,
      exam.duration,
      exam.end_date,
      Date.now() - SUBMIT_DEADLINE_GRACE_MS
    );
    if (submitDeadlineInfo.expired) {
      const lockedAnswers = parseAnswersJson(existing.answers_json);
      const finalized = await finalizeResponseWithScoring({
        responseId: existing.response_id,
        examID,
        answers: lockedAnswers,
        status: finalStatus,
        questions,
      });
      return NextResponse.json({
        success: true,
        score: finalized.score,
        forcedByDeadline: true,
        message: 'Waktu ujian telah habis. Jawaban yang tersimpan pada server dikumpulkan otomatis.',
      });
    }

    // Hitung nilai dari jawaban submit selama masih dalam batas waktu + grace submit
    const safeAnswers = parseAnswersJson(answers);
    const { score } = calculateScore(questions, safeAnswers);
    const submitTime = new Date().toISOString();

    const { data: updatedRow, error: updateErr } = await supabaseAdmin
      .from('responses')
      .update({
        answers_json: safeAnswers,
        score,
        submit_time: submitTime,
        status: finalStatus,
      })
      .eq('response_id', existing.response_id)
      .neq('status', 'Curang')
      .select('response_id, status')
      .maybeSingle();

    if (updateErr) {
      throw updateErr;
    }

    // Jika 0 baris terupdate karena baru saja di-Force Submit (Curang) oleh Admin secara bersamaan
    if (!updatedRow) {
      const { data: recheck } = await supabaseAdmin
        .from('responses')
        .select('status')
        .eq('response_id', existing.response_id)
        .maybeSingle();
      if (String(recheck?.status || '').toLowerCase() === 'curang') {
        return NextResponse.json({
          success: false,
          code: 'EXAM_ACCESS_BLOCKED',
          message: 'Akses ujian ditutup karena pelanggaran. Hubungi admin.',
        });
      }
    }

    invalidateMonitorCache(String(examID));

    // Tulis audit log setelah response submit dikirim agar siswa langsung mendapat konfirmasi nilai
    const answeredCount = Object.keys(safeAnswers).filter(k => safeAnswers[k] !== undefined && safeAnswers[k] !== '').length;
    const deviceLabel = formatDeviceLabel(request.headers.get('user-agent'));
    const examSubject = String(exam.subject || '').trim();
    after(async () => {
      await touchUserPresence({
        userId: String(userID),
        role: 'Siswa',
        kelas: session.kelas || '-',
        activity: 'Selesai Mengumpulkan Ujian',
        currentPath: '/exam/result',
        examId: String(examID),
        examSubject,
        deviceLabel,
        force: true,
      });
      try {
        await supabaseAdmin.from('logs').insert({
          log_id: `LOG-SUBMIT-${Date.now()}-${randomUUID().slice(0, 8)}`,
          user_id: userID,
          exam_id: examID,
          violation_count: 0,
          details: encodeExamLog({
            eventType: 'EXAM_SUBMIT',
            source: 'student-submit',
            message: `Siswa menyelesaikan dan mengumpulkan ujian. Nilai: ${score}. Terjawab: ${answeredCount}/${questions.length}.`,
            meta: {
              score,
              answeredCount,
              totalQuestions: questions.length,
              submitTime,
              status: finalStatus,
            },
          }),
        });
      } catch {
        // Abaikan kegagalan log agar submit tetap sukses
      }
    });

    recordDbSuccess();
    return NextResponse.json({ success: true, score });
  } catch (err) {
    recordDbFailure('responses/submit', err);
    console.error('Submit error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menyimpan: ' + String(err) }, { status: 500 });
  }
}

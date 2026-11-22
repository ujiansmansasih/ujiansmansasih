// src/app/api/responses/submit/route.ts
// Submit ujian final + hitung nilai - migrasi dari submitExam GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { calculateScore } from '@/lib/scoring';
import { Question } from '@/types';
import { computeHardDeadline, finalizeResponseWithScoring, parseAnswersJson } from '@/lib/exam-deadline';
import { encodeExamLog } from '@/lib/exam-log';

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, token, answers, customStatus } = await request.json();

    if (!userID || !examID || !token) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' });
    }

    const [session, examRes, existingRes, questionsRes] = await Promise.all([
      verifySessionUser(String(userID), String(token), {
        attempts: 4,
        baseDelayMs: 180,
        requireActive: true,
        requiredRole: 'Siswa',
      }),
      supabaseAdmin
        .from('exams')
        .select('duration, end_date')
        .eq('exam_id', examID)
        .maybeSingle(),
      supabaseAdmin
        .from('responses')
        .select('response_id, status, start_time, answers_json, score')
        .eq('user_id', userID)
        .eq('exam_id', examID)
        .maybeSingle(),
      supabaseAdmin
        .from('questions')
        .select('*')
        .eq('exam_id', examID),
    ]);

    if (!session) {
      return NextResponse.json({
        success: false,
        code: 'SESSION_INVALID',
        message: 'Sesi ujian tidak valid. Silakan login ulang.',
      });
    }

    const exam = examRes.data;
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

    const questions = questionsRes.data as Question[] | null;
    if (questionsRes.error || !questions) {
      return NextResponse.json({ success: false, message: 'Gagal memuat soal untuk penilaian.' });
    }

    const finalStatus = customStatus === 'Curang' ? 'Curang' : 'Completed';

    // Hard deadline server: min(start_time + durasi, end_date ujian)
    const deadlineInfo = computeHardDeadline(existing.start_time, exam.duration, exam.end_date);
    if (deadlineInfo.expired) {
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

    // Hitung nilai dari jawaban submit selama masih dalam batas waktu server
    const safeAnswers = parseAnswersJson(answers);
    const { score } = calculateScore(questions, safeAnswers);
    const submitTime = new Date().toISOString();

    const { error: updateErr } = await supabaseAdmin
      .from('responses')
      .update({
        answers_json: safeAnswers,
        score,
        submit_time: submitTime,
        status: finalStatus,
      })
      .eq('response_id', existing.response_id);

    if (updateErr) {
      throw updateErr;
    }

    try {
      const answeredCount = Object.keys(safeAnswers).filter(k => safeAnswers[k] !== undefined && safeAnswers[k] !== '').length;
      await supabaseAdmin.from('logs').insert({
        log_id: `LOG-SUBMIT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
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

    return NextResponse.json({ success: true, score });
  } catch (err) {
    console.error('Submit error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menyimpan: ' + String(err) }, { status: 500 });
  }
}

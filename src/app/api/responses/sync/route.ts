// src/app/api/responses/sync/route.ts
// Menyimpan jawaban sementara (auto-save) - migrasi dari syncAnswers GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { computeHardDeadline, finalizeResponseWithScoring, parseAnswersJson } from '@/lib/exam-deadline';
import { checkRateLimit, userExamRateLimitKey } from '@/lib/rate-limit';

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

    const [session, examRes, existingRes] = await Promise.all([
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
        .select('response_id, status, start_time, answers_json')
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

    const exam = examRes.data;
    if (!exam) {
      return NextResponse.json({ status: 'error', message: 'Ujian tidak ditemukan.' });
    }

    let existing = existingRes.data;

    if (!existing) {
      // Legacy fallback: jika belum ada, buat sesi response dari server.
      const newID = `RSP-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const { data: inserted } = await supabaseAdmin
        .from('responses')
        .insert({
          response_id: newID,
          user_id: userID,
          exam_id: examID,
          answers_json: parseAnswersJson(answers),
          score: 0,
          start_time: new Date().toISOString(),
          status: 'In Progress',
        })
        .select('response_id, status, start_time, answers_json')
        .maybeSingle();

      if (inserted) {
        existing = inserted;
      } else {
        const { data: reloaded } = await supabaseAdmin
          .from('responses')
          .select('response_id, status, start_time, answers_json')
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

    // Hard deadline server: min(start_time + durasi, end_date ujian)
    const deadlineInfo = computeHardDeadline(existing.start_time, exam.duration, exam.end_date);
    if (deadlineInfo.expired) {
      const safeAnswers = parseAnswersJson(existing.answers_json);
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

    // Update jawaban normal selama belum melewati deadline
    const { error: updateErr } = await supabaseAdmin
      .from('responses')
      .update({ answers_json: parseAnswersJson(answers) })
      .eq('response_id', existing.response_id);

    if (updateErr) {
      throw updateErr;
    }

    return NextResponse.json({ status: 'success', message: 'Jawaban tersimpan.' });
  } catch (err) {
    console.error('Sync error:', err);
    return NextResponse.json({ status: 'error', message: 'Gagal menyimpan jawaban.' }, { status: 503 });
  }
}

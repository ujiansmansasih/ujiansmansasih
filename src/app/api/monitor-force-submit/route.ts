// POST: Paksa selesaikan ujian siswa dan hitung nilai

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { calculateScore } from '@/lib/scoring';
import { Question } from '@/types';
import { encodeExamLog } from '@/lib/exam-log';

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    requiredRole: 'Admin',
  });
  return Boolean(user);
}

export async function POST(request: NextRequest) {
  try {
    const { userID, token, responseId, userId, examId } = await request.json();

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    if (!responseId || !userId || !examId) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' });
    }

    // Ambil response siswa
    const { data: resp, error: respErr } = await supabaseAdmin
      .from('responses')
      .select('response_id, user_id, exam_id, answers_json')
      .eq('response_id', responseId)
      .maybeSingle();
    if (respErr || !resp) {
      return NextResponse.json({ success: false, message: 'Response tidak ditemukan.' });
    }
    if (resp.user_id !== userId || resp.exam_id !== examId) {
      return NextResponse.json({ success: false, message: 'Data response tidak sesuai dengan siswa/ujian.' });
    }

    // Ambil soal ujian untuk hitung nilai
    const { data: questions, error: qErr } = await supabaseAdmin
      .from('questions')
      .select('*')
      .eq('exam_id', examId);
    if (qErr || !questions) {
      return NextResponse.json({ success: false, message: 'Gagal memuat soal untuk penilaian.' });
    }

    let answers: Record<string, unknown> = {};
    try {
      if (resp.answers_json && typeof resp.answers_json === 'object') {
        answers = resp.answers_json as Record<string, unknown>;
      } else if (typeof resp.answers_json === 'string' && resp.answers_json.trim()) {
        answers = JSON.parse(resp.answers_json) as Record<string, unknown>;
      }
    } catch {
      answers = {};
    }

    // Gunakan scoring engine yang sama dengan submit normal agar konsisten lintas tipe soal.
    const { score } = calculateScore(questions as Question[], answers);

    // Update status -> Completed
    const { error } = await supabaseAdmin.from('responses').update({
      status:      'Completed',
      submit_time: new Date().toISOString(),
      score,
    }).eq('response_id', responseId);

    if (error) throw error;

    // Catat log
    await supabaseAdmin.from('logs').insert({
      log_id:          'LOG-FORCE-' + Date.now(),
      user_id:         userId,
      exam_id:         examId,
      violation_count: 0,
      details: encodeExamLog({
        eventType: 'MONITOR_FORCE_SUBMIT',
        source: 'monitor-admin',
        message: `Ujian dipaksa selesai oleh Admin (${userID}). Nilai akhir (auto-score): ${score}`,
        meta: {
          adminUserID: userID,
          score,
          responseId,
        },
      }),
    });

    return NextResponse.json({ success: true, score, message: `Ujian diselesaikan. Nilai: ${score}` });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal: ' + String(err) });
  }
}

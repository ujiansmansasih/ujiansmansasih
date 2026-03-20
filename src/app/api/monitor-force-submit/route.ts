// POST: Paksa selesaikan ujian siswa dan hitung nilai

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

async function verifyAdmin(userID: string, token: string) {
  const { data } = await supabaseAdmin
    .from('users').select('role, session_token, is_active').eq('user_id', userID).single();
  return data && data.session_token === token && data.is_active && data.role === 'Admin';
}

export async function POST(request: NextRequest) {
  try {
    const { userID, token, responseId, userId, examId } = await request.json();

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });

    // Ambil response siswa
    const { data: resp } = await supabaseAdmin
      .from('responses').select('*').eq('response_id', responseId).single();
    if (!resp) return NextResponse.json({ success: false, message: 'Response tidak ditemukan.' });

    // Ambil soal ujian untuk hitung nilai
    const { data: questions } = await supabaseAdmin
      .from('questions').select('question_id, type, correct_answer, point').eq('exam_id', examId);

    let score = 0;
    try {
      const answers = typeof resp.answers_json === 'object'
        ? resp.answers_json as Record<string, string>
        : JSON.parse(String(resp.answers_json || '{}'));

      for (const q of (questions || [])) {
        const ans = answers[q.question_id];
        if (!ans) continue;
        if (q.type === 'Esai') continue; // esai dinilai manual
        if (String(ans).trim().toLowerCase() === String(q.correct_answer).trim().toLowerCase()) {
          score += q.point || 0;
        }
      }
    } catch { score = 0; }

    // Update status → Completed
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
      details:         `Ujian dipaksa selesai oleh Admin (${userID}). Nilai: ${score}`,
    });

    return NextResponse.json({ success: true, score, message: `Ujian diselesaikan. Nilai: ${score}` });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal: ' + String(err) });
  }
}
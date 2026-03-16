// src/app/api/responses/submit/route.ts
// Submit ujian final + hitung nilai — migrasi dari submitExam GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { calculateScore } from '@/lib/scoring';
import { Question } from '@/types';

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, answers, customStatus } = await request.json();

    if (!userID || !examID) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' });
    }

    // Ambil semua soal beserta kunci jawaban
    const { data: questions, error: qErr } = await supabaseAdmin
      .from('questions')
      .select('*')
      .eq('exam_id', examID);

    if (qErr || !questions) {
      return NextResponse.json({ success: false, message: 'Gagal memuat soal untuk penilaian.' });
    }

    // Hitung nilai menggunakan scoring engine
    const { score } = calculateScore(questions as Question[], answers);
    const finalStatus = customStatus || 'Completed';

    // Simpan ke responses
    const { data: existing } = await supabaseAdmin
      .from('responses')
      .select('response_id')
      .eq('user_id', userID)
      .eq('exam_id', examID)
      .single();

    if (existing) {
      await supabaseAdmin
        .from('responses')
        .update({
          answers_json: answers,
          score,
          submit_time: new Date().toISOString(),
          status: finalStatus,
        })
        .eq('response_id', existing.response_id);
    } else {
      await supabaseAdmin.from('responses').insert({
        response_id: 'RSP-' + Date.now(),
        user_id: userID,
        exam_id: examID,
        answers_json: answers,
        score,
        start_time: new Date().toISOString(),
        submit_time: new Date().toISOString(),
        status: finalStatus,
      });
    }

    return NextResponse.json({ success: true, score });
  } catch (err) {
    console.error('Submit error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menyimpan: ' + String(err) });
  }
}

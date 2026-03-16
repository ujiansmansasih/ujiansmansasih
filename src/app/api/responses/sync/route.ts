// src/app/api/responses/sync/route.ts
// Menyimpan jawaban sementara (auto-save) — migrasi dari syncAnswers GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, answers, violationCount } = await request.json();

    if (!userID || !examID) {
      return NextResponse.json({ status: 'error', message: 'Parameter tidak lengkap.' });
    }

    // Cek apakah respons sudah ada
    const { data: existing } = await supabaseAdmin
      .from('responses')
      .select('response_id, status')
      .eq('user_id', userID)
      .eq('exam_id', examID)
      .single();

    if (existing) {
      // Jangan update jika sudah Completed
      if (['completed', 'curang'].includes(String(existing.status).toLowerCase())) {
        return NextResponse.json({ status: 'error', message: 'Ujian sudah selesai.' });
      }
      // Update jawaban
      await supabaseAdmin
        .from('responses')
        .update({ answers_json: answers })
        .eq('response_id', existing.response_id);
    } else {
      // Insert baru
      const newID = 'RSP-' + Date.now();
      await supabaseAdmin.from('responses').insert({
        response_id: newID,
        user_id: userID,
        exam_id: examID,
        answers_json: answers,
        score: 0,
        start_time: new Date().toISOString(),
        status: 'In Progress',
      });
    }

    // Simpan log pelanggaran jika ada
    if (violationCount && violationCount > 0) {
      await supabaseAdmin.from('logs').insert({
        log_id: 'LOG-' + Date.now(),
        user_id: userID,
        exam_id: examID,
        violation_count: 1,
        details: `Auto-sync dengan ${violationCount} pelanggaran`,
      });
    }

    return NextResponse.json({ status: 'success', message: 'Jawaban tersimpan.' });
  } catch (err) {
    console.error('Sync error:', err);
    return NextResponse.json({ status: 'error', message: 'Gagal menyimpan jawaban.' });
  }
}

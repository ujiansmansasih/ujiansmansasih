// src/app/api/question-bank/import/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';

async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
    attempts: 6,
    baseDelayMs: 220,
  });
}

export async function POST(request: NextRequest) {
  try {
    const { userID, token, examId, bankIds } = await request.json();

    const user = await verifySession(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Hanya Admin/Kepala Sekolah yang dapat import soal ke ujian.' });
    }

    if (!examId || !bankIds || bankIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih ujian dan soal terlebih dahulu.' });
    }

    // Ambil soal dari bank
    const { data: bankQuestions, error: fetchError } = await supabaseAdmin
      .from('question_bank')
      .select('bank_id, type, content, image_url, options, correct_answer, is_required, point')
      .in('bank_id', bankIds);

    if (fetchError || !bankQuestions || bankQuestions.length === 0) {
      return NextResponse.json({ success: false, message: 'Soal tidak ditemukan di bank.' });
    }

    const baseTs = Date.now();
    const rowsToInsert = bankQuestions.map((bq, idx) => ({
      question_id: `Q-${baseTs}-${idx}-${Math.floor(Math.random() * 99999)}`,
      exam_id: examId,
      type: bq.type,
      content: bq.content,
      image_url: bq.image_url || '',
      options: bq.options,
      correct_answer: bq.correct_answer,
      is_required: bq.is_required,
      point: String(bq.type || '').trim().toLowerCase() === 'esai' || String(bq.type || '').trim().toLowerCase() === 'essay' ? 0 : bq.point,
    }));

    const { error: insertErr } = await supabaseAdmin.from('questions').insert(rowsToInsert);
    if (insertErr) {
      return NextResponse.json({ success: false, message: 'Gagal mengimpor soal: ' + insertErr.message });
    }

    return NextResponse.json({ success: true, imported: rowsToInsert.length });
  } catch (err) {
    console.error('Import error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}

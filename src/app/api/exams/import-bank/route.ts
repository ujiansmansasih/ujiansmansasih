// src/app/api/exams/import-bank/route.ts
// Import soal dari Bank Soal ke Ujian Terpilih

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, examId, questionBankIds, mode = 'append' } = body;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    if (!examId) {
      return NextResponse.json({ success: false, message: 'examId wajib disertakan.' }, { status: 400 });
    }

    if (!Array.isArray(questionBankIds) || questionBankIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal satu soal dari Bank Soal.' }, { status: 400 });
    }

    // 1. Ambil soal dari tabel question_bank
    const { data: bankQuestions, error: bankError } = await supabaseAdmin
      .from('question_bank')
      .select('*')
      .in('id', questionBankIds);

    if (bankError || !bankQuestions || bankQuestions.length === 0) {
      return NextResponse.json({ success: false, message: 'Soal dari Bank Soal tidak ditemukan.' }, { status: 404 });
    }

    // 2. Jika mode 'replace', hapus soal lama di ujian tersebut
    if (mode === 'replace') {
      await supabaseAdmin.from('questions').delete().eq('exam_id', examId);
    }

    // 3. Format dan insert ke tabel questions
    const nowTimestamp = Date.now();
    const newQuestions = bankQuestions.map((bq, index) => {
      let optionsList = bq.options;
      if (typeof optionsList === 'string') {
        try {
          optionsList = JSON.parse(optionsList);
        } catch {
          optionsList = [];
        }
      }

      return {
        question_id: `Q-${nowTimestamp}_${index}_${Math.random().toString(36).substring(2, 6)}`,
        exam_id: examId,
        type: bq.type || 'PG',
        content: bq.content || '',
        image_url: bq.image || '',
        options: Array.isArray(optionsList) ? optionsList : [],
        correct_answer: bq.correct || '',
        is_required: bq.is_required !== false,
        point: Number(bq.point) > 0 ? Number(bq.point) : 1,
      };
    });

    const { error: insertError } = await supabaseAdmin.from('questions').insert(newQuestions);
    if (insertError) {
      throw insertError;
    }

    return NextResponse.json({
      success: true,
      message: `Berhasil mengimpor ${newQuestions.length} butir soal dari Bank Soal ke ujian.`,
      importedCount: newQuestions.length,
    });
  } catch (err) {
    console.error('Import from bank error:', err);
    return NextResponse.json({ success: false, message: 'Gagal mengimpor soal: ' + String(err) }, { status: 500 });
  }
}
